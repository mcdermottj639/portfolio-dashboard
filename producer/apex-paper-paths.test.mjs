// Synthetic evidence only. Never reads the committed portfolio or paper records.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { strictSession } from './market.mjs';
import { mergePaths, simName, simulate as simulateRaw, mergeMarks, EVAL, SIM, SIM_VALIDATION, evaluate, build } from './apex-paper.mjs';
const simulate = (co, sc, paths, days, options = { asOf: '2026-12-07T21:00:00Z' }) => simulateRaw(co, sc, paths, days, options);

const plan = JSON.parse(readFileSync(new URL('./apex-paper-scan.json', import.meta.url)));
const row = (day, price = 100) => [day, price, price - 1, price];
const paths = rows => ({ cohort: { AAA: rows } });
const pick = { sym: 'AAA', status: 'entered', entryDate: '2026-12-01', entryPx: 100, w: 40, stop: 90 };
const cohort = [{ asOf: 'cohort', picks: [pick] }];
const final = { asOf: '2026-12-07T21:00:00Z' };
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const throwsCode = (fn, code) => assert.throws(fn, error => error.code === code);

test('strict calendar distinguishes verified closures, invalid dates and unknown years; old APIs keep their policy', () => {
  for (const day of ['bad', '2026-02-30', '2026-13-01', '2025-12-31', '2028-01-03', null]) assert.equal(strictSession(day), undefined);
  for (const day of ['2026-11-26', '2026-12-25', '2026-12-05', '2027-03-26']) assert.equal(strictSession(day), null);
  assert.equal(new Date(strictSession('2026-11-27').closeAt).toISOString(), '2026-11-27T18:00:00.000Z');
  assert.equal(new Date(strictSession('2026-12-24').closeAt).toISOString(), '2026-12-24T18:00:00.000Z');
  assert.equal(new Date(strictSession('2026-12-01').closeAt).toISOString(), '2026-12-01T21:00:00.000Z');
  assert.equal(new Date(strictSession('2026-03-06').openAt).toISOString(), '2026-03-06T14:30:00.000Z');
  assert.equal(new Date(strictSession('2026-03-09').openAt).toISOString(), '2026-03-09T13:30:00.000Z');
  assert.equal(new Date(strictSession('2026-10-30').closeAt).toISOString(), '2026-10-30T20:00:00.000Z');
  assert.equal(new Date(strictSession('2026-11-02').closeAt).toISOString(), '2026-11-02T21:00:00.000Z');
});

test('path admission rejects malformed shapes, nonfinite prices, invalid sessions and impossible lows', () => {
  const invalid = [[], ['2026-12-01'], ['2026-12-01', 100, 99], [...row('2026-12-01'), 101],
    ['2026-12-01', '100', 99, 100], ['2026-12-01', 0, 0, 0], ['2026-12-01', -1, -2, -1],
    ['2026-12-01', NaN, 99, 100], ['2026-12-01', Infinity, 99, 100],
    ['2026-12-01', 100, 101, 102], ['2026-12-01', 100, 99, 98]];
  for (const r of invalid) assert.throws(() => mergePaths(null, paths([r]), final));
  for (const day of ['2026-02-30', '2026-12-05', '2026-11-26', '2028-01-03']) assert.throws(() => mergePaths(null, paths([row(day)]), final));
  for (const p of [[], 2, { cohort: [] }, { cohort: { AAA: {} } }]) assert.throws(() => mergePaths(null, p, final));
  for (const asOf of ['2026-12-07', '2026-02-30T21:00:00Z', 'bad', null]) throwsCode(() => mergePaths(null, paths([row('2026-12-01')]), { asOf }), 'INVALID_ASOF');
});

test('a row can become final only at its own regular or early close, using Eastern daylight time', () => {
  for (const day of ['2026-11-27', '2026-12-24', '2026-12-01', '2026-03-09']) {
    const close = strictSession(day).closeAt;
    throwsCode(() => mergePaths(null, paths([row(day)]), { asOf: new Date(close - 1).toISOString() }), 'UNFINISHED_SESSION');
    assert.deepEqual(mergePaths(null, paths([row(day)]), { asOf: new Date(close).toISOString() }), paths([row(day)]));
  }
});

test('frozen input is unchanged, exact replay is idempotent, conflicts and malformed legacy data fail', () => {
  const old = freeze(paths([row('2026-12-01')]));
  const before = JSON.stringify(old);
  assert.deepEqual(mergePaths(old, old, final), old);
  assert.deepEqual(mergePaths(old, paths([row('2026-12-02'), row('2026-12-02')]), final), paths([row('2026-12-01'), row('2026-12-02')]));
  throwsCode(() => mergePaths(old, paths([row('2026-12-01', 101)]), final), 'FROZEN_PRICE_CONFLICT');
  throwsCode(() => mergePaths(null, paths([row('2026-12-02'), row('2026-12-02', 101)]), final), 'FROZEN_PRICE_CONFLICT');
  for (const prior of [paths([['2026-12-01']]), paths([row('2026-12-01'), row('2026-12-01')]), paths([row('2026-12-02'), row('2026-12-01')])]) {
    const legacy = freeze(prior), raw = JSON.stringify(legacy);
    assert.throws(() => mergePaths(legacy, {}, final));
    assert.equal(JSON.stringify(legacy), raw);
  }
  assert.equal(JSON.stringify(old), before);
});

test('available-row counts cannot stand in for complete session evidence', () => {
  assert.equal(simName(pick, [row('2026-12-01'), row('2026-12-07', 102)], 1), null);
  assert.equal(simName(pick, [row('2026-12-02')], 1), null);
  assert.equal(simName(pick, [row('2026-12-01'), row('2026-12-01')], 1), null);
  assert.equal(simName({ ...pick, entryDate: '2028-01-03' }, [row('2028-01-03')], 1), null);
  assert.equal(simName(pick, [row('2026-12-01')], 1, { asOf: '2026-12-01T20:59Z' }), null);
  const open = simName(pick, [row('2026-12-01')], 1, final);
  assert.equal(open.complete, false);
  assert.equal(open.retPct, 0);
  const holiday = simName({ ...pick, entryDate: '2026-11-25' }, [row('2026-11-25'), row('2026-11-27'), row('2026-11-30', 102)], 2);
  assert.equal(holiday.complete, true);
  assert.equal(holiday.exitDate, '2026-11-30');
  assert.equal(holiday.retPct, 2);
});

test('a stop needs continuous evidence through exit; subsequent missing sessions do not erase a valid exit', () => {
  const stopped = ['2026-12-02', 85, 80, 82];
  const good = simName(pick, [row('2026-12-01'), stopped, row('2026-12-07')], 30);
  assert.equal(good.complete, true); assert.equal(good.stopped, true); assert.equal(good.retPct, -15);
  assert.equal(simName(pick, [row('2026-12-01'), ['2026-12-07', 85, 80, 82]], 30), null);
});

test('missing or unknown held-name coverage cannot become cash or a substitute smaller portfolio', () => {
  const two = [{ ...cohort[0], picks: [pick, { ...pick, sym: 'BBB', w: 20 }] }];
  for (const p of [paths([row('2026-12-01'), row('2026-12-02')]),
    { cohort: { AAA: [row('2026-12-01'), row('2026-12-02')], BBB: [row('2026-12-01')] } },
    { cohort: { AAA: [row('2026-12-01'), row('2026-12-02')], BBB: [row('2026-12-01'), row('2026-12-07')] } }]) {
    const s = simulate(two, [], p, 1).arms.paper;
    assert.equal(s.cohorts, 0); assert.equal(s.avgRetNetPct, null); assert.equal(s.states.incomplete, 1);
    assert.equal(s.perCohort[0].retNetPct, null);
  }
  const invalid = simulate(cohort, [], paths([['2026-12-01']]), 1).arms.paper;
  assert.equal(invalid.avgRetNetPct, null); assert.equal(invalid.cohorts, 0);
});

test('benchmark gaps stay unknown while fully evidenced portfolio returns remain available', () => {
  const own = ['2026-12-01', '2026-12-02', '2026-12-03'].map(day => row(day, 102));
  const p = { cohort: { AAA: own, SPY: [row('2026-12-01'), row('2026-12-03', 101)] } };
  const s = simulate(cohort, [], p, 2).arms.paper;
  assert.equal(s.cohorts, 0); assert.equal(s.avgRetNetPct, null);
  assert.equal(s.states.incomplete, 1); assert.equal(s.perCohort[0].portfolioComplete, true);
  assert.equal(s.perCohort[0].benchmarkComplete, false); assert.equal(s.perCohort[0].retNetPct, 0.72);
  assert.equal(s.avgAlphaNetPct, null); assert.equal(s.perCohort[0].spyRetPct, null);
});

test('sim-1 horizon, costs, thresholds and frozen marks retain their existing conventions', () => {
  const rows = [];
  for (let t = Date.parse('2026-11-24T12:00Z'); rows.length < 31; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (strictSession(day)) rows.push(row(day, 100 + rows.length));
  }
  const p = { ...pick, entryDate: rows[0][0] };
  const raw = freeze({ p, rows }), before = JSON.stringify(raw);
  assert.equal(simName(p, rows.slice(0, 30), 30).complete, false);
  const s = simName(p, rows, 30);
  assert.equal(s.complete, true); assert.equal(s.exitDate, rows[30][0]); assert.equal(s.retPct, 30);
  assert.equal(SIM.holdDays, 30); assert.equal(SIM.costPctRoundTrip, 0.20); assert.equal(EVAL.minCohorts, 12);
  assert.equal(JSON.stringify(raw), before);
  const marks = freeze([{ asOf: 'c', sym: 'AAA', horizon: 5, ret: 2, spyRet: 1, alpha: 1 }]);
  assert.deepEqual(mergeMarks(marks, [{ ...marks[0], alpha: 9 }]), marks);
});

test('explicit run clock distinguishes pending, incomplete, excluded and complete cohorts', () => {
  const stamp = '2026-11-30T07:52:00-05:00';
  const co = [{ asOf: stamp, picks: [pick] }];
  const read = (rows, asOf, selections = co) => simulateRaw(selections, [], { [stamp]: { AAA: rows, SPY: rows } }, 1, { asOf }).arms.paper;
  const preclose = read([], '2026-12-01T20:59:00Z');
  assert.equal(preclose.states.pending, 1); assert.equal(preclose.perCohort[0].reason, 'awaiting_entry_or_first_close');
  const growing = read([row('2026-12-01')], '2026-12-01T21:00:00Z');
  assert.equal(growing.states.pending, 1); assert.equal(growing.inProgress, 1); assert.equal(growing.cohorts, 0);
  const missing = read([row('2026-12-01')], '2026-12-02T21:00:00Z');
  assert.equal(missing.states.incomplete, 1); assert.equal(missing.perCohort[0].evidence[0].reason, 'missing_required_session');
  assert.equal(missing.avgRetNetPct, null); assert.equal(missing.inProgress, 0);
  const complete = read([row('2026-12-01'), row('2026-12-02', 102)], '2026-12-02T21:00:00Z');
  assert.equal(complete.states.complete, 1); assert.equal(complete.cohorts, 1);
  assert.equal(complete.perCohort[0].benchmarkComplete, true); assert.equal(complete.avgRetNetPct, 0.72);
  const excluded = read([], '2026-12-02T21:00:00Z', [{ asOf: stamp, picks: [{ ...pick, status: 'dropped' }] }]);
  assert.equal(excluded.states.excluded, 1); assert.equal(excluded.avgRetNetPct, null);
  const unknown = simulateRaw(co, [], { [stamp]: { AAA: [row('2026-12-01')], SPY: [row('2026-12-01')] } }, 1);
  assert.equal(unknown.arms.paper.states.incomplete, 1); assert.equal(unknown.arms.paper.perCohort[0].evidence[0].reason, 'run_clock_unavailable');
});

test('unresolved frozen selections and missing live controls cannot silently enter completed grades', () => {
  const stamp = '2026-11-30T07:52:00-05:00';
  const pending = { sym: 'BBB', w: 20, status: 'pending', entryPx: null, entryDate: null };
  const co = [{ asOf: stamp, picks: [pick, pending] }];
  const p = { [stamp]: { AAA: [row('2026-12-01'), row('2026-12-02')], SPY: [row('2026-12-01'), row('2026-12-02')] } };
  const unresolved = simulateRaw(co, [], p, 1, { asOf: '2026-12-02T21:00:00Z' }).arms.paper;
  assert.equal(unresolved.states.pending, 1); assert.equal(unresolved.avgRetNetPct, null); assert.equal(unresolved.perCohort[0].retNetPct, null);
  const overdue = simulateRaw(co, [], p, 1, { asOf: '2026-12-15T21:00:00Z' }).arms.paper;
  assert.equal(overdue.states.incomplete, 1); assert.equal(overdue.perCohort[0].evidence[1].reason, 'entry_evidence_overdue');
  assert.equal(pending.status, 'pending', 'validation never invents a dropped/no-fill record');
  const controls = [{ asOf: stamp, picks: [], liveStatus: 'missing' }, { asOf: '2026-12-07T07:52:00-05:00', picks: [], liveStatus: 'pending' }];
  const live = simulateRaw([], controls, {}, 1, final).arms.live;
  assert.equal(live.states.incomplete, 1); assert.equal(live.states.pending, 1); assert.equal(live.states.excluded, 0);
});

test('early stop grades only with benchmark evidence; future missing ticker rows are irrelevant after exit', () => {
  const p = { cohort: { AAA: [row('2026-12-01'), ['2026-12-02', 85, 80, 82]], SPY: [row('2026-12-01'), row('2026-12-02')] } };
  const good = simulate(cohort, [], p, 30).arms.paper;
  assert.equal(good.states.complete, 1); assert.equal(good.perCohort[0].stops, 1);
  const missing = simulate(cohort, [], { cohort: { AAA: p.cohort.AAA } }, 30).arms.paper;
  assert.equal(missing.states.incomplete, 1); assert.equal(missing.perCohort[0].portfolioComplete, true);
  assert.equal(missing.cohorts, 0); assert.equal(missing.avgRetNetPct, null);
});

test('new validation carries independent calendar provenance and build propagates asOf without relabeling prior output', () => {
  const stamp = '2026-11-30T07:52:00-05:00';
  const old = freeze({ cohorts: [{ asOf: stamp, picks: [pick] }], marks: [], paths: { [stamp]: { AAA: [row('2026-12-01')], SPY: [row('2026-12-01')] } },
    evaluation: { version: 'eval-1', simulated: { version: 'sim-1', legacyMarker: true } } });
  const before = JSON.stringify(old), asOf = '2026-12-02T21:00:00Z';
  const d = build({ batches: plan.batches.map(({label}) => ({ label, payload: { result: { total_items: 1, results: [{ ticker: 'TEST', columns: { Last: '100' } }] } } })),
    bench: { last: 100, c63: 99, c126: 98 }, today: '2026-12-02', asOf, prior: old });
  const s = d.evaluation.simulated;
  assert.equal(s.version, 'sim-1'); assert.equal(s.validationVersion, SIM_VALIDATION); assert.equal(s.asOf, asOf);
  assert.equal(s.calendar.source, 'https://www.nyse.com/trade/hours-calendars');
  assert.equal(s.calendar.revision, 'nyse-2026-2027-verified-2026-12-07');
  assert.equal(s.calendar.through, '2027-12-31'); assert.equal(s.arms.paper.states.incomplete, 1);
  assert.equal(JSON.stringify(old), before); assert.deepEqual(d.paths, old.paths); assert.deepEqual(d.marks, old.marks);
  assert.equal(old.evaluation.simulated.validationVersion, undefined);
  assert.equal(evaluate(old.cohorts, [], [], [], old.paths, { asOf }).simulated.asOf, asOf);
});

test('malformed frozen weights, stops and ambiguous selections cannot become completed grades', () => {
  const p = { cohort: { AAA: [row('2026-12-01'), row('2026-12-02', 102)], SPY: [row('2026-12-01'), row('2026-12-02')] } };
  const badPicks = [
    ...[Infinity, NaN, '40', null, undefined, -1].map(w => [{ ...pick, w }]),
    ...[Infinity, NaN, '90', 0, -1].map(stop => [{ ...pick, stop }]),
    [pick, { ...pick }], [pick, { ...pick, sym: 'aaa' }], [{ ...pick, sym: ' AAA' }], [null],
  ];
  for (const picks of badPicks) {
    freeze(picks); const before = JSON.stringify(picks);
    const a = simulate([{ asOf: 'cohort', picks }], [], p, 1).arms.paper;
    assert.equal(a.cohorts, 0); assert.equal(a.states.incomplete, 1); assert.equal(a.avgRetNetPct, null);
    assert.equal(JSON.stringify(picks), before);
    assert.equal(a.perCohort[0].retNetPct, null);
  }
  const good = simulate(cohort, [], p, 1).arms.paper;
  assert.equal(good.cohorts, 1); assert.equal(good.perCohort[0].names, 1); assert.equal(good.avgRetNetPct, 0.72);
});

test('duplicate cohort days and malformed cohort containers are explicit incomplete records, never crashes', () => {
  const rows = [row('2026-12-01'), row('2026-12-02')];
  for (const co of [{}, [null], [{ asOf: null, picks: [] }], [{ asOf: 'c', picks: {} }], [{ asOf: 'c', picks: null }]]) {
    const s = simulate(co, [], {}, 1).arms.paper;
    assert.equal(s.cohorts, 0); assert.ok(s.states.incomplete > 0);
  }
  const first = '2026-11-30T07:52:00-05:00', sameDay = '2026-11-30T23:30:00-05:00', alternate = '2026-12-01T04:30:00Z';
  for (const second of [first, sameDay, alternate]) {
    const co = [{ asOf: first, picks: [pick] }, { asOf: second, picks: [pick] }];
    const p = Object.fromEntries(co.map(c => [c.asOf, { AAA: rows, SPY: rows }]));
    const s = simulate(co, [], p, 1).arms.paper;
    assert.equal(s.cohorts, 0); assert.equal(s.states.incomplete, 2);
    assert.ok(s.perCohort.every(c => c.reason === 'duplicate_cohort_day'));
  }
  const co = [{ asOf: first, picks: [pick] }], live = [{ asOf: first, liveStatus: 'included', picks: [{ ...pick, w: undefined, gate: 'live-pick' }] }];
  const overlap = simulate(co, live, { [first]: { AAA: rows, SPY: rows } }, 1);
  assert.equal(overlap.arms.paper.cohorts, 1); assert.equal(overlap.arms.live.cohorts, 1, 'cross-arm overlap is legitimate');
  for (const sc of [{}, [null], [{ asOf: first, picks: [null] }], [{ asOf: first, picks: {} }]]) {
    const s = simulate([], sc, {}, 1).arms.live;
    assert.equal(s.cohorts, 0); assert.ok(s.states.incomplete > 0);
  }
});

test('extreme finite inputs cannot serialize a completed grade with nonfinite financial values', () => {
  const ordinary = [row('2026-12-01'), row('2026-12-02')];
  for (const [pk, rows] of [
    [{ ...pick, entryPx: 1e-300, stop: null }, [['2026-12-01', 1e-300, 1e-301, 1e308], ['2026-12-02', 1e308, 1e307, 1e308]]],
    [{ ...pick, w: 1e308 }, ordinary],
  ]) {
    const s = simulate([{ asOf: 'cohort', picks: [pk] }], [], { cohort: { AAA: rows, SPY: ordinary } }, 1).arms.paper;
    assert.equal(s.cohorts, 0); assert.equal(s.states.incomplete, 1); assert.equal(s.avgRetNetPct, null);
    assert.equal(s.perCohort[0].complete, false);
  }
  const benchmark = [['2026-12-01', 1e-300, 1e-301, 1e-300], ['2026-12-02', 1e308, 1e307, 1e308]];
  const s = simulate(cohort, [], { cohort: { AAA: ordinary, SPY: benchmark } }, 1).arms.paper;
  assert.equal(s.cohorts, 0); assert.equal(s.states.incomplete, 1); assert.equal(s.avgAlphaNetPct, null);
});

test('CLI refuses invalid fresh or legacy paths without changing the existing published bytes', () => {
  const tempRoot = realpathSync(tmpdir());
  const dir = mkdtempSync(join(tempRoot, 'apex-paths-'));
  try {
    const input = join(dir, 'scan'); mkdirSync(input);
    for (const {label} of plan.batches) writeFileSync(join(input, label+'.json'), JSON.stringify({ result: { total_items: 1, results: [{ ticker: 'TEST', columns: { Last: '100' } }] } }));
    const out = join(dir, 'paper.json'), incoming = join(dir, 'paths.json');
    const cases = [
      [paths([row('2026-12-01')]), '{SENSITIVE_INVALID_JSON'],
      [paths([row('2026-12-01')]), JSON.stringify(paths([['2026-12-02']]))],
      [paths([row('2026-12-01')]), JSON.stringify(paths([row('2026-12-01', 101)]))],
      [paths([row('2026-12-01')]), JSON.stringify(paths([row('2026-12-08')]))],
      [paths([['2026-12-01']]), '{}'],
    ];
    for (const [prior, fresh] of cases) {
      const bytes = JSON.stringify({ status: 'ok', asOf: final.asOf, paths: prior }) + '\n';
      writeFileSync(out, bytes); writeFileSync(incoming, fresh);
      const r = spawnSync(process.execPath, [fileURLToPath(new URL('./apex-paper.mjs', import.meta.url)), '--in', input,
        '--out', out, '--spy', '700,690,680', '--asof', final.asOf, '--paths', incoming], { encoding: 'utf8' });
      assert.equal(r.status, 4, r.stderr);
      assert.match(r.stderr, /APEX_PAPER_INVALID_PATHS/); assert.doesNotMatch(r.stderr, /SENSITIVE_INVALID_JSON/);
      assert.equal(readFileSync(out, 'utf8'), bytes);
    }
    for (const bytes of ['{SENSITIVE_BAD_PRIOR', 'null', '[]', '42']) {
      writeFileSync(out, bytes); writeFileSync(incoming, '{}');
      for (const args of [['--in', input, '--spy', '700,690,680', '--paths', incoming], ['--fail', 'synthetic failure']]) {
        const r = spawnSync(process.execPath, [fileURLToPath(new URL('./apex-paper.mjs', import.meta.url)),
          '--out', out, '--asof', final.asOf, ...args], { encoding: 'utf8' });
        assert.equal(r.status, 4, r.stderr); assert.doesNotMatch(r.stderr, /SENSITIVE_BAD_PRIOR/);
        assert.equal(readFileSync(out, 'utf8'), bytes);
      }
    }
    const stamp = '2026-11-30T07:52:00-05:00';
    const prior = { status: 'ok', asOf: final.asOf, cohorts: [{ asOf: stamp, picks: [pick] }],
      paths: { [stamp]: { AAA: [row('2026-12-01')] } } };
    const bytes = JSON.stringify(prior) + '\n';
    const unknown = Object.fromEntries(Array.from({ length: 27 }, (_, i) => ['bogus-' + String(i).padStart(2, '0'), { AAA: [row('2026-12-02')] }]));
    const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('./apex-paper.mjs', import.meta.url)),
      '--out', out, '--asof', final.asOf, '--in', input, '--spy', '700,690,680', '--paths', incoming], { encoding: 'utf8' });
    for (const fresh of [unknown, { [stamp]: { NOTFROZEN: [row('2026-12-02')] } }]) {
      writeFileSync(out, bytes); writeFileSync(incoming, JSON.stringify(fresh));
      const r = run(); assert.equal(r.status, 4, r.stderr); assert.match(r.stderr, /UNKNOWN_PATH_(COHORT|SYMBOL)/);
      assert.equal(readFileSync(out, 'utf8'), bytes, 'unknown input cannot evict frozen paths or change output');
    }
    writeFileSync(out, bytes);
    writeFileSync(incoming, JSON.stringify({ [stamp]: { AAA: [row('2026-12-02')], SPY: [row('2026-12-01'), row('2026-12-02')] } }));
    const accepted = run(); assert.equal(accepted.status, 0, accepted.stderr);
    const published = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(published.paths[stamp].AAA, [row('2026-12-01'), row('2026-12-02')]);
    assert.deepEqual(published.cohorts, prior.cohorts);
  } finally {
    const target = realpathSync(dir);
    assert.equal(dirname(target), tempRoot); assert.ok(basename(target).startsWith('apex-paths-'));
    rmSync(target, { recursive: true, force: true });
  }
});
