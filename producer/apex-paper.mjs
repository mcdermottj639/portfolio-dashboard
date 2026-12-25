// Apex v2.9 PAPER research engine (rules "v2.9-paper-1"). Pure functions + a CLI.
//
// This scanner supplies the week's original selection to the separate, reviewed
// apex-live.mjs publisher. Daily rankings, synthetic fills, paths and returns
// stay in data/apex-paper-v29.json for research and independent measurement.
//
// Coverage rule: every row of the eligible universe is scored. The scanner returns at most
// 200 rows per query, so the caller pulls the universe in batches (sector / market-cap
// slices); this module de-duplicates them, checks each batch returned all of its rows
// (rows === total_items) and reports the real count. An incomplete pull is published as
// status "partial" with the actual coverage — never as a complete scan.
//
// Thresholds are the approved v2.9-paper-1 starting points. Never loosen one without
// bumping RULES_VERSION.

import ApexLive from '../ui/apex-live.js';
import { coverageProblem } from './apex-scan-proof.mjs';
import { strictSession, CALENDAR_COVERAGE, etDate } from './market.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RULES_VERSION = 'v2.9-paper-1';
export const FILTERS = { minMarketCap: 2e9, minAvgVolume: 500000, minPrice: 10 };
export const C = {
  RR_MIN: 1.5, PE_MAX: 100, EARN_DAYS: 3, TECH_BATCH_MAX: 0.40, PICKS_MAX: 4,
  SECTOR_MAX: 2, SETUP_C_MAX: 2, W_MIN: 8, W_MAX: 20, PICK_BUDGET: 60, LIST_MAX: 25,
};
export const SETUP_LABEL = { A: 'breakout', B: 'pullback', C: 'reversal' };
const TECH_SECTORS = new Set(['Technology', 'Communication Services']);

const num = v => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lin = (v, lo, hi) => clamp((v - lo) / (hi - lo) * 10, 0, 10);
const r2 = v => v == null ? null : Math.round(v * 100) / 100;
const r1 = v => v == null ? null : Math.round(v * 10) / 10;

// ui/apex-live.js owns the weekly calendar: one list a week, on its list days only.
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s));
const dayOf = c => String((c && c.asOf) || '').slice(0, 10);
const inWeek = (cohorts, date) => (Array.isArray(cohorts) ? cohorts : []).some(c => isDate(dayOf(c)) && ApexLive.week(dayOf(c)) === ApexLive.week(date));
/** Should this run make the week's list? True on a list day while the week has none. */
export function weekStatus(prior, asOf) {
  if (!Number.isFinite(Date.parse(asOf))) return null;
  const today = etDate(new Date(asOf));
  const held = ((prior && prior.cohorts) || []).filter(c => inWeek([c], today)).map(c => c.asOf);
  return { week: ApexLive.week(today), listDay: ApexLive.listDay(today), listAsOf: held[0] || null, makeList: ApexLive.listDay(today) && !held.length };
}

/** Accepts a bare preview_scan payload, its JSON string, or an MCP envelope ([{type,text}] / {content}). */
export function unwrap(raw) {
  let v = raw;
  for (let i = 0; i < 4; i++) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } continue; }
    if (Array.isArray(v) && v[0] && typeof v[0].text === 'string') { v = v[0].text; continue; }
    if (v && Array.isArray(v.content)) { v = v.content; continue; }
    break;
  }
  const res = v && v.data && v.data.result ? v.data.result : (v && v.result ? v.result : null);
  if (!res || !Array.isArray(res.results)) return null;
  return { total: num(res.total_items), rows: res.results };
}

/** One scanner row -> the numeric record the rules use. Blank cells stay null (never 0). */
export function parseRow(r) {
  const c = r.columns || {};
  return {
    sym: r.ticker || c.Symbol || null, name: c.Name || null, sector: c.sector || null,
    last: num(c.Last) ?? num(c.px), close: num(c.lastClose),
    sma20: num(c.sma20), sma50: num(c.sma50), sma70: num(c.sma70), sma100: num(c.sma100), sma200: num(c.sma200),
    c63: num(c.c63), c126: num(c.c126), h20: num(c.h20), l20: num(c.l20), h63: num(c.h63), l63: num(c.l63), h126: num(c.h126),
    rsi: num(c.RSI) ?? num(c.rsi14), atr: num(c['Average true range']) ?? num(c.atr14),
    revG: num(c.revG), pe: num(c['P/E']) ?? num(c.pe), fpe: num(c['Forward P/E']) ?? num(c.fpe),
    earn: num(c['Earnings date']) ?? num(c.earn), mcap: num(c['Market cap']) ?? num(c.mcap),
    vol30: num(c['Average volume']) ?? num(c.vol30), dayVol: num(c.Volume),
  };
}

/** Merge batches: de-duplicate by ticker, and say honestly whether every batch came back whole. */
export function mergeBatches(batches) {
  const seen = new Map(); let dup = 0; const meta = []; let complete = true; let eligible = 0;
  for (const b of batches) {
    const u = unwrap(b.payload);
    if (!u) { meta.push({ label: b.label, total: null, rows: 0, error: 'unreadable' }); complete = false; continue; }
    const whole = u.total != null && u.rows.length === u.total;
    if (!whole) complete = false;
    eligible += u.total ?? u.rows.length;
    meta.push({ label: b.label, total: u.total, rows: u.rows.length });
    for (const raw of u.rows) {
      const p = parseRow(raw); if (!p.sym) continue;
      if (seen.has(p.sym)) { dup++; continue; }
      seen.set(p.sym, p);
    }
  }
  return { rows: [...seen.values()], duplicatesRemoved: dup, batches: meta, complete, eligibleReported: eligible };
}

function ymdToDate(ymd) { if (ymd == null) return null; const s = String(Math.round(ymd)); if (s.length !== 8) return null; return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; }
/** Market days from `from` (exclusive) to `to` (inclusive); negative when `to` is earlier. NYSE calendar from
 *  market.mjs, the same days the app counts in ApexEntry.withinSessions. Outside its verified years a weekday counts. */
export function tradingDaysBetween(from, to) {
  const a = new Date(from + 'T12:00:00Z'), b = new Date(to + 'T12:00:00Z');
  if (!(a < b)) return a.getTime() === b.getTime() ? 0 : -1;
  let n = 0; const d = new Date(a);
  while (d < b) {
    d.setUTCDate(d.getUTCDate() + 1);
    const session = strictSession(d.toISOString().slice(0, 10)), w = d.getUTCDay();
    if (session === undefined ? w !== 0 && w !== 6 : !!session) n++;
  }
  return n;
}

export function fundamentalScore(g, pe) {
  if (g == null) return 5;
  if (g < 0) return 2;
  if (pe == null || pe <= 0) return g > 10 ? 5 : 3;
  if (pe > 80) return 3;
  if (g < 5) return 3;
  if (g < 10) return 5.5;
  if (pe >= 60) return g > 20 ? 6 : 5.5;
  if (g > 20) return pe < 40 ? 9.5 : 8;
  return 7.5;
}
export function rrPoints(rr) {
  if (rr == null) return null;
  if (rr >= 3) return 9.5;
  if (rr >= 2) return 6 + (rr - 2) * 2;
  if (rr >= 1.5) return 4 + (rr - 1.5) * 2;
  return 1 + clamp(rr, 0, 1.5) / 1.5 * 2;
}

/** Which of the three approved setups a row matches on price structure (null = none). */
export function setupOf(p) {
  const { last: px, sma20, sma50, sma200, rsi } = p;
  if ([px, sma20, sma50, sma200, rsi].some(v => v == null)) return null;
  if (px > sma200 && px > sma50 && rsi >= 55 && rsi <= 75) return 'A';
  if (px > sma200 && sma50 > sma200 && px < sma20 * 1.01 && rsi >= 35 && rsi <= 55) return 'B';
  if (px < sma200 && px > sma50 && sma20 > sma50 && rsi >= 50 && rsi <= 70) return 'C';
  return null;
}

/** Score one row. bench = {last, c63, c126} for SPY. opts: {today, themeMap, checks:{SYM:{improving,tradable}}}. */
export function scoreRow(p, bench, opts = {}) {
  const px = p.last, setup = setupOf(p);
  const out = { sym: p.sym, name: p.name, sector: p.sector, setup, setupLabel: setup ? SETUP_LABEL[setup] : null };
  const tm = opts.themeMap || {};
  const mapped = typeof tm[p.sym] === 'string' ? tm[p.sym].toLowerCase() : null;
  out.theme = (mapped && /tech|ai|cyber|semi|software/.test(mapped)) || !p.sector || TECH_SECTORS.has(p.sector) ? 'tech' : p.sector;
  if (px == null) return { ...out, composite: null, fails: ['no price'], noData: true };

  // Momentum (40%): relative strength 6m / 3m vs SPY, trend, proximity to the 6-month high.
  const spy3 = bench && bench.last && bench.c63 ? (bench.last / bench.c63 - 1) * 100 : null;
  const spy6 = bench && bench.last && bench.c126 ? (bench.last / bench.c126 - 1) * 100 : null;
  const rs3 = p.c63 && spy3 != null ? (px / p.c63 - 1) * 100 - spy3 : null;
  const rs6 = p.c126 && spy6 != null ? (px / p.c126 - 1) * 100 - spy6 : null;
  // SMA50 as it stood 20 sessions ago, from the 70- and 20-day averages: (70*SMA70 - 20*SMA20) / 50.
  const sma50Prev = p.sma70 != null && p.sma20 != null ? (70 * p.sma70 - 20 * p.sma20) / 50 : null;
  const slope = sma50Prev && p.sma50 ? (p.sma50 / sma50Prev - 1) * 100 : null;
  const tparts = [
    p.sma50 ? [0.45, lin((px / p.sma50 - 1) * 100, -12, 12)] : null,
    p.sma50 && p.sma100 ? [0.35, lin((p.sma50 / p.sma100 - 1) * 100, -8, 8)] : null,
    slope != null ? [0.20, lin(slope, -6, 6)] : null,
  ].filter(Boolean);
  const trend = tparts.length ? tparts.reduce((s, [w, v]) => s + w * v, 0) / tparts.reduce((s, [w]) => s + w, 0) : null;
  const offHigh = p.h126 ? (px / p.h126 - 1) * 100 : null;
  const mparts = [
    rs6 != null ? [0.30, lin(rs6, -20, 30)] : null, rs3 != null ? [0.25, lin(rs3, -15, 20)] : null,
    trend != null ? [0.25, trend] : null, offHigh != null ? [0.20, lin(offHigh, -45, 0)] : null,
  ].filter(Boolean);
  const M = mparts.length >= 2 ? mparts.reduce((s, [w, v]) => s + w * v, 0) / mparts.reduce((s, [w]) => s + w, 0) : null;

  // Fundamental (35%).
  const g = p.revG == null ? null : p.revG * 100;
  const F = fundamentalScore(g, p.pe);

  // Reward / risk at entry (25%).
  const atr = p.atr;
  let entry = px * 1.003, entryType = 'limit';
  const breakout = setup === 'A' && p.h20 && p.l20 && px >= p.h20 * 0.97 && (p.h20 - p.l20) <= 0.12 * px;
  if (breakout) { entry = p.h20 * 1.005 * 1.01; entryType = 'buy-stop-limit'; }
  let tp1 = null, tp1Basis = null, stop = null, stopBasis = null, rr = null;
  if (atr) {
    if (p.h63 && p.h63 > entry) { tp1 = p.h63; tp1Basis = '3-month high'; } else { tp1 = entry + 2 * atr; tp1Basis = 'entry + 2xATR (no resistance above)'; }
    const cands = [[p.sma50, '50-day average'], [entry - 2 * atr, 'entry - 2xATR'], [p.l63, '3-month low']]
      .filter(([v]) => v != null && v <= entry - atr).sort((a, b) => b[0] - a[0]);
    if (cands.length) { stop = cands[0][0]; stopBasis = cands[0][1]; } else { stop = entry - 2 * atr; stopBasis = 'entry - 2xATR'; }
    rr = (tp1 - entry) / (entry - stop);
  }
  const R = rrPoints(rr);
  const composite = M != null && R != null ? 0.40 * M + 0.35 * F + 0.25 * R : null;

  // Qualification. Each failed test is named; nothing is waived.
  const fails = [], unlock = [], keys = [];
  const fail = (k, f, u) => { keys.push(k); fails.push(f); if (u) unlock.push(u); };
  if (p.sym === (opts.core || 'IREN')) fail('owner-managed', 'owner-managed core: never a paper pick or a proposed sale');
  if (!setup) fail('no-setup', 'matches none of the three setups');
  if (rr == null) fail('no-levels', 'ATR missing: no stop/target');
  else if (rr < C.RR_MIN) fail('rr', `R/R ${rr.toFixed(2)} under ${C.RR_MIN}`);
  if (p.pe != null && p.pe > C.PE_MAX) fail('pe', `P/E ${p.pe.toFixed(0)} over ${C.PE_MAX}`, `P/E at or under ${C.PE_MAX}`);
  if (g == null) fail('growth-unknown', 'revenue growth not reported by the feed (fails closed)', 'a reported revenue-growth figure');
  else if (g < 0) fail('growth-neg', `revenue growth ${g.toFixed(1)}% negative`, 'revenue growth back above 0%');
  const earnDate = ymdToDate(p.earn);
  if (earnDate && opts.today) {
    const d = tradingDaysBetween(opts.today, earnDate);
    if (d >= 0 && d <= C.EARN_DAYS) fail('earnings', `earnings ${earnDate} inside ${C.EARN_DAYS} trading days`, `after the ${earnDate} report`);
  }
  if (setup === 'A') {
    if (rs3 == null || rs3 <= 0) fail('rs3', `3-month return ${rs3 == null ? 'unknown' : rs3.toFixed(1) + 'pp'} vs SPY not positive`, '3-month return ahead of SPY');
    const nearHigh = p.h63 && px >= p.h63 * 0.95;
    if (!nearHigh && !breakout) fail('not-near-high', `${p.h63 ? ((px / p.h63 - 1) * 100).toFixed(1) : '?'}% off the 3-month high`, 'price within 5% of the three-month high or above it, or a qualifying tight range breakout');
  } else if (setup === 'B') {
    if (atr && p.sma20 && px > p.sma20 + 0.5 * atr) fail('not-pulled-back', 'not pulled back to the 20-day', `price at or under $${(p.sma20 + 0.5 * atr).toFixed(2)}`);
    if (g != null && g >= 0 && g < 10) fail('growth-low', `revenue growth ${g.toFixed(1)}%: pullback needs 10%`, 'revenue growth of 10% or more');
    if (trend == null || trend < 5) fail('trend', `trend score ${trend == null ? 'unknown' : trend.toFixed(1)}: pullback needs 5`, 'trend score of 5 or more');
  } else if (setup === 'C') {
    if (slope == null || slope <= 0) fail('slope', '50-day average not rising', '50-day average rising over 20 sessions');
    if (!p.l63 || px < p.l63 * 1.15) fail('off-low', 'under 15% above the 3-month low', p.l63 ? `price at or above $${(p.l63 * 1.15).toFixed(2)}` : null);
    if (rs3 == null || rs3 <= 0) fail('rs3', '3-month return vs SPY not positive', '3-month return ahead of SPY');
    const chk = opts.checks && opts.checks[p.sym];
    if (!chk || chk.improving == null) fail('growth-trend-unchecked', 'quarter-over-quarter growth trend not verified (fails closed)', 'latest quarter growth at or above the prior quarter');
    else if (!chk.improving) fail('growth-not-improving', 'growth not improving vs the prior quarter', 'latest quarter growth at or above the prior quarter');
  }
  const chk = opts.checks && opts.checks[p.sym];
  if (chk && chk.tradable === false) fail('not-tradable', 'not buyable on Robinhood', null);

  // A changed quote can move both levels or switch setups. An isolated
  // fixed-level calculation is only illustrative, never a qualifying price.
  if (keys.includes('rr')) {
    if (keys.length === 1 && !breakout && p.h63 > entry && stop !== entry - 2 * atr) {
      const ceiling = Math.floor(100 * (tp1 + C.RR_MIN * stop) / (1 + C.RR_MIN)) / 100;
      unlock.push(`R/R entry ceiling is $${ceiling.toFixed(2)} only if stop and target stay fixed`);
    }
    unlock.push(`Recheck all tests in the same scan. Recalculate entry, stop and target for R/R of at least ${C.RR_MIN}`);
  }

  return {
    ...out, composite: r2(composite), momentum: r1(M), fundamental: r1(F), rrScore: r1(R), rr: r2(rr),
    last: r2(px), entry: r2(entry), entryType, stop: r2(stop), stopBasis, tp1: r2(tp1), tp1Basis,
    atr: r2(atr), rsi: r1(p.rsi), rs3: r1(rs3), rs6: r1(rs6), trend: r1(trend),
    relVol: p.dayVol && p.vol30 ? r2(p.dayVol / p.vol30) : null,
    revGrowthPct: r1(g), pe: r1(p.pe), peType: 'trailing', marketCapB: p.mcap ? r1(p.mcap / 1e9) : null,
    earningsDate: earnDate, halfSize: setup === 'C', fails, failKeys: keys, unlock: unlock.filter(Boolean).join('; '),
    why: setup ? `${SETUP_LABEL[setup]}: momentum ${M == null ? 'n/a' : M.toFixed(1)}, growth ${g == null ? 'n/a' : g.toFixed(0) + '%'}, R/R ${rr == null ? 'n/a' : rr.toFixed(2)}` : null,
  };
}

const REJ_LABEL = {
  'owner-managed': 'Owner-managed core (IREN)', 'no-setup': 'No setup (not a breakout, pullback or reversal)', rr: 'Reward/risk under 1.5 at entry', pe: 'P/E over 100',
  'growth-unknown': 'Revenue growth not reported', 'growth-neg': 'Revenue growth negative', 'growth-low': 'Pullback: growth under 10%',
  earnings: 'Earnings inside 3 trading days', rs3: 'Not ahead of SPY over 3 months', 'not-near-high': 'Breakout: too far below 3-month high',
  'not-pulled-back': 'Pullback: not at the 20-day yet', trend: 'Pullback: trend score under 5', slope: 'Reversal: 50-day not rising',
  'off-low': 'Reversal: under 15% above 3-month low', 'growth-trend-unchecked': 'Reversal: growth trend not verified',
  'growth-not-improving': 'Reversal: growth not improving', 'not-tradable': 'Not buyable on Robinhood', 'no-levels': 'No ATR: no stop/target',
};

/** Indicative weekly batch from the qualified list: top by score, max 2 a sector, max 2 reversals, tech <= 40% of the batch. */
export function buildBatch(qualified, vols) {
  const picks = [], blocked = []; const bySector = {}; let nC = 0;
  for (const q of qualified) {
    if (picks.length >= C.PICKS_MAX) break;
    if ((bySector[q.sector] || 0) >= C.SECTOR_MAX) { blocked.push({ sym: q.sym, reason: `sector limit (${C.SECTOR_MAX} per sector)` }); continue; }
    if (q.setup === 'C' && nC >= C.SETUP_C_MAX) { blocked.push({ sym: q.sym, reason: 'reversal limit (2 per batch)' }); continue; }
    bySector[q.sector] = (bySector[q.sector] || 0) + 1; if (q.setup === 'C') nC++;
    picks.push(q);
  }
  // Size by score / volatility (ATR as % of price stands in for 60-day realized vol until the list is made).
  const haveVol = !!vols && picks.every(q => vols[q.sym] > 0);
  let w = picks.map(q => q.composite / (haveVol ? vols[q.sym] : Math.max(0.5, (q.atr / q.last) * 100)));
  const norm = () => { const s = w.reduce((a, b) => a + b, 0); w = s ? w.map(x => x / s * C.PICK_BUDGET) : w; };
  norm(); w = w.map(x => clamp(x, C.W_MIN, C.W_MAX));
  w = w.map((x, i) => picks[i].setup === 'C' ? x * 0.5 : x);
  const out = picks.map((q, i) => ({ sym: q.sym, theme: q.theme, weightPct: w[i], min: C.W_MIN * (q.setup === 'C' ? 5 : 10) }));
  // Tech batch rule: tech picks hold at most 40% of the batch's picked weight; scale tech down only.
  const tot = () => out.reduce((s, o) => s + o.weightPct, 0);
  const tech = () => out.filter(o => o.theme === 'tech').reduce((s, o) => s + o.weightPct, 0);
  for (let guard = 0; guard < 6 && tot() > 0 && tech() / tot() > C.TECH_BATCH_MAX + 1e-9; guard++) {
    const other = tot() - tech(); const cap = other * C.TECH_BATCH_MAX / (1 - C.TECH_BATCH_MAX); const k = tech() ? cap / tech() : 0;
    for (const o of out) if (o.theme === 'tech') o.weightPct *= k;
    for (let i = out.length - 1; i >= 0; i--) if (out[i].theme === 'tech' && out[i].weightPct < C.W_MIN) {
      blocked.unshift({ sym: out[i].sym, reason: 'tech batch rule: tech may hold at most 40% of the batch' }); out.splice(i, 1);
    }
  }
  // The published tenths are the real weights, and rounding a batch capped at exactly 40% can land just over it.
  // Give the fewest tech tenths back to cash, largest weight first (lower rank breaks a tie). A tech pick already at
  // the minimum leaves the batch, as the rule above does. No other weight changes.
  for (const o of out) o.tenths = Math.round(o.weightPct * 10);
  const sum = list => list.reduce((s, o) => s + o.tenths, 0), techs = () => out.filter(o => o.theme === 'tech');
  while (sum(techs()) * 10 > sum(out) * Math.round(C.TECH_BATCH_MAX * 10)) {
    const trim = techs().filter(o => o.tenths > o.min).reduce((a, o) => (!a || o.tenths >= a.tenths ? o : a), null);
    if (trim) { trim.tenths--; continue; }
    const last = techs().at(-1);
    blocked.unshift({ sym: last.sym, reason: 'tech batch rule: tech may hold at most 40% of the batch' }); out.splice(out.indexOf(last), 1);
  }
  const total = sum(out);
  return {
    picks: out.map(o => ({ sym: o.sym, weightPct: o.tenths / 10 })), blocked,
    techBatchPct: total ? r1(sum(techs()) / total * 100) : null, cashPct: (1000 - total) / 10, sizedBy: haveVol ? '60-day realized volatility' : 'ATR stand-in',
  };
}

/** Whole run -> the published document. */
/** Marks are stamped once and never recomputed: a mark already stored for (cohort, sym, horizon) wins. */
export function mergeMarks(prior, add) {
  const key = m => `${m.asOf}|${m.sym}|${m.horizon}`; const have = new Set((prior || []).map(key)); const out = [...(prior || [])];
  for (const m of add || []) if (m && m.asOf && m.sym && m.horizon && !have.has(key(m))) { have.add(key(m)); out.push(m); }
  return out;
}
/** Descriptive record per horizon, built only from stored marks. */
export function metricsOf(marks) {
  const by = {};
  for (const m of marks || []) { if (m.alpha == null) continue; (by[m.horizon] = by[m.horizon] || []).push(m.alpha); }
  const out = {};
  for (const [h, a] of Object.entries(by)) out[h] = { n: a.length, hit: r2(a.filter(x => x > 0).length / a.length), avgAlpha: r2(a.reduce((s, x) => s + x, 0) / a.length) };
  return out;
}

/**
 * REJECTED-NAMES LEDGER (owner, 2026-11-18: "Start paper review"). Paper only, read by nothing live.
 * Once a week, with the pick cohort, freeze the names a single rule turned away so they can be graded
 * the same way as the picks. It answers "are the rules filtering out names that go on to beat SPY?"
 * one filter at a time. Two sources:
 *   live v2.8 scan (data/apex-targets.json, only when it is dated the same day): names blocked by the
 *     40% tech cap, and names dropped for reward/risk under 1.5;
 *   this paper scan: the best few names that failed exactly ONE test, grouped by that test.
 * Every ledger name enters on paper at the next session's open. No threshold is changed by this.
 */
export const SHADOW = { PER_GATE: 5, COST_PP: 0.20, GATES: ['rr', 'trend', 'not-near-high', 'not-pulled-back', 'growth-low', 'growth-neg', 'pe', 'rs3', 'slope', 'off-low'] };
export const SHADOW_LABEL = { 'live-pick': 'Live v2.8: picked (control arm, graded on paper)', 'live-tech-cap': 'Live v2.8: blocked by the 40% tech cap', 'live-rr': 'Live v2.8: reward/risk under 1.5 at entry' };
export const LIVE_GATES = ['live-pick', 'live-tech-cap', 'live-rr'];
/** Live v2.8 names for one ledger cohort: the picks (control arm) and the two single-rule rejects. Read-only copy of the live file. */
export function liveLedger(v28, core = 'IREN') {
  const out = []; const have = new Set(); const top = Object.fromEntries((Array.isArray(v28 && v28.top5) ? v28.top5 : []).filter(x => x && x.sym).map(x => [x.sym, x.composite ?? null]));
  const add = (sym, gate, composite) => { const k = gate + '|' + sym; if (!sym || sym === core || have.has(k)) return; have.add(k); out.push({ sym, gate, source: 'live v2.8', composite: composite ?? null, entryRule: 'next session open', entryPx: null, entryDate: null, status: 'pending' }); };
  for (const sym of Object.keys((v28 && v28.targets) || {})) add(sym, 'live-pick', top[sym]);
  for (const b of Array.isArray(v28 && v28.blockedByTheme) ? v28.blockedByTheme : []) if (b && b.sym) add(b.sym, 'live-tech-cap', b.composite);
  for (const b of Array.isArray(v28 && v28.vetoed) ? v28.vetoed : []) if (b && b.sym && /^R\/R at entry/.test(String(b.why || ''))) add(b.sym, 'live-rr', b.composite);
  return out;
}
/** The next session's 9:30 AM ET open after a cohort date (weekdays; market holidays are not modelled). */
export function nextOpenMs(cohortAsOf) {
  const s = String(cohortAsOf || ''); const d = new Date(s.slice(0, 10) + 'T12:00:00Z'); if (isNaN(d)) return null;
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  const off = (/[+-]\d\d:\d\d$/.exec(s) || ['-05:00'])[0];
  return Date.parse(d.toISOString().slice(0, 10) + 'T09:30:00' + off);
}
/**
 * Late live names (owner, 2026-11-18: "Do not silently omit rejected live Apex candidates"). The weekly paper run
 * (7:52 AM ET) usually runs before the live targets copy (8:30 AM / 12:30 PM ET). Every ledger name enters at the
 * next session's open, so live names added by any run before that open are graded exactly like names frozen at
 * 7:52: no look-ahead. After that open a cohort with no live names is marked missing, never left silent.
 */
export function settleLive(cohort, v28, runAsOf) {
  if (!cohort || cohort.liveIncluded || cohort.liveStatus === 'missing') return cohort;
  const run = Date.parse(runAsOf); const open = nextOpenMs(cohort.asOf); const day = String(cohort.asOf || '').slice(0, 10);
  if (open == null || isNaN(run)) return cohort;
  const fresh = !!(v28 && String(v28.asOf || '').slice(0, 10) === day);
  if (run < open && fresh) {
    const have = new Set((cohort.picks || []).map(p => p.gate + '|' + p.sym));
    const add = liveLedger(v28).filter(p => !have.has(p.gate + '|' + p.sym));
    return { ...cohort, picks: [...add, ...(cohort.picks || [])], liveIncluded: true, liveRulesVersion: v28.rulesVersion || null, liveStatus: 'added-late', liveAddedAt: runAsOf, liveNote: null };
  }
  if (run >= open) return { ...cohort, liveStatus: 'missing', liveNote: `Live v2.8 names missing for this week: no live scan file dated ${day} reached the dashboard before the next session opened. Paper and paper-rejected names are still graded.` };
  return { ...cohort, liveStatus: 'pending', liveNote: 'Live v2.8 names wait for this morning\'s targets copy; any run before the next session opens adds them.' };
}
export function shadowPicks(near, v28, today, core = 'IREN') {
  const out = []; const have = new Set();
  const add = (sym, gate, source, composite) => { const k = gate + '|' + sym; if (!sym || sym === core || have.has(k)) return; have.add(k); out.push({ sym, gate, source, composite: composite ?? null, entryRule: 'next session open', entryPx: null, entryDate: null, status: 'pending' }); };
  const liveFresh = !!(v28 && today && String(v28.asOf || '').slice(0, 10) === today);
  if (liveFresh) for (const p of liveLedger(v28, core)) { const k = p.gate + '|' + p.sym; if (!have.has(k)) { have.add(k); out.push(p); } }
  for (const g of SHADOW.GATES) {
    let n = 0;
    for (const q of near) { if (n >= SHADOW.PER_GATE) break; if ((q.failKeys || [])[0] === g && (q.failKeys || []).length === 1) { add(q.sym, 'paper-' + g, 'paper v2.9', q.composite); n++; } }
  }
  return { picks: out, liveFresh };
}
/** Per-gate record from stored marks only. avgAlphaNet takes 10 bps of slippage per side off each name. */
export function shadowMetrics(cohorts, marks) {
  const by = {};
  for (const c of cohorts || []) for (const p of (c && c.picks) || []) {
    if (!p || p.status !== 'entered') continue;
    for (const m of marks || []) {
      if (!m || m.asOf !== c.asOf || m.sym !== p.sym || m.alpha == null) continue;
      ((by[p.gate] = by[p.gate] || {})[m.horizon] = by[p.gate][m.horizon] || []).push(m.alpha);
    }
  }
  const out = {};
  for (const [g, hs] of Object.entries(by)) { out[g] = { label: SHADOW_LABEL[g] || ('Paper v2.9: ' + (REJ_LABEL[g.replace(/^paper-/, '')] || g)) };
    for (const [h, a] of Object.entries(hs)) { const avg = a.reduce((s, x) => s + x, 0) / a.length; out[g][h] = { n: a.length, hit: r2(a.filter(x => x > 0).length / a.length), avgAlpha: r2(avg), avgAlphaNet: r2(avg - SHADOW.COST_PP) }; } }
  return out;
}

/**
 * EVALUATION SPEC eval-2 — LOCKED (owner, 2026-11-18: "Use fixed evaluation criteria. Do not loosen live rules
 * based on preliminary results."). Full text: producer/APEX-PAPER-EVAL.md. Changing any value here is a visible
 * spec change (tests pin it) and needs Jack's approval; it never changes a live rule.
 * eval-2 (owner, 2026-12-23) moves only the freeze day from Monday to the weekly list day. The measures are eval-1's.
 * Every arm is measured the same way: entry at the next session's open after the weekly cohort date, marks at
 * 5/30/60/90 trading days, alpha = stock return minus SPY over the same dates, equal weight per name, a flat
 * 0.20-point round-trip cost. These are RAW per-name results. Simulated portfolio results (weights, stops,
 * drawdown, exposure, financing) need a daily price path per entered name and are reported separately.
 */
export const EVAL = Object.freeze({
  version: 'eval-2', horizons: [5, 30, 60, 90], primaryHorizon: 30, entry: 'next session open after the weekly cohort date',
  noFillDays: 10, benchmark: 'SPY over the same dates', costPctRoundTrip: 0.20, minCohorts: 12, weighting: 'equal weight per name',
  arms: Object.freeze([
    { key: 'live', label: 'Live v2.8 picks', gates: ['live-pick'] },
    { key: 'paper', label: 'v2.9 paper picks', gates: ['paper-pick'] },
    { key: 'rejectedLive', label: 'Rejected by a live rule', gates: ['live-tech-cap', 'live-rr'] },
    { key: 'rejectedPaper', label: 'Rejected by one paper test', gates: SHADOW.GATES.map(g => 'paper-' + g) },
  ]),
});
const median = a => { const b = [...a].sort((x, y) => x - y); const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
/** Raw per-arm record from stored marks only (eval-2). Simulated portfolio results stay null until daily paths exist. */
export function evaluate(cohorts, marks, shadowCohorts, shadowMarks, paths = null, options = {}) {
  const rows = []; // {arm-gate, cohort, sym}
  for (const c of cohorts || []) for (const p of (c && c.picks) || []) if (p && p.status === 'entered') rows.push({ gate: 'paper-pick', asOf: c.asOf, sym: p.sym, marks });
  for (const c of shadowCohorts || []) for (const p of (c && c.picks) || []) if (p && p.status === 'entered') rows.push({ gate: p.gate, asOf: c.asOf, sym: p.sym, marks: shadowMarks });
  const arms = {};
  for (const a of EVAL.arms) {
    const mine = rows.filter(r => a.gates.includes(r.gate)); const by = {}; const seen = new Set();
    for (const r of mine) for (const m of r.marks || []) {
      if (!m || m.asOf !== r.asOf || m.sym !== r.sym || m.alpha == null || !EVAL.horizons.includes(m.horizon)) continue;
      const k = a.key + '|' + r.asOf + '|' + r.sym + '|' + m.horizon; if (seen.has(k)) continue; seen.add(k); // one name counts once per arm, even under two gates
      (by[m.horizon] = by[m.horizon] || []).push(m.alpha);
    }
    const coh = new Set(mine.map(r => r.asOf)); const h = {};
    for (const [hz, v] of Object.entries(by)) { const avg = v.reduce((s, x) => s + x, 0) / v.length; h[hz] = { n: v.length, hit: r2(v.filter(x => x > 0).length / v.length), avgAlpha: r2(avg), medianAlpha: r2(median(v)), avgAlphaNet: r2(avg - EVAL.costPctRoundTrip) }; }
    arms[a.key] = { label: a.label, cohorts: coh.size, entered: mine.length, horizons: h, descriptive: coh.size < EVAL.minCohorts };
  }
  const simulated = simulate(cohorts, shadowCohorts, paths, SIM.holdDays, options);
  return { version: EVAL.version, spec: 'producer/APEX-PAPER-EVAL.md', arms, simulated,
    simulatedNote: simulated ? simulated.note : 'Simulated portfolio results (weights, stops, drawdown, exposure, financing) are not measured yet: they need a daily price path per entered name.',
    note: `Raw per-name results vs SPY, equal weight, ${EVAL.costPctRoundTrip} points round-trip cost. Descriptive only until ${EVAL.minCohorts} weekly cohorts per arm; no live rule changes on this evidence.` };
}

/**
 * Simulated portfolio spec `sim-1` (paper only; see producer/APEX-PAPER-EVAL.md). Daily price paths are stored per
 * cohort and symbol as [date, open, low, close]: read-only prices supplied by the scheduled task (--paths).
 * Each entered name is held from its entry open for 30 trading days or until its frozen stop is hit (exit at the
 * stop, or at the open when the day opens below it). Paper cohorts keep their frozen weights (the rest is cash);
 * the live v2.8 control arm is equal weight. 0.20 points round trip per position; margin interest not modelled.
 */
export const SIM = Object.freeze({ version: 'sim-1', holdDays: 30, costPctRoundTrip: 0.20, arms: Object.freeze(['paper', 'live']), keepCohorts: 26,
  stopFill: 'the stop, or the open when the day opens below it', weighting: 'paper: frozen cohort weights, rest cash; live: equal weight', financing: 'margin interest not modelled' });
// Economic conventions stay sim-1. New computations explicitly identify stricter evidence admission;
// existing published results without this marker are not retrospectively certified or relabelled.
export const SIM_VALIDATION = 'session-validation-1';

class PathValidationError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const pathError = code => { throw new PathValidationError(code); };
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const sameRow = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function pathCutoff(asOf) {
  if (asOf === undefined) return Infinity; // Pure helpers can validate historical rows without a run clock.
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(asOf) ||
      !Number.isFinite(Date.parse(asOf)) || new Date(asOf.slice(0, 10) + 'T12:00:00Z').toISOString().slice(0, 10) !== asOf.slice(0, 10)) pathError('INVALID_ASOF');
  return Date.parse(asOf);
}
function validateRow(row, cutoff) {
  if (!Array.isArray(row) || row.length !== 4 || !row.slice(1).every(positive)) pathError('INVALID_PRICE_ROW');
  const session = strictSession(row[0]);
  if (session === undefined) pathError('UNKNOWN_SESSION');
  if (session === null) pathError('CLOSED_SESSION');
  if (session.closeAt > cutoff) pathError('UNFINISHED_SESSION');
  if (row[2] > row[1] || row[2] > row[3]) pathError('IMPOSSIBLE_LOW');
}
function validateStoredRows(rows, cutoff) {
  if (!Array.isArray(rows)) pathError('INVALID_PATH');
  let previous = null;
  for (const row of rows) {
    validateRow(row, cutoff);
    if (previous !== null && row[0] <= previous) pathError('UNORDERED_STORED_PATH');
    previous = row[0];
  }
}
function nextSessionDay(day) {
  const d = new Date(day + 'T12:00:00Z');
  for (;;) {
    d.setUTCDate(d.getUTCDate() + 1);
    const date = d.toISOString().slice(0, 10), session = strictSession(date);
    if (session === undefined) return null;
    if (session) return date;
  }
}
/** Admit new rows atomically. Frozen records are never repaired or replaced on conflict. */
export function mergePaths(prior, fresh, { asOf } = {}) {
  const cutoff = pathCutoff(asOf), out = new Map();
  for (const [which, src] of [['stored', prior], ['new', fresh]]) {
    if (src == null) continue;
    if (!record(src)) pathError('INVALID_PATHS');
    for (const [k, syms] of Object.entries(src)) {
      if (!record(syms)) pathError('INVALID_COHORT_PATHS');
      const cohort = out.get(k) || new Map();
      out.set(k, cohort);
      for (const [sym, rows] of Object.entries(syms)) {
        if (!Array.isArray(rows)) pathError('INVALID_PATH');
        if (which === 'stored') validateStoredRows(rows, cutoff);
        const days = cohort.get(sym) || new Map();
        for (const row of rows) {
          validateRow(row, cutoff);
          if (days.has(row[0]) && !sameRow(days.get(row[0]), row)) pathError('FROZEN_PRICE_CONFLICT');
          if (!days.has(row[0])) days.set(row[0], row.slice());
        }
        cohort.set(sym, days);
      }
    }
  }
  const keep = [...out.keys()].sort().slice(-SIM.keepCohorts);
  return Object.fromEntries(keep.map(k => [k, Object.fromEntries([...out.get(k)].map(([sym, days]) =>
    [sym, [...days.values()].sort((a, b) => a[0].localeCompare(b[0]))]))]));
}

/** One name: entry at its open, out at the stop or after holdDays. Null until the path starts on the entry day. */
export function simName(pick, rows, holdDays = SIM.holdDays, { asOf } = {}) {
  if (!pick || pick.status !== 'entered' || !positive(pick.entryPx) || !strictSession(pick.entryDate) ||
      !Number.isInteger(holdDays) || holdDays < 0) return null;
  try { validateStoredRows(rows, pathCutoff(asOf)); } catch (e) { if (e instanceof PathValidationError) return null; throw e; }
  const days = (rows || []).filter(r => r[0] >= pick.entryDate);
  if (!days.length || days[0][0] !== pick.entryDate) return null;
  const e = pick.entryPx; const stop = pick.stop > 0 && pick.stop < e ? pick.stop : null;
  let minPx = e, exitPx = null, exitDate = null, stopped = false; const curve = [];
  for (let i = 0; i < days.length && i <= holdDays; i++) {
    const [d, o, l, c] = days[i];
    if (i > 0 && d !== nextSessionDay(days[i - 1][0])) return null;
    if (stop && l <= stop) { exitPx = i === 0 ? stop : Math.min(o, stop); exitDate = d; stopped = true; minPx = Math.min(minPx, exitPx); curve.push([d, exitPx / e - 1, false]); break; }
    minPx = Math.min(minPx, l);
    if (i === holdDays) { exitPx = c; exitDate = d; }
    curve.push([d, c / e - 1, i < holdDays]);
  }
  const retPct = r2(curve[curve.length - 1][1] * 100), maxDrawdownPct = r2((minPx / e - 1) * 100);
  if (!Number.isFinite(retPct) || !Number.isFinite(maxDrawdownPct) || curve.some(x => !Number.isFinite(x[1]))) return null;
  return { sym: pick.sym, complete: exitPx != null, stopped, exitDate, retPct, maxDrawdownPct, curve };
}

function assessName(pick, rows, holdDays, options, cohortDate) {
  const result = (state, reason, value = null) => ({ sym: pick?.sym || null, state, reason, value });
  if (pick?.status === 'dropped') return result('excluded', 'recorded_no_fill');
  let cutoff;
  try { cutoff = pathCutoff(options.asOf); } catch { return result('incomplete', 'invalid_run_clock'); }
  if (!Number.isFinite(cutoff)) return result('incomplete', 'run_clock_unavailable');
  if (pick?.status === 'pending') {
    const day = typeof cohortDate === 'string' ? cohortDate.slice(0, 10) : '';
    if (strictSession(day) === undefined) return result('incomplete', 'calendar_unavailable');
    let next = nextSessionDay(day);
    for (let i = 0; i < EVAL.noFillDays; i++) {
      if (!next) return result('incomplete', 'calendar_unavailable');
      if (strictSession(next).closeAt > cutoff) return result('pending', 'entry_unresolved');
      if (i === EVAL.noFillDays - 1) return result('incomplete', 'entry_evidence_overdue');
      next = nextSessionDay(next);
    }
  }
  if (pick?.status !== 'entered' || !positive(pick.entryPx) || !strictSession(pick.entryDate)) return result('incomplete', 'invalid_entry');
  if (!Number.isInteger(holdDays) || holdDays < 0) return result('incomplete', 'invalid_horizon');
  const stored = rows === undefined ? [] : rows;
  try { validateStoredRows(stored, cutoff); } catch (e) { return result('incomplete', e.code || 'invalid_path'); }
  const byDay = new Map(stored.map(r => [r[0], r]));
  let day = pick.entryDate;
  for (let i = 0; i <= holdDays; i++) {
    if (!day) return result('incomplete', 'calendar_unavailable');
    const session = strictSession(day);
    if (!session) return result('incomplete', 'calendar_unavailable');
    if (session.closeAt > cutoff) {
      const value = simName(pick, stored, holdDays, options);
      if (i > 0 && !value) return result('incomplete', 'invalid_path_result');
      return result('pending', 'awaiting_session_close', value);
    }
    const r = byDay.get(day);
    if (!r) return result('incomplete', 'missing_required_session');
    const stopped = positive(pick.stop) && pick.stop < pick.entryPx && r[2] <= pick.stop;
    if (stopped || i === holdDays) {
      const value = simName(pick, stored, holdDays, options);
      return value?.complete ? result('complete', stopped ? 'stop_observed' : 'horizon_observed', value) : result('incomplete', 'invalid_path');
    }
    day = nextSessionDay(day);
  }
}
function benchmarkReturn(rows, start, end, options) {
  try { validateStoredRows(rows, pathCutoff(options.asOf)); } catch { return null; }
  const byDay = new Map(rows.map(r => [r[0], r]));
  for (let day = start; day && day <= end; day = nextSessionDay(day)) {
    if (!byDay.has(day)) return null;
    if (day === end) {
      const value = (byDay.get(end)[3] / byDay.get(start)[1] - 1) * 100;
      return Number.isFinite(r2(value)) ? value : null;
    }
  }
  return null;
}
const canonicalSymbol = sym => typeof sym === 'string' && /^[A-Z0-9][A-Z0-9.-]*$/.test(sym);
function simCohort(asOf, picks, weightOf, paths, holdDays, options, controlState = null, invalidReason = null) {
  const p = (paths && paths[asOf]) || {};
  let evidence = [];
  const empty = (state, reason) => ({ asOf, state, reason, complete: false, portfolioComplete: false,
    benchmarkComplete: false, names: 0, stops: 0, investedPct: null, days: 0, retNetPct: null,
    spyRetPct: null, alphaNetPct: null, maxDrawdownPct: null, avgExposurePct: null,
    worstNameDrawdownPct: null, evidence });
  if (invalidReason) return empty('incomplete', invalidReason);
  if (typeof asOf !== 'string' || !asOf.trim()) return empty('incomplete', 'invalid_cohort_identity');
  if (!Array.isArray(picks)) return empty('incomplete', 'invalid_selections');
  const weights = new Map();
  for (const pk of picks) {
    if (!record(pk) || !canonicalSymbol(pk.sym)) return empty('incomplete', 'invalid_selection');
    if (weights.has(pk.sym)) return empty('incomplete', 'duplicate_selection');
    const weight = weightOf(pk);
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) return empty('incomplete', 'invalid_frozen_weight');
    if (pk.stop != null && !positive(pk.stop)) return empty('incomplete', 'invalid_frozen_stop');
    weights.set(pk.sym, weight);
  }
  const assessed = picks.map(pk => assessName(pk, p[pk.sym], holdDays, options, asOf));
  evidence = assessed.map(({ sym, state, reason }) => ({ sym, state, reason }));
  if (controlState === 'missing') return empty('incomplete', 'live_control_missing');
  if (controlState === 'pending') return empty('pending', 'live_control_pending');
  if (!picks.length || assessed.every(x => x.state === 'excluded')) return empty('excluded', 'no_entered_selections');
  if (assessed.some(x => x.state === 'incomplete')) return empty('incomplete', 'held_name_evidence_incomplete');
  // An unresolved entry or missing current observation must never become cash.
  if (assessed.some(x => x.state === 'pending' && !x.value)) return empty('pending', 'awaiting_entry_or_first_close');
  const names = assessed.filter(x => x.value).map(x => ({ ...x.value, w: weights.get(x.sym) }));
  if (!names.length) return empty('incomplete', 'held_name_evidence_incomplete');
  const dates = [...new Set(names.flatMap(n => n.curve.map(x => x[0])))].sort();
  if (names.some(n => !n.complete && n.curve.at(-1)[0] !== dates.at(-1))) return empty('incomplete', 'held_name_dates_mismatch');
  const total = names.reduce((t, n) => t + n.w, 0);
  let peak = 100, dd = 0, expo = 0, v = 100;
  for (const d of dates) {
    v = 100 - total; let inv = 0;
    for (const n of names) {
      let pt = null; for (const x of n.curve) if (x[0] <= d) pt = x;
      if (!pt) { v += n.w; continue; }
      v += n.w * (1 + pt[1]); if (pt[0] === d || pt[2]) inv += n.w;
    }
    peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); expo += inv;
  }
  const portfolioComplete = assessed.every(n => n.state === 'complete' || n.state === 'excluded');
  const net = (v - 100) - SIM.costPctRoundTrip * total / 100;
  const spyRet = benchmarkReturn(p.SPY, dates[0], dates.at(-1), options);
  const benchmarkComplete = spyRet !== null;
  const complete = portfolioComplete && benchmarkComplete;
  const state = !benchmarkComplete ? 'incomplete' : complete ? 'complete' : 'pending';
  const computed = { asOf, state, reason: !benchmarkComplete ? 'benchmark_evidence_incomplete' : complete ? 'graded' : 'awaiting_horizon',
    complete, portfolioComplete, benchmarkComplete, evidence, names: names.length, stops: names.filter(n => n.stopped).length, investedPct: r1(total), days: dates.length,
    retNetPct: r2(net), spyRetPct: spyRet == null ? null : r2(spyRet), alphaNetPct: spyRet == null ? null : r2(net - spyRet),
    maxDrawdownPct: r2(dd * 100), avgExposurePct: r1(expo / dates.length), worstNameDrawdownPct: Math.min(...names.map(n => n.maxDrawdownPct)) };
  if (Object.values(computed).some(x => typeof x === 'number' && !Number.isFinite(x))) return empty('incomplete', 'nonfinite_portfolio_result');
  return computed;
}

function cohortList(value, paths, holdDays, options, live) {
  if (value == null) return [];
  if (!Array.isArray(value)) return [simCohort(null, null, null, paths, holdDays, options, null, 'invalid_cohort_list')];
  // A calendar cohort is frozen once per Eastern date, not once per timestamp spelling.
  const key = c => {
    if (!record(c) || typeof c.asOf !== 'string' || !c.asOf.trim()) return null;
    if (/T.*(?:Z|[+-]\d\d:\d\d)$/.test(c.asOf) && Number.isFinite(Date.parse(c.asOf))) return etDate(new Date(c.asOf));
    return c.asOf.slice(0, 10);
  };
  const counts = new Map();
  for (const c of value) { const k = key(c); if (k !== null) counts.set(k, (counts.get(k) || 0) + 1); }
  return value.map(c => {
    const k = key(c), asOf = record(c) ? c.asOf ?? null : null;
    let invalid = k === null ? 'invalid_cohort_identity' : counts.get(k) > 1 ? 'duplicate_cohort_day' : null;
    let picks = record(c) ? c.picks : null;
    if (live) {
      if (!Array.isArray(picks) || picks.some(p => !record(p) || !canonicalSymbol(p.sym) || typeof p.gate !== 'string')) invalid ||= 'invalid_selections';
      else picks = picks.filter(x => x.gate === 'live-pick');
    }
    return simCohort(asOf, picks, pk => live ? 100 / picks.length : pk.w, paths, holdDays, options,
      live && record(c) ? c.liveStatus : null, invalid);
  });
}

/** Versioned evidence assessment. No clock or missing evidence is never a completed grade. */
export function simulate(cohorts, shadowCohorts, paths, holdDays = SIM.holdDays, options = {}) {
  if ((cohorts == null || (Array.isArray(cohorts) && !cohorts.length)) &&
      (shadowCohorts == null || (Array.isArray(shadowCohorts) && !shadowCohorts.length)) && (!paths || !Object.keys(paths).length)) return null;
  const avg = a => (a.length ? r2(a.reduce((t, x) => t + x / a.length, 0)) : null);
  const arm = list => {
    const all = list.filter(Boolean); const done = all.filter(c => c.state === 'complete');
    const states = Object.fromEntries(['pending', 'incomplete', 'excluded', 'complete'].map(s => [s, all.filter(c => c.state === s).length]));
    return { cohorts: done.length, inProgress: states.pending, states, names: done.reduce((t, c) => t + c.names, 0), stops: done.reduce((t, c) => t + c.stops, 0),
      avgRetNetPct: avg(done.map(c => c.retNetPct)), avgAlphaNetPct: avg(done.map(c => c.alphaNetPct).filter(x => x != null)),
      worstDrawdownPct: done.length ? Math.min(...done.map(c => c.maxDrawdownPct)) : null, avgExposurePct: avg(done.map(c => c.avgExposurePct)),
      descriptive: done.length < EVAL.minCohorts, perCohort: all };
  };
  const paper = cohortList(cohorts, paths, holdDays, options, false);
  const live = cohortList(shadowCohorts, paths, holdDays, options, true);
  return { version: SIM.version, validationVersion: SIM_VALIDATION, asOf: options.asOf || null,
    calendar: CALENDAR_COVERAGE, spec: 'producer/APEX-PAPER-EVAL.md', holdDays, arms: { paper: arm(paper), live: arm(live) },
    note: `Simulated from stored daily prices (${SIM_VALIDATION}): hold ${holdDays} trading days or until the frozen stop (paper picks; live picks carry no stored stop), ${SIM.costPctRoundTrip} points round trip per position, margin interest not modelled. Only complete portfolio-and-benchmark observations enter averages; pending, incomplete and excluded cohorts are counted separately. Descriptive only until ${EVAL.minCohorts} completed cohorts per arm.` };
}

/** Why the publisher would refuse this run's list, or null when it would accept it. */
export function listProblem(doc) {
  if (doc.batch.picks.length && doc.batch.sizedBy !== '60-day realized volatility') return '60-day volatility was missing for a pick';
  try { ApexLive.freeze(doc); return null; } catch (e) { return e.message.replace(/\.$/, ''); }
}
/** A week is used up only by a list the publisher accepts. A refused list is logged, and the next list day tries again. */
export function build(options) {
  const doc = assemble(options);
  const made = doc.batch.indicative === false && doc.cohorts.some(c => c.asOf === doc.asOf) && !(options.prior?.cohorts || []).some(c => c.asOf === doc.asOf);
  const refused = made && listProblem(doc);
  return refused ? assemble({ ...options, refused }) : doc;
}

function assemble({ batches, bench, today, asOf, nextRun, themeMap, checks, v28, prior, backtest, quoteBasis, extraNotes = [], sources = [], cohort = false, vols = null, fills = null, newMarks = null, shadowFills = null, shadowMarks = null, newPaths = null, refused = null }) {
  const m = mergeBatches(batches);
  const problem = m.complete
    ? coverageProblem(m.batches, m.rows.length, prior?.cohorts, asOf) : null;
  if (problem) m.complete = false;
  const scored = m.rows.map(p => scoreRow(p, bench, { today, themeMap, checks }));
  const setupMatches = { A: 0, B: 0, C: 0, none: 0 }; const rej = {};
  for (const s of scored) {
    setupMatches[s.setup || 'none']++;
    for (const k of s.failKeys || []) rej[k] = (rej[k] || 0) + 1;
  }
  const withSetup = scored.filter(s => s.setup && s.composite != null);
  const byScore = (a, b) => b.composite - a.composite || (a.sym < b.sym ? -1 : 1);
  const qualified = withSetup.filter(s => s.fails.length === 0).sort(byScore);
  const near = withSetup.filter(s => s.fails.length === 1).sort(byScore);
  const emerging = withSetup.filter(s => s.fails.length === 2 && s.composite >= 6).sort(byScore);
  const batch = buildBatch(qualified, vols);
  const pickSet = new Set(batch.picks.map(p => p.sym)); const blk = Object.fromEntries(batch.blocked.map(b => [b.sym, b.reason]));
  const strip = ({ failKeys, noData, trend, ...r }) => r;
  qualified.forEach((q, i) => {
    q.rank = i + 1;
    if (pickSet.has(q.sym)) { q.status = 'buy'; q.statusReason = 'paper buy candidate for the next weekly batch (paper only; not an order)'; }
    else if (blk[q.sym]) { q.status = 'blocked'; q.statusReason = `valid candidate, blocked by a batch limit: ${blk[q.sym]}`; }
    else { q.status = 'watch'; q.statusReason = `valid candidate; ranks below the ${C.PICKS_MAX}-slot paper batch`; }
    q.unlock = q.status === 'buy' ? 'joins the weekly paper batch if it still ranks' : q.status === 'blocked' ? 'a slot inside the limit in a later weekly batch' : `a top-${C.PICKS_MAX} score on a list day`;
  });
  near.forEach((q, i) => { q.rank = i + 1; q.status = 'watch'; q.statusReason = `one test short: ${q.fails[0]}`; });
  emerging.forEach((q, i) => { q.rank = i + 1; q.status = 'watch'; q.statusReason = `two tests short: ${q.fails.join('; ')}`; });
  const count = (list) => list.reduce((o, s) => { const k = s.sector || 'Unclassified'; o[k] = (o[k] || 0) + 1; return o; }, {});
  const status = m.complete && bench && bench.last ? 'ok' : 'partial';
  // Cohort log. A cohort is frozen only by a complete run on a list day, once per Apex week; old cohorts are
  // never edited except to record a pending pick's paper fill.
  const lockable = !!cohort && !!today && ApexLive.listDay(today);
  // A paper entry is kept for good, so it needs a price and a market day after the list's own date.
  // Anything else leaves the pick pending and is named in the notes.
  const badFills = [];
  const fill = (c, p, f) => {
    if (!f || p.status !== 'pending') return p;
    const next = { ...p, entryPx: f.entryPx ?? p.entryPx, entryDate: f.entryDate ?? p.entryDate, status: f.status || p.status };
    if (next.status !== 'entered') return next;
    if (positive(next.entryPx) && isDate(next.entryDate) && next.entryDate > dayOf(c) && strictSession(next.entryDate) !== null) return next;
    badFills.push(`${p.sym} ${next.entryDate || 'no date'}`);
    return p;
  };
  const cohorts = ((prior && prior.cohorts) || []).map(c => ({ ...c, picks: (c.picks || []).map(p => fill(c, p, fills && fills[c.asOf] && fills[c.asOf][p.sym])) }));
  const pShadow = (prior && prior.shadow) || {};
  const shadowCohorts = (Array.isArray(pShadow.cohorts) ? pShadow.cohorts : []).map(c => ({ ...c, picks: (c.picks || []).map(p => fill(c, p, shadowFills && shadowFills[c.asOf] && shadowFills[c.asOf][p.sym])) }));
  if (lockable && !refused && status === 'ok' && !inWeek(shadowCohorts, today)) {
    const sp = shadowPicks(near, v28, today);
    const c = { asOf, rulesVersion: RULES_VERSION, liveRulesVersion: sp.liveFresh ? (v28.rulesVersion || null) : null, liveIncluded: sp.liveFresh, liveStatus: sp.liveFresh ? 'included' : 'pending', spyAt: bench.last, picks: sp.picks };
    shadowCohorts.push(sp.liveFresh ? c : settleLive(c, v28, asOf));
  }
  for (let i = 0; i < shadowCohorts.length; i++) shadowCohorts[i] = settleLive(shadowCohorts[i], v28, asOf);
  const shadowMarksAll = mergeMarks(pShadow.marks, shadowMarks);
  let frozen = false;
  if (lockable && !refused && status === 'ok' && !inWeek(cohorts, today)) {
    const bySym = Object.fromEntries(qualified.map(q => [q.sym, q]));
    cohorts.push({
      asOf, rulesVersion: RULES_VERSION, spyAt: bench.last, universeCount: scored.length, qualifiedCount: qualified.length, techBatchPct: batch.techBatchPct, sizedBy: batch.sizedBy,
      picks: batch.picks.map(p => ({ sym: p.sym, w: p.weightPct, setup: bySym[p.sym].setup, theme: bySym[p.sym].theme, entryRule: bySym[p.sym].entryType === 'limit' ? 'next session open' : `trigger $${bySym[p.sym].entry}`, stop: bySym[p.sym].stop ?? null, tp1: bySym[p.sym].tp1 ?? null, entryPx: null, entryDate: null, status: 'pending' })),
    });
    frozen = true;
  } else if (cohort && today && cohorts.some(c => dayOf(c) === today)) frozen = true;
  // A list day that leaves the week without a list is recorded, never skipped silently.
  let skipped = Array.isArray(prior && prior.skipped) ? prior.skipped.slice() : [];
  if (lockable && !inWeek(cohorts, today) && !skipped.some(x => x.date === today)) skipped = [...skipped, { date: today, asOf, reason: refused ? 'list refused: ' + refused : status === 'ok' ? 'no complete run' : problem || 'coverage partial: ' + (m.batches.filter(b => b.total == null || b.rows !== b.total).map(b => b.label).join(', ') || 'SPY benchmark missing') }].slice(-52);
  const marks = mergeMarks(prior && prior.marks, newMarks);
  // Fresh prices can extend only existing frozen evidence. Unknown keys must not
  // consume the retention window and evict historical paths, even if their rows are valid.
  if (newPaths != null) {
    if (!record(newPaths)) pathError('INVALID_PATHS');
    const allowed = new Map();
    for (const c of [...cohorts, ...shadowCohorts]) {
      if (!c || typeof c.asOf !== 'string') continue;
      const symbols = allowed.get(c.asOf) || new Set(['SPY']);
      for (const pk of Array.isArray(c.picks) ? c.picks : []) if (canonicalSymbol(pk?.sym)) symbols.add(pk.sym);
      allowed.set(c.asOf, symbols);
    }
    for (const [key, symbols] of Object.entries(newPaths)) {
      if (!allowed.has(key)) pathError('UNKNOWN_PATH_COHORT');
      if (!record(symbols)) pathError('INVALID_COHORT_PATHS');
      for (const sym of Object.keys(symbols)) if (!allowed.get(key).has(sym)) pathError('UNKNOWN_PATH_SYMBOL');
    }
  }
  const paths = mergePaths(prior && prior.paths, newPaths, { asOf });
  const bad = m.batches.filter(b => b.total == null || b.rows !== b.total);
  const doc = {
    schema: 1, paper: true, rulesVersion: RULES_VERSION, asOf, status,
    statusNote: status === 'ok' ? null : problem || (bad.length ? `${bad.length} of ${m.batches.length} scanner batches came back short or unreadable: ${bad.map(b => `${b.label} ${b.rows}/${b.total ?? '?'}`).join(', ')}` : 'SPY benchmark missing'),
    lastSuccessAsOf: status === 'ok' ? asOf : (prior && prior.lastSuccessAsOf) || null, nextRun: nextRun || null, quoteBasis: quoteBasis || null,
    universe: {
      eligible: m.eligibleReported - m.duplicatesRemoved, scanned: scored.length, unique: scored.length, duplicatesRemoved: m.duplicatesRemoved,
      complete: m.complete, batches: m.batches, bySector: count(scored), filters: FILTERS,
      coverageNote: m.complete
        ? `All ${m.batches.length} scanner batches returned every row they reported (rows = total in each), so the whole eligible universe was scored. Stocks with no sector label in the feed are not reachable by the sector-sliced pull and are not counted.`
        : problem || 'Coverage is partial: at least one scanner batch returned fewer rows than it reported. Counts below cover only the rows received.',
    },
    funnel: { setupMatches, qualified: qualified.length, near: near.length, emerging: emerging.length, rejected: scored.length - qualified.length },
    rejections: Object.entries(rej).map(([key, count]) => ({ key, label: REJ_LABEL[key] || key, count })).sort((a, b) => b.count - a.count),
    ranked: { qualified: qualified.map(strip), near: near.slice(0, C.LIST_MAX).map(strip), emerging: emerging.slice(0, C.LIST_MAX).map(strip) },
    batch: {
      asOf, indicative: !frozen, ...batch,
      note: frozen ? 'This week\'s paper batch, frozen as a cohort. Paper only: plain-limit picks enter at the next session\'s open.' : 'Indicative only: what the weekly paper batch would hold if it were picked from today\'s list. The real paper cohort is frozen once a week, on Wednesday or the next good scan by Friday, and sized with 60-day realized volatility; today\'s weights use ATR as a stand-in.',
    },
    sectors: { universe: count(scored), qualified: count(qualified), near: count(near) },
    concentration: {
      techBatchPct: batch.techBatchPct, v28TechOutsideCorePct: v28 && v28.themeCap && v28.themeCap.current != null ? v28.themeCap.current : null,
      note: 'Tech share of this paper batch vs the 40% batch rule. The legacy v2.8 figure is tech as a share of the stock held outside the owner-managed core.',
    },
    v28: v28 ? { asOf: v28.asOf || null, rulesVersion: v28.rulesVersion || null, universe: v28.universeCount ?? null, passed: v28.gatedCount ?? null, actionable: Object.keys(v28.targets || {}), targets: v28.targets || {} } : null,
    cohorts, marks, metrics: metricsOf(marks), skipped,
    shadow: {
      cohorts: shadowCohorts, marks: shadowMarksAll, metrics: shadowMetrics(shadowCohorts, shadowMarksAll),
      live: shadowCohorts.length ? (({ liveStatus, liveNote, asOf: a }) => ({ asOf: a, status: liveStatus || (shadowCohorts[shadowCohorts.length - 1].liveIncluded ? 'included' : 'pending'), note: liveNote || null }))(shadowCohorts[shadowCohorts.length - 1]) : null,
      note: 'Rejected-names ledger, PAPER ONLY. Once a week it freezes the legacy v2.8 picks as a control arm and the names a single rule turned away (legacy v2.8: 40% tech cap, reward/risk under 1.5; paper v2.9: the top ' + SHADOW.PER_GATE + ' by score per failed test) and grades them against SPY from the next session\'s open. avgAlphaNet takes 0.20 points off for slippage; margin interest is not modelled. Descriptive only until 12 weekly cohorts; no rule changes on this evidence alone.',
    },
    cohortNote: cohorts.length ? `${cohorts.length} weekly cohort(s) logged; descriptive only until 12 exist. Review, not verdict.` : 'No paper cohort yet. The first one is frozen on the next weekly run; results stay descriptive until 12 weekly cohorts exist.',
    backtest: backtest || (prior && prior.backtest) || null,
    paths,
    evaluation: evaluate(cohorts, marks, shadowCohorts, shadowMarksAll, paths, { asOf }),
    notes: [
      'Returns and fills here are simulated. Only the week\'s original selection can supply the separate v2.9 live research file. Entries require fresh private checks and manual review.',
      'Thresholds are the approved v2.9-paper-1 starting points under test; none was loosened to produce picks.',
      'Scores come from Robinhood scanner columns for every stock in the universe: price, 20/50/70/100/200-day averages, 3- and 6-month closes and ranges, RSI-14, ATR-14, latest-quarter revenue growth (year over year), trailing P/E, next earnings date.',
      'Revenue growth is the latest reported quarter vs the same quarter a year earlier. A stock with no figure fails closed.',
      'A reversal (setup C) also needs growth improving quarter over quarter; that is checked from company financials only for names that pass every other test, and fails closed when unchecked.',
      'The earnings window counts market days on the NYSE calendar. Outside its verified years (2026 and 2027) it counts weekdays.',
      'Near and Emerging lists show the top 25 by score; the funnel carries the full counts.',
      ...extraNotes,
      ...(badFills.length ? [`${badFills.length} paper entr${badFills.length === 1 ? 'y was' : 'ies were'} not recorded: an entry needs a price and a market day after its list date (${badFills.slice(0, 5).join(', ')}${badFills.length > 5 ? ', …' : ''}). The pick stays pending.`] : []),
    ],
    sources,
  };
  return doc;
}

/** A run that could not produce research: keep the last good content, but say plainly that this run failed. */
export function markFailed(prior, asOf, reason, nextRun) {
  const base = prior && typeof prior === 'object' ? prior : { schema: 1, paper: true, rulesVersion: RULES_VERSION, ranked: { qualified: [], near: [], emerging: [] }, cohorts: [], marks: [], metrics: {}, notes: [], sources: [] };
  const lastSuccessAsOf = base.status === 'ok' ? base.asOf : (base.lastSuccessAsOf || null);
  const day = String(asOf || '').slice(0, 10);
  let skipped = Array.isArray(base.skipped) ? base.skipped.slice() : [];
  if (isDate(day) && ApexLive.listDay(day) && !inWeek(base.cohorts, day) && !skipped.some(x => x.date === day)) skipped = [...skipped, { date: day, asOf, reason: 'run failed: ' + String(reason || 'run failed').slice(0, 200) }].slice(-52);
  return { ...base, status: 'failed', asOf, statusNote: String(reason || 'run failed').slice(0, 300), lastSuccessAsOf, nextRun: nextRun || base.nextRun || null, skipped };
}

// ---- CLI: node producer/apex-paper.mjs --in <dir> --spy last,c63,c126 --asof ISO --next ISO [--checks file] [--out file]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fs = await import('node:fs'); const path = await import('node:path');
  const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = arg('in'); const out = arg('out') || path.join(root, 'data/apex-paper-v29.json');
  const readPrior = () => {
    let stat;
    try { stat = fs.lstatSync(out); }
    catch (e) { if (e.code === 'ENOENT') return null; pathError('UNREADABLE_PRIOR'); }
    if (!stat.isFile() || stat.isSymbolicLink()) pathError('UNREADABLE_PRIOR');
    let raw;
    try { raw = fs.readFileSync(out, 'utf8'); } catch { pathError('UNREADABLE_PRIOR'); }
    let doc;
    try { doc = JSON.parse(raw); } catch { pathError('MALFORMED_PRIOR'); }
    if (!record(doc)) pathError('INVALID_PRIOR');
    if (doc.paths != null) mergePaths(doc.paths, null, { asOf: arg('asof') });
    return doc;
  };
  const priorOrExit = () => {
    try { return readPrior(); } catch (e) {
      if (!(e instanceof PathValidationError)) throw e;
      console.error(`APEX_PAPER_INVALID_PATHS: ${e.code}; previous output left in place`);
      process.exit(4);
    }
  };
  if (process.argv.includes('--print-batches')) {
    // Prints one JSON line per batch: {label, filters, columns} exactly as preview_scan takes them, then the SPY benchmark call.
    const spec = JSON.parse(fs.readFileSync(path.join(root, 'producer/apex-paper-scan.json'), 'utf8')); const u = spec.universe;
    for (const b of spec.batches) {
      const [lo, hi] = b.cap || [u.minMarketCap, null];
      const cap = hi ? { filter_type: 'FILTER_TYPE_MARKET_CAP', predicate: 'PREDICATE_BETWEEN', values: [String(lo), String(hi)] } : { filter_type: 'FILTER_TYPE_MARKET_CAP', predicate: 'PREDICATE_GREATER_THAN_OR_EQUAL', values: [String(lo)] };
      console.log(JSON.stringify({ label: b.label, filters: [
        { filter_type: 'FILTER_TYPE_INSTRUMENT_TYPE', predicate: 'PREDICATE_EQUAL', values: [u.instrumentType] }, cap,
        { filter_type: 'FILTER_TYPE_AVERAGE_VOLUME', predicate: 'PREDICATE_GREATER_THAN_OR_EQUAL', values: [String(u.minAvgVolume30d)], interval: '1d', length: 30 },
        { filter_type: 'FILTER_TYPE_LAST', predicate: 'PREDICATE_GREATER_THAN_OR_EQUAL', values: [String(u.minLast)] },
        { expression: 'fundamental.morningstarSectorLabel', predicate: 'PREDICATE_ANY_OF', values: b.sectors }], columns: spec.columns }));
    }
    console.log(JSON.stringify({ label: 'bench', filters: [{ expression: 'symbol', predicate: 'PREDICATE_ANY_OF', values: spec.bench }], columns: spec.columns }));
    process.exit(0);
  }
  if (process.argv.includes('--week')) {
    // {week, listDay, listAsOf, makeList}. makeList true: this run sizes and freezes the week's list (--cohort --vols).
    const s = weekStatus(priorOrExit(), arg('asof')); if (!s) { console.error('--week needs --asof'); process.exit(2); }
    console.log(JSON.stringify(s)); process.exit(0);
  }
  if (arg('fail')) {
    if (!arg('asof')) { console.error('--fail needs --asof'); process.exit(2); }
    const doc = markFailed(priorOrExit(), arg('asof'), arg('fail'), arg('next'));
    fs.writeFileSync(out, JSON.stringify(doc, null, 1) + '\n'); console.log(JSON.stringify({ status: 'failed', lastSuccessAsOf: doc.lastSuccessAsOf })); process.exit(0);
  }
  if (!dir || !arg('spy') || !arg('asof')) { console.error('usage: --in <dir of saved preview_scan results> --spy last,c63,c126 --asof <ISO> [--next ISO] [--checks file] [--backtest file] [--note text] [--out file]'); process.exit(2); }
  const files = fs.readdirSync(dir).filter(f => /\.(json|txt)$/.test(f)).sort();
  const batches = files.map(f => ({ label: f.replace(/\.(json|txt)$/, ''), payload: fs.readFileSync(path.join(dir, f), 'utf8') }));
  const [last, c63, c126] = arg('spy').split(',').map(Number);
  const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const v28 = rd(path.join(root, 'data/apex-targets.json')); const prior = priorOrExit();
  const asOf = arg('asof');
  // Every date in the file is Eastern. A UTC stamp near midnight would land in the wrong Apex week.
  if (!Number.isFinite(Date.parse(asOf)) || asOf.slice(0, 10) !== etDate(new Date(asOf))) { console.error('--asof must be an Eastern time with its offset, for example 2026-12-24T07:52:00-05:00'); process.exit(2); }
  let doc;
  try {
  let newPaths = null;
  if (arg('paths')) {
    try { newPaths = JSON.parse(fs.readFileSync(arg('paths'), 'utf8')); }
    catch { pathError('UNREADABLE_PATHS'); }
    if (!record(newPaths)) pathError('INVALID_PATHS');
  }
  doc = build({
    batches, bench: { last, c63, c126 }, today: asOf.slice(0, 10), asOf, nextRun: arg('next'), themeMap: v28 && v28.themeMap,
    checks: arg('checks') ? rd(arg('checks')) : null, v28, prior, backtest: arg('backtest') ? rd(arg('backtest')) : null,
    cohort: process.argv.includes('--cohort'), vols: arg('vols') ? rd(arg('vols')) : null, fills: arg('fills') ? rd(arg('fills')) : null, newMarks: arg('marks') ? rd(arg('marks')) : null,
    shadowFills: arg('shadow-fills') ? rd(arg('shadow-fills')) : null, shadowMarks: arg('shadow-marks') ? rd(arg('shadow-marks')) : null,
    newPaths,
    quoteBasis: arg('quote') || 'Robinhood scanner last trade at the time of the run',
    extraNotes: arg('note') ? [arg('note')] : [],
    sources: [`Robinhood market scanner (preview_scan), ${files.length} batches, ${asOf}`, 'SPY benchmark from the same scanner', 'data/apex-targets.json (legacy v2.8 comparison, read-only)'],
  });
  } catch (e) {
    if (!(e instanceof PathValidationError)) throw e;
    console.error(`APEX_PAPER_INVALID_PATHS: ${e.code}; previous output left in place`);
    process.exit(4);
  }
  if (doc.universe.scanned === 0) { console.error('APEX_PAPER_UNREADABLE: no scanner rows parsed; the previous file is left in place'); process.exit(3); }
  fs.writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
  const miss = doc.skipped.find(x => x.asOf === asOf);
  const list = doc.cohorts.some(c => c.asOf === asOf) ? 'made' : process.argv.includes('--cohort') && miss ? 'not made: ' + miss.reason : null;
  console.log(JSON.stringify({ status: doc.status, list, eligible: doc.universe.eligible, scanned: doc.universe.scanned, dup: doc.universe.duplicatesRemoved, setups: doc.funnel.setupMatches, qualified: doc.ranked.qualified.map(q => `${q.sym}:${q.setup}:${q.composite}`), near: doc.funnel.near, emerging: doc.funnel.emerging, batch: doc.batch.picks, blocked: doc.batch.blocked.length, shadowCohorts: doc.shadow.cohorts.length, shadowPending: doc.shadow.cohorts.flatMap(c => c.picks).filter(p => p.status === 'pending').length, statusNote: doc.statusNote }));
}
