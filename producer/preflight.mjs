// producer/preflight.mjs — the agent's FIRST step, before ANY MCP call. It decides how much work
// this run needs and prints ONE directive so the scheduled agent branches deterministically (no
// LLM judgment). The decision derives from the committed, encrypted data.json (the only state that
// survives a fresh-clone run) — not from raw/ markers, which are gitignored and empty each run.
//
// Output: first stdout line is `PREFLIGHT <MODE>`; exit code mirrors it:
//   FETCH_ALL  (exit 0)  — first run of the trading day or missing prior timestamp: full fetch,
//                          including day/month historicals + picks + fundamentals.
//   FETCH_LIGHT(exit 11) — intraday/close: every-run items and any printed catch-up work.
//                          History and picks otherwise carry forward in build-data.mjs.
//   SKIP       (exit 10) — nothing useful to do (weekend, market holiday, or today's closing
//                          snapshot already taken): the agent stops immediately, ~zero cost.
//   STOP       (exit 1)  — an unverified start cannot fetch, build or publish.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { savePlan } from './refresh-plan.mjs';
import { beginRefresh } from './refresh-start.mjs';
import { liveQuoteSymbols } from './apex-quotes.cjs';
import { needsResearchRefresh } from './refresh-check.mjs';
import { decryptEnvelope, snapshotForm } from './emit.mjs';
import { heldHistoryDirective, spyHistoryDirective } from './hist-plan.mjs';
import { earningsSymbols, earningsDirective } from './analyze-earnings.mjs';
import { isMarketOpen, isWeekday, isHoliday, closeMinutes, etDate, etMinutes } from './market.mjs';
import { PICKS_DIRECTIVE, picksCatchup, apexRecoveryDirective, apexEvidenceDirective } from './preflight-directives.mjs';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data.json');
function stop(reason) {
  console.log('PREFLIGHT STOP');
  console.log(`[preflight] ${reason}. End this run before broker reads. No reset, retry or alternate publication.`);
  process.exit(1);
}
let extraDirective = '';
let catchup = { directive: null, note: null };
async function decide(mode, code, msg) {
  if (mode !== 'SKIP') {
    const failure = beginRefresh(dirname(DATA), mode, priorBytes);
    if (failure) stop(failure);
  }
  const lines = [];
  const also = (id, line) => { lines.push({ id, line }); console.log(line); };
  let names;
  const regularSession = mode !== 'SKIP' && isMarketOpen(now);
  console.log(`PREFLIGHT ${mode}`); console.log(`[preflight] ${msg}`);
  if (mode !== 'SKIP') {
    also('core', 'PREFLIGHT ALSO: Robinhood and SEC only. Complete both accounts and every required order page. ' +
      'Attempt option order history and live single-leg quotes. Report partial coverage or the exact failed call privately. ' +
      'Never retype a saved reply: set _save_result_to_file: true on reads that fill a raw file, send independent reads in ONE turn, then place them all with node producer/raw-intake.mjs. Write only a short reply that stays inline (PRODUCER.md step 1). ' +
      'Finish slow inputs before the short-lived broker reads. A failed portfolio or positions call for either account stops the build.');
    also('trade-history', 'PREFLIGHT ALSO: get_pnl_trade_history span 3month for BOTH taxable accounts (PRODUCER.md step 2). ' +
      'Keep page one verbatim in main-trades.json and agentic-trades.json respectively. Follow every next_cursor. ' +
      'Save each continuation with request and payload in the matching -page-002.json, then 003, etc. ' +
      'Code joins the pages. Preserve cursors and flag incomplete fetches.');
    names = liveQuoteSymbols(now.getTime());
    const action = names === null ? 'No verified current weekly file. Withhold entries and report the gap.'
      : names.length ? 'Add ' + names.join(', ') + ' to this run’s quote list, even if unheld or awaiting checks. ' + apexEvidenceDirective(names, regularSession)
      : 'Verified empty weekly selection. No new entries.';
    also('apex', 'PREFLIGHT ALSO: Apex v2.9 only (data/apex-live-v29.json). ' + action +
      ' Preserve held protection independently. No orders, simulation substitutes or legacy entries. An entry gap alone must not stop normal publication.');
  }
  if (mode === 'FETCH_ALL') also('daily-picks', PICKS_DIRECTIVE);
  // Earnings dates for the Analyze page, once a day. Optional: nothing here may stop the run.
  if (mode === 'FETCH_ALL') {
    let line = null;
    try { line = earningsDirective(earningsSymbols(prior), etDate(now)); } catch { /* the bench alone could not be read */ }
    if (line) also('analyze-earnings', line);
  }
  if (mode === 'FETCH_LIGHT' && extraDirective) {
    for (const line of extraDirective.split('\n')) also(line.includes('hist-day-spy-') ? 'spy-history' : 'held-history', line);
  }
  if (mode === 'FETCH_LIGHT') { if (catchup.note) console.log(`[preflight] ${catchup.note}`); if (catchup.directive) also('daily-picks', catchup.directive); }
  // Independent, optional follow-up. Never inspect the account snapshot for weekly research.
  const recovery = apexRecoveryDirective(mode, now, () =>
    JSON.parse(readFileSync(join(dirname(DATA), 'data', 'apex-targets.json'), 'utf8')));
  if (recovery) also('apex-recovery', recovery);
  if (mode !== 'SKIP') {
    try { savePlan(join(dirname(DATA), 'producer', 'raw'), mode, lines, names, regularSession); }
    catch { console.warn('[preflight] Private plan unavailable. Use the printed directives.'); }
  }
  if (mode !== 'SKIP' && names?.length && isMarketOpen(now)) {
    // Bound this check to the slow phase. A deployment gap only blocks entries.
    const state = await import('./refresh-research.mjs').then(m=>m.captureSelection(dirname(DATA))).catch(()=>'unavailable');
    console.log('[preflight] Apex v2.9 deployment: '+state+(state==='matched'?'':' — withhold entries.'));
  }
  process.exit(code);
}

const now = new Date();
let prior, priorBytes;
// Weekend / full-closure market holiday → no trading, nothing to refresh.
if (!isWeekday(now)) await decide('SKIP', 10, 'weekend — no trading session, nothing to refresh.');
if (isHoliday(now)) await decide('SKIP', 10, `market holiday (${etDate(now)}) — no trading session, nothing to refresh.`);

// Authenticate the prior before spending broker calls. Publishing already
// requires the encrypted history. Never echo a parse error or any raw content.
try {
  priorBytes = readFileSync(DATA);
  const env = JSON.parse(priorBytes.toString('utf8'));
  if (!process.env.PF_PASSPHRASE || !snapshotForm(env))
    stop('encrypted history or key unavailable');
  prior = await decryptEnvelope(env, process.env.PF_PASSPHRASE);
} catch { stop('cannot authenticate prior snapshot'); }
if (prior?.generatedAt && (!Number.isFinite(Date.parse(prior.generatedAt)) || Date.parse(prior.generatedAt) > now.getTime()))
  stop('invalid or future prior snapshot time');

if (!prior || !prior.generatedAt) await decide('FETCH_ALL', 0, 'no readable prior snapshot — full fetch.');

const todayET = etDate(now);
const priorET = etDate(new Date(prior.generatedAt));

// First run of a new trading day → fetch the heavy data once.
if (priorET !== todayET) await decide('FETCH_ALL', 0, `first run of ${todayET} (prior snapshot ${priorET}) — full fetch incl. history.`);

// New fetch schema gets one full repair run; incomplete research gets at most one retry/day.
if (needsResearchRefresh(prior, now)) await decide('FETCH_ALL', 0, 'refresh recovery: initial migration or incomplete research retry (bounded).');

extraDirective = [heldHistoryDirective(prior, todayET), spyHistoryDirective(prior, todayET)].filter(Boolean).join('\n');
// Daily Picks catch-up: a FETCH_LIGHT run rebuilds stale picks once (weekend/holiday already SKIPped above).
catchup = picksCatchup({ mode: 'FETCH_LIGHT', prior, todayET, tradingDay: isWeekday(now) && !isHoliday(now) });

// Prior snapshot is from today already, so history and picks can carry forward.
if (isMarketOpen(now)) await decide('FETCH_LIGHT', 11, 'intraday, market open — light fetch; history and picks carry forward except printed catch-up work.');

// Market closed and today already has a snapshot: capture the closing snapshot once, then skip.
// closeMinutes() is half-day-aware (13:00 close), so a 1 PM-close snapshot counts as the close.
if (etMinutes(new Date(prior.generatedAt)) >= closeMinutes(now)) await decide('SKIP', 10, 'today’s closing snapshot already captured — skip.');
await decide('FETCH_LIGHT', 11, 'after close — capturing the day’s closing snapshot (light fetch).');
