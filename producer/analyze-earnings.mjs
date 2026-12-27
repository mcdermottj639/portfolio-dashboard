// Earnings dates for the Analyze page (owner, December 25 2026).
//
// The page's dates came from a service removed on December 2 2026. Its Risk row could then only
// say "Not checked: next earnings date". The first refresh of a trading day now saves Robinhood's
// earnings calendar for the names the page can open: 31 days from today, then 14 more (the tool
// returns 31 days a call). Together that covers the page's 2 to 6 week swing window.
//
// The calendar does not echo what was asked. Only the saved request proves that a name with no
// row has no report in the window, so a name counts as checked only when that request lists it.
// Dates live in the encrypted snapshot (data.earnings, data.earningsWindow) and nowhere public.
// An absent or unusable file keeps the last good calendar. It never stops a build.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeUniverse, heldFromSnapshot, targetSymbols, apexSymbols } from './analyze-universe.mjs';

export const EARNINGS_WINDOWS = [
  { file: 'analyze-earnings-1.json', offset: 0, days: 31 },
  { file: 'analyze-earnings-2.json', offset: 31, days: 14 },
];
// 233 names in one call was checked against the live tool on December 25 2026.
export const EARNINGS_MAX = 300;
const DATE = /^\d{4}-\d\d-\d\d$/;
const TICKER = /^[A-Z][A-Z0-9]{0,9}(?:[.-][A-Z0-9]{1,4})?$/;
const clean = s => (typeof s === 'string' ? s.trim().toUpperCase() : '');
export const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The names the Analyze page can open, as the last snapshot knew them (index.html azUniverse):
 *  holdings, targets, picks, option underlyings, the bench, then every quoted or charted name.
 *  Tickers only. Capped in that order, then sorted so the printed list is stable. */
export function earningsSymbols(prior, { target = targetSymbols(), apex = apexSymbols() } = {}) {
  const picks = [...(prior?.picks?.picks || []), ...(prior?.picks?.candidates || [])].map(p => p?.ticker);
  const options = [...(prior?.options?.positions || []), ...(prior?.options?.ideas?.ideas || [])].map(p => p?.underlying);
  const keys = x => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x) : []);
  const seen = new Set();
  for (const s of [...heldFromSnapshot(prior), ...target, ...apex, ...picks, ...options, ...analyzeUniverse(),
    ...keys(prior?.quotes), ...keys(prior?.hist?.day)]) {
    const t = clean(s);
    if (TICKER.test(t)) seen.add(t);
    if (seen.size >= EARNINGS_MAX) break;
  }
  return [...seen].sort();
}

/** The one line preflight prints. Null when there is nothing to ask. */
export function earningsDirective(symbols, today) {
  if (!Array.isArray(symbols) || !symbols.length || !DATE.test(today ?? '')) return null;
  const call = w => `get_earnings_calendar { symbols: S, start_date: "${addDays(today, w.offset)}", days: ${w.days} } → producer/raw/${w.file}`;
  return 'PREFLIGHT ALSO: Analyze earnings dates (Robinhood calendar, read-only, first run of the day). ' +
    `Two calls with the same tickers S, each with _save_result_to_file: true. (1) ${call(EARNINGS_WINDOWS[0])}. ` +
    `(2) ${call(EARNINGS_WINDOWS[1])}. Send them with the other slow reads. Place both with node producer/raw-intake.mjs, ` +
    `writing the exact request after the saved path, for example {"symbols":S,"start_date":"${today}","days":31}. ` +
    'Optional input: name a failed call in the private report. It never stops or delays the build. ' +
    `S = ${JSON.stringify(symbols)}`;
}

// The body of a saved reply, through whatever wrapper the tool layer used. Null when any level is
// an error, is marked incomplete, or says the window continues on another call.
function results(payload) {
  let x = payload;
  for (let n = 0; n < 8 && x && typeof x === 'object'; n++) {
    if (Array.isArray(x) && x[0]?.type === 'text') x = { content: x };
    if (x.isError || x.error || x.success === false || x.stale || x.truncated || x.partial || x.next_start_date != null) return null;
    if (Array.isArray(x.results)) return x.results;
    x = x.structuredContent ?? (Array.isArray(x.content) ? JSON.parse(x.content[0].text) : x.data);
  }
  return null;
}

// One saved window: { request, payload }. Null unless the request is exactly this run's window and
// every row belongs to it. A row dated outside the window means the two replies were swapped.
function readWindow(rawDir, w, today) {
  try {
    const saved = JSON.parse(readFileSync(join(rawDir, w.file), 'utf8')), req = saved?.request;
    const from = addDays(today, w.offset), through = addDays(from, w.days - 1);
    if (!req || typeof req !== 'object' || Object.keys(req).some(k => !['symbols', 'start_date', 'days'].includes(k)) ||
      req.days !== w.days || req.start_date !== from || !Array.isArray(req.symbols) || !req.symbols.length ||
      !req.symbols.every(s => TICKER.test(s)) || new Set(req.symbols).size !== req.symbols.length) return null;
    const rows = results(saved.payload);
    if (!rows) return null;
    const asked = new Set(req.symbols), due = [];
    for (const r of rows) {
      const date = r?.report?.date;
      if (!r || typeof r.symbol !== 'string' || !DATE.test(date ?? '') || date < from || date > through) return null;
      if (!asked.has(r.symbol) || r.eps?.actual != null) continue; // another spelling, or already reported
      const est = r.eps?.estimate == null || r.eps.estimate === '' ? null : Number(r.eps.estimate);
      due.push({ symbol: r.symbol, date, when: ['am', 'pm'].includes(r.report.timing) ? r.report.timing : null,
        eps_est: Number.isFinite(est) ? est : null, verified: r.report.verified === true });
    }
    return { symbols: [...req.symbols].sort(), from, through, due };
  } catch { return null; }
}

/** This run's calendar, or null when the first window is absent or unusable.
 *  The second window extends the cover only when it asked for the same names. */
export function readEarnings(rawDir, today, asOf) {
  if (!DATE.test(today ?? '')) return null;
  const first = readWindow(rawDir, EARNINGS_WINDOWS[0], today);
  if (!first) return null;
  const more = readWindow(rawDir, EARNINGS_WINDOWS[1], today);
  const both = !!more && more.symbols.length === first.symbols.length && more.symbols.every((s, i) => s === first.symbols[i]);
  const earnings = {};
  for (const r of [...first.due, ...(both ? more.due : [])]) {
    if (!earnings[r.symbol] || r.date < earnings[r.symbol].date)
      earnings[r.symbol] = { date: r.date, when: r.when, eps_est: r.eps_est, verified: r.verified };
  }
  return { earnings, earningsWindow: { asOf, from: first.from, through: both ? more.through : first.through, symbols: first.symbols } };
}

/** What a build publishes: this run's calendar, else the last good one, else nothing. */
export function earningsFor(rawDir, today, asOf, prior) {
  const fresh = readEarnings(rawDir, today, asOf);
  if (fresh) return { ...fresh, state: 'fresh' };
  const w = prior?.earningsWindow;
  if (w && Array.isArray(w.symbols) && DATE.test(w.through ?? '') && prior.earnings && typeof prior.earnings === 'object')
    return { earnings: prior.earnings, earningsWindow: w, state: 'kept' };
  return null;
}
