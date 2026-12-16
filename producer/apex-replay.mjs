// Offline diagnostics only. Supply the exact first published Monday paper revision
// from trusted history. A later ledger retains weights and stops but loses limits.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { project } from './apex-live.mjs';
import { EVAL, RULES_VERSION, SIM, mergePaths, simName } from './apex-paper.mjs';
import { etDate, strictSession } from './market.mjs';

const round = x => {
  if (!Number.isFinite(x * 100)) throw new Error('Non-finite replay result.');
  return Math.round(x * 100) / 100;
};
const dateET = stamp => etDate(new Date(stamp));
const frozen = c => ({ ...c, picks:c.picks.map(({ entryPx, entryDate, status, ...fixed }) => fixed) });

function matchMonday(paper, original) {
  const day = dateET(original.asOf), docs = [paper, original];
  if (docs.some(d => d?.schema !== 1 || d.paper !== true || d.rulesVersion !== RULES_VERSION ||
      !Array.isArray(d.cohorts)) || !(Date.parse(paper.asOf) >= Date.parse(original.asOf)))
    throw new Error('Incompatible paper ledger.');
  const matches = paper.cohorts.filter(c => dateET(c.asOf) === day);
  const skips = docs.map(d => (d.skipped ?? []).filter(s => s.date === day));
  if (skips.some(rows => rows.length)) {
    // A failed Monday can still contain the previous successful batch.
    if (skips[0].length !== 1 || !isDeepStrictEqual(skips[0], skips[1]))
      throw new Error('Conflicting skipped Monday.');
    const attempt = skips[0][0].asOf;
    if (new Date(day).getUTCDay() === 1 && original.status === 'failed' && !matches.length &&
        attempt === original.asOf) return null;
    // A first complete Monday run may retain a failed earlier attempt that day.
    // Both ledgers must document the same attempt before the verified projection.
    if (!(Date.parse(attempt) < Date.parse(original.asOf)) || dateET(attempt) !== day)
      throw new Error('Conflicting skipped Monday.');
  }
  // Run the actual Monday coverage, eligibility, rank, sizing and level checks.
  const selection = project(original, Date.parse(original.asOf));
  const source = original.cohorts.find(c => c.asOf === selection.asOf);
  if (matches.length !== 1 || !isDeepStrictEqual(frozen(matches[0]), frozen(source)) ||
      source.picks.some(p => p.status !== 'pending' || p.entryPx !== null || p.entryDate !== null))
    throw new Error('Require a unique unchanged Monday cohort in the paper ledger.');
  return { day, cohort:matches[0], selection };
}

function evidence(paper, paths) {
  // Supplemental observations must belong to known cohorts. mergePaths rejects
  // unfinished sessions, impossible prices, stored duplicates and any revision.
  const allowed = new Map();
  for (const c of [...paper.cohorts, ...(paper.shadow?.cohorts ?? [])]) {
    const syms = allowed.get(c.asOf) ?? new Set(['SPY']);
    for (const p of c.picks) syms.add(p.sym);
    allowed.set(c.asOf, syms);
  }
  for (const [stamp, series] of Object.entries(paths)) {
    if (!allowed.has(stamp) || Object.keys(series).some(sym => !allowed.get(stamp).has(sym)))
      throw new Error('Unknown supplemental cohort or symbol.');
  }
  return mergePaths(paper.paths, paths, { asOf:paper.asOf });
}

// D+0 is the next trading session after selection. Never shorten the SPY
// interval when all stops fire. A late touch still exits by the same D+h.
function windowAfter(day, horizon) {
  const d = new Date(day + 'T12:00:00Z'), sessions = [];
  while (sessions.length <= horizon) {
    d.setUTCDate(d.getUTCDate() + 1);
    const session = strictSession(d.toISOString().slice(0,10));
    if (session === undefined) return null;
    if (session) sessions.push(session);
  }
  return sessions;
}

function position(pick, rows, entryPx, start, horizon, asOf) {
  const entryDate = rows[start][0];
  const result = simName({ ...pick, entryPx, entryDate }, rows, horizon - start, { asOf });
  if (!result?.complete) throw new Error('Invalid simulation path.');
  const exit = rows.find(r => r[0] === result.exitDate);
  const gap = result.stopped && exit[0] !== entryDate && exit[1] < pick.stop;
  const net = result.curve.at(-1)[1] - SIM.costPctRoundTrip / 100;
  return { contribution:pick.w * net, detail:{ entryDate, entryPx, exitDate:exit[0],
    exitPx:result.stopped ? Math.min(exit[1], pick.stop) : exit[3],
    stopped:result.stopped, gap, netPct:round(net * 100) } };
}

export function replay({ original, paper, paths = {}, horizon = 5 }) {
  if (!EVAL.horizons.includes(horizon)) throw new Error('Unsupported diagnostic horizon.');
  const match = matchMonday(paper, original);
  const base = { diagnosticOnly:true, asOf:original.asOf, observedThrough:paper.asOf, horizon,
    costPctRoundTrip:SIM.costPctRoundTrip, totals:null };
  const unavailable = (state, reason) => ({ ...base, state, reason });
  if (!match) return unavailable('excluded', 'skipped_monday');
  const { day, cohort:{ asOf, picks }, selection } = match;
  const prices = evidence(paper, paths)[asOf] ?? {};
  if (!picks.length) return unavailable('excluded', 'empty_selection');
  if (selection.top5.some(q => q.orderType !== 'limit'))
    return unavailable('excluded', 'daily_bars_cannot_prove_trigger');
  const sessions = windowAfter(day, horizon);
  if (!sessions) return unavailable('incomplete', 'calendar_unavailable');
  base.entryDate = sessions[0].day;
  base.endDate = sessions.at(-1).day;
  const closed = sessions.filter(s => s.closeAt <= Date.parse(paper.asOf));
  const missing = [], series = new Map();
  for (const sym of [...picks.map(p => p.sym), 'SPY']) {
    const byDay = new Map((prices[sym] ?? []).map(row => [row[0], row]));
    const absent = closed.filter(s => !byDay.has(s.day)).map(s => s.day);
    if (absent.length) missing.push({ sym, dates:absent });
    series.set(sym, closed.map(s => byDay.get(s.day)));
  }
  for (const p of picks) {
    if (p.status === 'pending') continue;
    if (p.status !== 'entered' || p.entryDate !== base.entryDate || !Number.isFinite(p.entryPx) ||
        p.entryPx <= p.stop || Date.parse(paper.asOf) < sessions[0].openAt)
      return unavailable('incomplete', 'invalid_recorded_entry');
    const open = series.get(p.sym)[0]?.[1];
    if (open !== undefined && open !== p.entryPx) throw new Error('Entry conflicts with observed open.');
  }
  if (missing.length) return { ...unavailable('incomplete', 'missing_closed_sessions'), missing };
  if (picks.some(p => p.status === 'pending'))
    return unavailable(closed.length >= Math.min(EVAL.noFillDays, sessions.length) ?
      'incomplete' : 'pending', 'entry_unresolved');
  if (closed.length < sessions.length) return unavailable('pending', 'awaiting_horizon_close');

  const spy = series.get('SPY'), spyGross = spy.at(-1)[3] / spy[0][1] - 1, spyPct = round(100 * spyGross);
  const marks = (paper.marks ?? []).filter(m => m.asOf === asOf && m.horizon === horizon);
  let hold = 0, stop = 0, limit = 0, touch = 0;
  const names = [];
  for (const [i, p] of picks.entries()) {
    const rows = series.get(p.sym), cap = selection.top5[i].limit;
    const gross = rows.at(-1)[3] / p.entryPx - 1;
    const recorded = marks.filter(m => m.sym === p.sym);
    if (recorded.length > 1 || recorded.some(m => m.ret !== round(gross * 100) || m.spyRet !== spyPct ||
        m.alpha !== round(100 * (gross - spyGross))))
      throw new Error('Duplicate or conflicting frozen return mark.');
    const paperRun = position(p, rows, p.entryPx, 0, horizon, paper.asOf);
    const within = p.entryPx <= cap;
    hold += p.w * (gross - SIM.costPctRoundTrip / 100);
    stop += paperRun.contribution;
    if (within) limit += paperRun.contribution;

    // A daily low proves a touch, not a fill. Assume price improvement at
    // the open. Never infer the order of an intraday fill and stop from a bar.
    const j = rows.findIndex(r => r[2] <= cap);
    let fill = null;
    if (j >= 0) {
      const [, open, low] = rows[j];
      if (open <= p.stop || (open > cap && low <= p.stop))
        return unavailable('incomplete', 'ambiguous_touch_or_stop');
      fill = position(p, rows, Math.min(open, cap), j, horizon, paper.asOf);
      touch += fill.contribution;
    }
    names.push({ sym:p.sym, weightPct:p.w, limit:cap, stop:p.stop, withinAtOpen:within,
      grossHoldPct:round(gross * 100), frozenMarkVerified:recorded.length === 1,
      paper:paperRun.detail, firstTouchEstimate:fill?.detail ?? null });
  }
  return { ...base, state:'complete', names,
    totals:{ holdNetPct:round(hold), paperStopNetPct:round(stop), openWithinLimitNetPct:round(limit),
      firstTouchEstimateNetPct:round(touch), spyPct,
      aboveLimit:names.filter(n => !n.withinAtOpen).length, untouched:names.filter(n => !n.firstTouchEstimate).length,
      stops:names.filter(n => n.paper.stopped).length, gapStops:names.filter(n => n.paper.gap).length } };
}

function readStrict(path) {
  // Same JSON gate as publication. Never echo private inputs on parse failure.
  const validator = fileURLToPath(new URL('../scripts/validate-data.py', import.meta.url));
  const script = 'import json,pathlib,runpy,sys; print(json.dumps(runpy.run_path(sys.argv[1])["validate_file"](pathlib.Path(sys.argv[2]))))';
  return JSON.parse(execFileSync('python3', ['-I', '-c', script, validator, resolve(path)],
    { stdio:['ignore','pipe','ignore'], maxBuffer:32*1024*1024 }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options:{ original:{type:'string'}, paper:{type:'string'},
      paths:{type:'string'}, horizon:{type:'string',default:'5'} } });
    const latest = fileURLToPath(new URL('../data/apex-paper-v29.json', import.meta.url));
    const report = replay({ original:readStrict(values.original), paper:readStrict(values.paper ?? latest),
      paths:values.paths === undefined ? {} : readStrict(values.paths), horizon:Number(values.horizon) });
    console.log(JSON.stringify(report, null, 2));
  } catch {
    console.error('Replay rejected. Check original Monday, ledger, prices and Python 3.');
    console.error('Usage: node producer/apex-replay.mjs --original FILE [--paper FILE] [--paths FILE] [--horizon 5|30|60|90]');
    process.exitCode = 1;
  }
}
