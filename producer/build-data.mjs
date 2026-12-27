import { refreshKept } from './overview-merge.mjs';
import { selectionMatches } from './refresh-research.mjs';
import { readBrokerPages } from './broker-pages.mjs';
import { equityPositions } from './refresh-inputs.mjs';
import { buildPrivate } from './apex-ready.mjs';
import { carryEntryPlans } from './apex-entry-plans.mjs';
import { normalizePredictionAccount } from './prediction-account.mjs';
import { buildSettlementLedger } from './prediction-settlements.mjs';
import { observeTargets, riskDiagnostics } from './agentic-observatory.mjs';
// Assembles ../data.json from raw MCP tool outputs the producer agent drops in producer/raw/.
// Tolerant of the common response shapes (structuredContent / content[].text / plain).
//
// Expected files in producer/raw/ (see PRODUCER.md):
//   portfolio.json          raw get_portfolio response
//   positions.json          raw get_equity_positions response
//   quotes*.json            one or more raw get_equity_quotes responses
//   hist-day*.json          one or more raw get_equity_historicals (interval=day)
//   hist-month*.json        (optional) interval=month, for the Markets 5Y stats
//   av/<makeKey>.json       (optional) raw Alpha Vantage responses, filename = exact recorded key
//
// Usage: node producer/build-data.mjs "Jun 18 2026, 3:45 PM ET" [account_number]
import { readdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';
import { makeKey, RH } from './key.mjs';
import { emit, decryptEnvelope } from './emit.mjs';
import { MARKET_SYMBOLS } from './markets.mjs';
import { LEADERS } from './leaders.mjs';
import { avKey, specForId } from './av.mjs';
import { shapeSocial } from './social.mjs';
import { computeAlerts } from './alerts.mjs';
import { computeAgenticTriggers } from './agentic-triggers.mjs';
import { gradeDecisions, applyMarks } from './agentic-ledger.mjs';
import { checkRaw, needsResearchRefresh } from './refresh-check.mjs';
import { deriveIncrementalOrders } from './order-incremental.mjs';
import { deriveLog, mergeDecisions, spyClosesFrom, shiftDay, FETCH_DAYS } from './maindecisions.mjs';
import { bookDrawdown } from './drawdown.mjs';
import { appendEquityPoint, derivativesRealized, brokerageEquity } from './equityseries.mjs';
import { scoreClose } from './score-close.mjs';
import { applyRepairs } from './cumflow-repair.mjs';
import { accountsLookSwapped } from './snapshotsanity.mjs';
import { mergeEvents, detectClusters } from './polflow.mjs';
import { updatePerf, tradeResult, scoreboard } from './smartmoney-perf.mjs';
import { accountRealized, buildRealized, coveredTradeHistory, retainObservedLosses, lossesFromTrades, mergeEventTrades } from './realizedpnl.mjs';
import { etDate } from './market.mjs';
import { mergeOrderPages } from './order-pages.mjs';
import { summarizeOpenOrders, summarizeBuyOrders } from './open-orders.mjs';
import { compactHist, histBytes, mergeHist, mergeBars } from './histbars.mjs';
import { heldHistoryGaps } from './hist-plan.mjs';
import { gradeAll, gradingUniverse, gradingFirstTs, quoteCloseBars, addQuoteCloses, gradeStats, gradingMarker } from './pickgrade.mjs';
import { buildPerfPublic } from './perf-public.mjs';
import { earningsFor } from './analyze-earnings.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAWDIR = join(__dirname, 'raw');
// Historical fixture replay only. The encrypted producer cannot consume legacy
// sidecars, even if an unexpected file was left in the workspace.
const archiveReplay = !process.env.PF_PASSPHRASE && process.argv.includes('--offline-archive');
const label = process.argv[2] || new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
// Keying account — a placeholder, NOT the real number. Must match ACCOUNT in index.html.
// The real account number is used only for the live MCP calls (from secret.local.json).
const account = process.argv[3] || 'ACCT';

const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
// Dig the meaningful payload out of whatever wrapper the MCP layer used.
function unwrap(r) {
  if (r == null) return r;
  // bare MCP content array [{type:'text', text}] (see picks.mjs unwrapMcp, 2026-11-03)
  if (Array.isArray(r) && r.length && r.every((x) => x && x.type === 'text' && typeof x.text === 'string')) r = { content: r };
  if (r.structuredContent) return r.structuredContent;
  if (r.content && r.content[0] && typeof r.content[0].text === 'string') {
    try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; }
  }
  return r;
}
// Frozen-horizon roll-up, in the run log. A mark is stamped once and never recomputed, so this is
// also the only place a stamping bug would be visible — a horizon that never accrues, or one whose
// `missed` count keeps climbing, means the record is not being measured when it should be.
function logMarks(label, graded) {
  const ms = graded.markStats || {};
  const parts = Object.entries(ms)
    .filter(([, v]) => v.n || v.missed)
    .map(([h, v]) => `${h}d n=${v.n}${v.fromBars ? ` (${v.fromBars} from recorded closes)` : ''}${v.avgAlpha != null ? ` ${v.avgAlpha > 0 ? '+' : ''}${v.avgAlpha}pp α` : ''}${v.missed ? ` · ${v.missed} unmeasurable` : ''}`);
  if (parts.length) console.log(`${label} frozen marks: ${parts.join(' · ')}`);
}

// A decision log that got SHORTER is the one way this history is actually lost, and it is silent by
// construction — the short log simply becomes the new baseline on the next run. Every prior data.json
// is in git, so nothing is unrecoverable; this makes the loss VISIBLE instead of leaving it to be
// noticed months later.
//
// Two causes, not one. The obvious: the prior snapshot could not be read (decrypt failure / missing
// passphrase). The other was found the hard way on 2026-09-03 — this comment used to claim "the merge
// itself never drops an out-of-window record", which was true of the merge and false of the WINDOW it
// is handed: a narrowed main-orders fetch came back untruncated, so the sweep window stayed at
// asOf−120 while the payload only reached back 30 days, and 16 real days were swept. deriveLog's
// short-payload guard now catches that case and warns BEFORE deleting, so a shrink reaching this
// point again should mean the prior snapshot genuinely could not be read.
function warnIfLogShrank(label, priorLen, freshLen) {
  if (priorLen > freshLen) {
    console.warn(`⚠️  ${label} decision log SHRANK ${priorLen} → ${freshLen}. History is only kept in the snapshot, so this is a real loss. Recover it from git: check out the last good commit's data.json, decrypt it, and read .${label === 'agentic' ? 'agentic' : 'main'}.decisions.decisions.`);
  }
}

// The account's own realized-trade feed, read tolerantly (absent/corrupt ⇒ null ⇒ the derivatives
// term is simply 0, i.e. exactly the pre-fix behaviour). Both equity blocks below use it to strip
// prediction-market / futures settlements out of the deposit inference — see derivativesRealized().
function tradesSidecar(re) {
  const f = filesMatching(re)[0];
  if (!f) return null;
  try { return readBrokerPages(RAWDIR,basename(f)); } catch { return null; }
}

function filesMatching(re) {
  if (!existsSync(RAWDIR)) return [];
  return readdirSync(RAWDIR).filter((f) => re.test(f)).map((f) => join(RAWDIR, f));
}

// Prior committed snapshot, decrypted ONCE — the only state that survives the producer's
// fresh-clone runs. Lets a light intraday run (which skips the heavy historicals/AV/picks fetch)
// carry that data forward so the snapshot stays visually complete. Null when there's no prior
// file, no passphrase, or decrypt fails → every merge below falls back to fresh-only, i.e. exactly
// the original behavior.
async function loadPrior() {
  try {
    const p = join(__dirname, '..', 'data.json');
    if (!existsSync(p)) return null;
    const prev = readJSON(p);
    if (prev && prev.enc) return process.env.PF_PASSPHRASE ? await decryptEnvelope(prev, process.env.PF_PASSPHRASE) : null;
    return prev; // plaintext dev snapshot
  } catch { return null; }
}
const prior = await loadPrior();
// One-time cumFlow repairs (cumflow-repair.mjs) — before anything reads the equity series.
for (const r of applyRepairs(prior)) console.warn(`${r.account}: repaired recorded cumFlow — ${r.flow} transfer on ${r.from} the noise floor had missed (one time only)`);
const refreshInputStatus = await checkRaw(RAWDIR, prior, needsResearchRefresh(prior));
refreshInputStatus.fullAttempts = (prior?.generatedAt && etDate(new Date(prior.generatedAt)) === etDate(new Date()) ? prior?.refreshInputs?.fullAttempts || 0 : 0) + (refreshInputStatus.full ? 1 : 0);
for (const issue of refreshInputStatus.missing) console.warn('REFRESH_PARTIAL: ' + issue);

// --- portfolio + positions ---
const pRaw = unwrap(readJSON(filesMatching(/^portfolio\.json$/)[0]));
const portfolio = pRaw.data ?? pRaw;
const positions = equityPositions(RAWDIR);
// Stable alias for the SELF-DIRECTED raw positions. The agentic block below declares its own
// block-scoped `positions`, so referring to the outer one from inside it hits the temporal dead zone
// (the v121 exec-gate bug, same shape). The cross-account swap guard needs both books, so it reads this.
const mainPositionsRaw = positions;

// Robinhood pairs venue_last_trade_time with last_trade_price. Keep the source
// precision, but expose the instant at the millisecond precision used by Apex.
// Reject impossible calendar dates (Date.parse can silently roll them forward).
function tradeInstant(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(day).toISOString().slice(0, 10) === day ? ms : NaN;
}

function regularTradeTime(q, now) {
  const price = q.last_trade_price;
  if (!(typeof price === 'number' || (typeof price === 'string' && /^\d+(?:\.\d+)?$/.test(price))) ||
      !Number.isFinite(+price) || !(+price > 0)) return null;
  const ms = tradeInstant(q.venue_last_trade_time ?? q.last_trade_at);
  if (!Number.isFinite(ms) || ms > now ||
      (q.last_trade_at != null && tradeInstant(q.last_trade_at) !== ms)) return null;
  return new Date(ms).toISOString();
}

// Optional broker batches never replace history on unreadable, failed or
// malformed responses. Account files have separate mandatory fail-stop gates.
function optionalRows(file, key = 'results') {
  try {
    const raw = readJSON(file), body = unwrap(raw);
    if ([raw,body,body?.data].some(x => x && (x.isError || x.error || x.stale || x.success === false))) throw Error();
    const rows = Array.isArray(body) ? body : (body.data?.[key] ?? body[key]);
    if (Array.isArray(rows) && rows.every(r => r && typeof r === 'object')) return rows;
  } catch { /* no raw content in diagnostics */ }
  console.warn('Optional broker batch unavailable', basename(file));
  return [];
}

// --- quotes (normalize only the regular trade timestamp on this fetch) ---
const quotes = {};
const quoteReadAt = Date.now();
const newestTrade = new Map(), uncertainTrade = new Set();
for (const f of filesMatching(/^quotes.*\.json$/)) {
  const arr = optionalRows(f);
  for (const item of arr) {
    if (!item) continue;
    const q = item.quote ?? item, sym = q.symbol || q.ticker;
    if (sym) quotes[sym] = q; // preserve ordinary display fallback even when proof is unusable
    const symbols = [item.symbol, item.ticker, q.symbol, q.ticker].filter(s => s != null);
    const at = regularTradeTime(q, quoteReadAt);
    if (!at || typeof sym !== 'string' || !sym || sym !== sym.trim().toUpperCase() ||
        symbols.some(s => s !== sym) ||
        [item, q].some(row => ['stale', 'trading_halted'].some(k => Object.hasOwn(row, k) && row[k] !== false))) {
      for (const s of symbols) uncertainTrade.add(String(s).trim().toUpperCase());
      continue;
    }
    // A held symbol can also appear in a weekly batch. Compare actual trade
    // times across all files. Never splice a price and time from different rows.
    const prev = newestTrade.get(sym);
    if (!prev || at > prev.at) newestTrade.set(sym, { at, q, conflict: false });
    else if (at === prev.at) {
      prev.conflict ||= +q.last_trade_price !== +prev.q.last_trade_price;
      prev.q = q;
    }
  }
}
for (const [sym, fallback] of Object.entries(quotes)) {
  const best = newestTrade.get(sym);
  if (!best || best.conflict || uncertainTrade.has(sym.trim().toUpperCase())) delete fallback.last_trade_at;
  else quotes[sym] = { ...best.q, last_trade_at: best.at };
}
// Freshness stamp (2026-12-01): every quote fetched THIS run carries `_fetchedAt` = this run's
// generatedAt; a carried-forward quote keeps the stamp of the run that fetched it (or none, if it
// predates the stamp). The dashboard labels a price "live" only when its stamp equals the snapshot's
// generatedAt, so a quote carried forward for days is never shown as a live price (Daily Picks, Dec 1).
const RUN_AT = new Date().toISOString();
for (const q of Object.values(quotes)) if (q && typeof q === 'object') q._fetchedAt = RUN_AT;
// Carry forward prior quotes for any symbol missing from this run's fetch (same policy as hist/
// recorded): a transiently unquotable name keeps its last known price instead of dropping to $0
// in the positions table and the agentic re-pricer. Freshly-fetched quotes always win.
if (prior && prior.quotes) {
  for (const [sym, q] of Object.entries(prior.quotes)) if (!quotes[sym]) quotes[sym] = q;
}

// --- historicals (per-symbol bars, by interval) ---
const hist = {};
for (const f of filesMatching(/^hist-(day|week|month).*\.json$/)) {
  const interval = /hist-(day|week|month)/.exec(f)[1];
  hist[interval] = hist[interval] || {};
  const results = optionalRows(f);
  // Require CONTENT, not just an array: a transient empty-bars fetch ([] is still an array)
  // must fall through to carry-forward below, not wipe the good prior series for that symbol.
  // v252: a symbol can arrive in more than one raw file (a tail AND a held-name seed, or a window
  // split across calls). Union them; last-file-wins could replace a full series with a 7-bar tail.
  for (const res of results) if (res.symbol && Array.isArray(res.bars) && res.bars.length) {
    hist[interval][res.symbol] = hist[interval][res.symbol] ? mergeBars(hist[interval][res.symbol], res.bars) : res.bars;
  }
}
// Carry forward prior bars for any interval/symbol not freshly fetched this run, so a light
// intraday run (no hist-*.json) still ships the full YTD/5Y series — and, since v141, MERGE at the
// BAR level rather than replacing whole arrays. The old spread had only two outcomes per symbol:
// re-fetched in full (fresh array wins outright) or untouched (stale array carried forward), which
// is why keeping a wide bench current would have meant re-fetching ~153 YTD bars per name every
// day. `mergeHist` lets `hist-plan.mjs` send a 7-bar TAIL (~0.5KB/symbol) that glues onto the
// series we already hold — and, being a union, it also stops a short fetch from silently
// truncating a series, which the spread could do. Fresh still wins every shared date.
// It runs BEFORE compaction, so compactHist still sees every bar exactly once.
if (prior && prior.hist) {
  const merged = mergeHist(prior.hist, hist);
  for (const iv of Object.keys(hist)) delete hist[iv];
  Object.assign(hist, merged);
}
// v204 — open Daily-Picks episodes get the quote's official dated close (previous_close + previous_close_date)
// as a daily bar every run, so their series keep advancing even when the day's historicals never land
// (the BAC/T/NFLX/CMCSA "Not graded" rows). Only open-pick symbols; a real bar for that date always wins.
try {
  const pk = prior && prior.picks;
  if (pk && Array.isArray(pk.history)) {
    const asOfQ = etDate(new Date());
    const open = gradingUniverse(pk.history, { asOf: asOfQ, grades: pk.grades });
    hist.day = hist.day || {};
    const added = addQuoteCloses(hist.day, quoteCloseBars(quotes, open), { starts: gradingFirstTs(pk.history, { asOf: asOfQ, grades: pk.grades }) });
    if (added) console.log(`picks grading: added ${added} quote close bar(s) for open picks`);
  }
} catch (e) { console.warn('picks grading: quote-close bars skipped —', e.message); }
// Compact the bars to the shape every reader already coalesces to (histbars.mjs explains
// which fields are dropped and why each is provably unread). This is ONE call site on
// purpose — it sits AFTER the carry-forward merge so it covers freshly-fetched and
// carried-forward series alike, and it is idempotent, so re-running it over its own prior
// output every hour is a no-op rather than churn. hist is ~91% of the snapshot, and the
// snapshot is an encrypted blob committed ~13x/day to a public repo, so this is the
// difference between ~3GB and ~1.2GB of new git history per month.
{
  const before = histBytes(hist);
  const compacted = compactHist(hist);
  for (const iv of Object.keys(hist)) delete hist[iv];
  Object.assign(hist, compacted);
  const after = histBytes(hist);
  if (before > 0) {
    console.log(`hist compacted: ${(before / 1048576).toFixed(2)}MB → ${(after / 1048576).toFixed(2)}MB` +
      ` (${(100 - (100 * after) / before).toFixed(0)}% smaller)`);
  }
}

// --- recorded: stable-key calls ---
const recorded = {};
recorded[makeKey(RH + 'get_portfolio', { account_number: account })] = { structuredContent: { data: portfolio } };
recorded[makeKey(RH + 'get_equity_positions', { account_number: account })] = { structuredContent: { data: { positions } } };
// optional Alpha Vantage passthroughs (legacy, hand-keyed): producer/raw/av/<exact key>.json
const avDir = join(RAWDIR, 'av');
if (archiveReplay && existsSync(avDir)) for (const f of readdirSync(avDir).filter((x) => x.endsWith('.json'))) {
  recorded[decodeURIComponent(f.replace(/\.json$/, ''))] = readJSON(join(avDir, f));
}
// Alpha Vantage daily snapshots: producer/raw/av-src/<id>.json (id = friendly name
// from av.mjs). Refreshed ≤ once/day; replayed on every intra-day build. The id is
// mapped to the exact replay key the shim expects, so the agent never hand-keys.
const avSrcDir = join(RAWDIR, 'av-src');
let avCount = 0;
if (archiveReplay && existsSync(avSrcDir)) for (const f of readdirSync(avSrcDir).filter((x) => x.endsWith('.json'))) {
  const id = f.replace(/\.json$/, '');
  const spec = specForId(id);
  if (!spec) { console.warn('⚠️  av-src: no spec for', f, '— skipped (rename to a known id, see av.mjs)'); continue; }
  recorded[avKey(spec.tool, spec.args)] = readJSON(join(avSrcDir, f));
  avCount++;
}

// Supplementary fundamentals (Finnhub / FMP): producer/raw/ext-fund/overview-<SYM>.json, each a
// { structuredContent: <AV-shaped overview> } from extfund-fetch.mjs. Alpha Vantage stays PRIMARY —
// when AV covered a name this run we only FILL the fields AV is missing (so AV's ForwardPE/target win,
// and ext fills Rev growth / EPS / PEG / margin for names AV's daily cap skipped). When AV didn't
// cover the name at all, the ext overview stands in (and, being rich, beats the Robinhood synth below).
const extDir = join(RAWDIR, 'ext-fund');
// `_extAsOf` (v141) — the ET day this symbol was last refreshed by the ext providers. It exists for
// ONE reason: FMP is ~5 calls/symbol against a ~250/day cap, so it can only cover ~45 of the ~180
// bench names per day and has to ROTATE least-recently-refreshed-first. That clock cannot live in
// producer/raw/ (gitignored, empty on every scheduled run — the rotation would reset daily and
// re-cover the same head of the list forever), so it rides in the snapshot on the overview itself
// and is carried forward below. It is an extra key on an object every consumer reads BY NAME
// (`ov.ForwardPE`, `ov.Sector`, …) and that `parseAV` returns verbatim, so nothing renders it.
const extDayET = etDate();   // shared helper (market.mjs) — a second private copy of "today" is how the fetchDays basis drifted
let extCount = 0, extFilled = 0, extSeen = 0;
if (archiveReplay && existsSync(extDir)) for (const f of readdirSync(extDir).filter((x) => x.endsWith('.json'))) {
  const sym = f.replace(/^overview-/, '').replace(/\.json$/, '');
  if (!sym) continue;
  const key = avKey('COMPANY_OVERVIEW', { symbol: sym.replace(/\./g, '-') });
  const extOv = (readJSON(join(extDir, f)) || {}).structuredContent;
  if (!extOv || typeof extOv !== 'object') continue;
  extSeen++;
  const cur = recorded[key];
  if (!cur) { recorded[key] = { structuredContent: { ...extOv, _extAsOf: extDayET } }; extCount++; continue; }
  const o = cur.structuredContent && typeof cur.structuredContent === 'object' ? cur.structuredContent : (cur.Symbol ? cur : null);
  if (!o) continue;
  let filled = 0;
  for (const [k, v] of Object.entries(extOv)) {
    if (k === '_extAsOf' || v == null || v === '' || v === 'None') continue;
    if (o[k] == null || o[k] === '' || o[k] === 'None') { o[k] = v; filled++; }
  }
  // Stamped whether or not anything was FILLED: the rotation asks "when did we last spend calls on
  // this name", not "when did we last learn something new". A name that filled nothing is exactly a
  // name the rotation should not revisit tomorrow ahead of one it has never touched.
  o._extAsOf = extDayET;
  if (filled) extFilled++;
}
if (extCount || extFilled) console.log(`fundamentals: ext providers added ${extCount} overview${extCount === 1 ? '' : 's'} + filled gaps on ${extFilled} AV-covered name${extFilled === 1 ? '' : 's'} (${extSeen} refreshed)`);

// Sector + dividends from Robinhood fundamentals (free, every run) → synthesize the AV
// COMPANY_OVERVIEW the dashboard reads for sector allocation + dividend income, but ONLY
// where AV didn't already supply one (AV adds revenue growth / forward P/E that RH lacks).
// Save get_equity_fundamentals for the covered holdings to producer/raw/holdings-fund.json.
let rhOvCount = 0;
for (const hfFile of filesMatching(/^(?:holdings-fund|picks-screen-fund)(?:-\d+)?\.json$/).sort()) {
  const FREQ = { Quarterly: 4, Monthly: 12, 'Semi-Annual': 2, 'Semi-Annually': 2, Annual: 1, Annually: 1, Weekly: 52 };
  for (const r of optionalRows(hfFile)) {
    if (!r.symbol || typeof r.symbol !== 'string') continue;
    const key = avKey('COMPANY_OVERVIEW', { symbol: r.symbol.replace(/\./g, '-') });
    if (recorded[key]) continue; // AV already provided richer data — keep it
    const dps = r.dividend_per_share != null ? parseFloat(r.dividend_per_share) : 0;
    const annDps = dps ? dps * (FREQ[r.distribution_frequency] || 1) : 0;
    recorded[key] = { structuredContent: {
      Symbol: r.symbol, Name: r.symbol, Sector: r.sector || 'N/A', Industry: r.industry || '',
      PERatio: r.pe_ratio != null ? String(r.pe_ratio) : 'None',
      MarketCapitalization: r.market_cap != null ? String(Math.round(parseFloat(r.market_cap))) : 'None',
      '52WeekHigh': r.high_52_weeks != null ? String(r.high_52_weeks) : 'None',
      '52WeekLow': r.low_52_weeks != null ? String(r.low_52_weeks) : 'None',
      DividendPerShare: annDps ? annDps.toFixed(4) : '0',
      DividendYield: r.dividend_yield != null ? (parseFloat(r.dividend_yield) / 100).toFixed(4) : '0',
      ExDividendDate: r.ex_dividend_date || 'None',
      _rhAsOf: extDayET, // the day Robinhood supplied these; Analyze dates its P/E from it
    } };
    rhOvCount++;
  }
}

// VIX from Robinhood index quotes (free, every run) → synthesize the AV INDEX_DATA
// response the macro card reads. AV's own INDEX_DATA is premium-only, so this is how
// the VIX tile gets a live value on the free tier. Save the raw get_index_quotes
// result to producer/raw/index-quotes.json (see PRODUCER.md).
const idxFile = filesMatching(/^index-quotes\.json$/)[0];
let vix = null;
if (idxFile) {
  const idxQuotes = optionalRows(idxFile, 'quotes');
  const vq = idxQuotes.find((q) => q.symbol === 'VIX');
  if (vq && Number.isFinite(Number(vq.value || vq.last_trade_price)) && Number(vq.value || vq.last_trade_price)>0) {
    vix = parseFloat(vq.value || vq.last_trade_price);
    recorded[avKey('INDEX_DATA', { symbol: 'VIX', interval: 'daily' })] =
      { structuredContent: { data: [{ close: String(vix) }] } };
  }
}

// Carry forward prior recorded entries (AV macro, synthesized COMPANY_OVERVIEW) not regenerated
// this run; fresh portfolio/positions/VIX win because they share the same key.
const recordedOut = prior && prior.recorded ? { ...prior.recorded, ...recorded } : recorded;

// COMPANY_OVERVIEW accumulation guard. The free Alpha Vantage tier (25 calls/day, plus burst
// throttling) only covers a rotating subset of holdings each run, so any holding the budget skipped
// falls back to the 11-field Robinhood synth above (PERatio/MarketCap/DividendYield only — no
// ForwardPE/EPS/RevGrowth). Without this guard that thin synth would CLOBBER a richer AV overview
// captured on a PRIOR day (this run's `recorded` wins the spread above), so AV fundamentals coverage
// could never accumulate past a single day's cap — Fwd P/E / Rev Growth / EPS would flicker blank for
// whichever names missed today's fetch. Fix: when this run only produced the thin synth for an overview
// the prior snapshot already holds AV-rich, KEEP the prior. Genuine AV refreshes (also rich) still win,
// so the 25/day cap becomes a refresh cadence, not a hard coverage ceiling.
if (prior && prior.recorded) {
  const ovObj = (e) => (e && typeof e === 'object')
    ? (e.structuredContent && typeof e.structuredContent === 'object' ? e.structuredContent : (e.Symbol ? e : null))
    : null;
  const ovRich = (e) => { const o = ovObj(e); return !!(o && ('ForwardPE' in o || 'EPS' in o || 'QuarterlyRevenueGrowthYOY' in o)); };
  let keptOv = 0, keptStamp = 0;
  for (const k of Object.keys(recorded)) {
    const cur = recorded[k], pri = prior.recorded[k];
    if (ovObj(cur) && ovObj(pri) && !ovRich(cur) && ovRich(pri)) { recordedOut[k] = { structuredContent: refreshKept(ovObj(pri), ovObj(cur)) }; keptOv++; continue; }
    // Carry `_extAsOf` across a fresh overview that has none. A FETCH_ALL run where AV (or the RH
    // synth) rebuilds an overview but the ext providers did not cover that name this run would
    // otherwise ERASE the stamp — which reads as "never refreshed", sorts the name to the FRONT of
    // the FMP rotation, and starves the names that genuinely have never been covered.
    const c = ovObj(cur), p = ovObj(pri);
    if (c && p && !c._extAsOf && p._extAsOf) { c._extAsOf = p._extAsOf; keptStamp++; }
  }
  if (keptStamp) console.log(`fundamentals: carried ${keptStamp} ext-provider refresh stamp${keptStamp === 1 ? '' : 's'} forward`);
  if (keptOv) console.log(`fundamentals: preserved ${keptOv} carried-forward AV overview${keptOv === 1 ? '' : 's'} over this run's Robinhood synth (free-tier accumulation)`);
}

const data = {
  refreshInputs: { ...refreshInputStatus, checkedAt: new Date().toISOString() },
  schemaVersion: 1,
  generatedAt: RUN_AT,
  generatedAtLabel: label,
  recorded: recordedOut, quotes, hist,
  // Mega-cap leaders bench for the Agentic Portfolio card's target. The consumer reads the bench +
  // sectors from here and prices each from data.quotes (the producer quotes LEADER_SYMBOLS every run).
  leaders: LEADERS,
};

// Earnings dates for the Analyze page (analyze-earnings.mjs). This run's saved calendar, else the
// last good one. data.earnings[SYM] = { date, when, eps_est, verified }; data.earningsWindow says
// which names were asked and through which day, so "no report before then" is a checked answer.
{
  const cal = earningsFor(RAWDIR, etDate(new Date(RUN_AT)), RUN_AT, prior);
  if (cal) { data.earnings = cal.earnings; data.earningsWindow = cal.earningsWindow; }
  const tried = filesMatching(/^analyze-earnings-[12]\.json$/).length > 0;
  if (cal?.state === 'fresh') console.log(`earnings dates: ${Object.keys(cal.earnings).length} of ${cal.earningsWindow.symbols.length} names report by ${cal.earningsWindow.through}`);
  else if (tried) console.warn('earnings dates: the saved calendar is not usable' + (cal ? ', keeping the last good one' : ''));
}

// --- Agentic account (the "Agentic Portfolio" card's ACTUAL holdings + cash) ---
// The recommended portfolio is no longer a restructuring of the margin book — it's the blueprint for
// the agentic account, which the consumer renders as its own card (target vs. actual vs. drift).
// Optional raw inputs the producer fetches every run for that account: agentic-portfolio.json
// (get_portfolio) + agentic-positions.json (get_equity_positions). Emitted as
//   data.agentic = { asOf, cash, buyingPower, equity, positions:[{symbol,qty,avgCost,px,value}], target }
// Position values are priced from data.quotes (the producer quotes the agentic holdings each run),
// falling back to average cost. Carried forward from the prior snapshot when not re-supplied — so the
// card persists across the producer's fresh-clone runs — exactly like realized/options/picks.
// `target` is the committed, research-driven canonical allocation (producer/agentic-target.json,
// refreshed weekly by the deep multi-factor research — see AGENTIC.md). Read EVERY run and attached so
// the card renders drift against the REAL deployed basket, not the cheap oversold heuristic; present
// even before the first account snapshot lands (target-only state).
{
  let agenticTarget = null;
  try { const tf = join(__dirname, 'agentic-target.json'); if (existsSync(tf)) agenticTarget = readJSON(tf); } catch { agenticTarget = null; }
  const apFile = filesMatching(/^agentic-portfolio\.json$/)[0];
  if (apFile) {
    const pd = (() => { const r = unwrap(readJSON(apFile)); return r.data ?? r; })();
    const aposFile = filesMatching(/^agentic-positions\.json$/)[0];
    const aPositions = aposFile ? equityPositions(RAWDIR, 'agentic-positions.json') : [];
    // ── CROSS-ACCOUNT SWAP GUARD (2026-08-31) ────────────────────────────────────────────────────
    // ABORT rather than publish: this check exists because a run published the two accounts' position
    // arrays transposed, and while a wrong snapshot can be republished an hour later, the deposit
    // inference it feeds writes a cumFlow — a RUNNING TOTAL — so a phantom transfer becomes the
    // permanent baseline for every future point and has to be repaired by hand. Refusing to publish
    // costs one stale hour; publishing costs the account's whole recorded return history. See
    // snapshotsanity.mjs for why this compares position IDENTITY rather than reconciling dollars.
    {
      const swapped = accountsLookSwapped({
        agentic: { fresh: aPositions, prior: prior && prior.agentic ? prior.agentic.positions : null },
        main: { fresh: mainPositionsRaw, prior: prior && prior.main ? prior.main.positions : null },
      });
      if (swapped) {
        throw new Error(`ACCOUNT MIX-UP — refusing to publish: ${swapped}. `
          + `Re-fetch get_equity_positions for BOTH accounts with the correct account_number `
          + `(agentic ••••3900 → raw/agentic-positions.json, self-directed ••••0741 → raw/positions.json) and re-run. `
          + `Nothing was written; the prior snapshot stands.`);
      }
    }
    const pxOf = (sym) => {
      const q = quotes[sym]; if (!q) return 0;
      return parseFloat(q.last_extended_hours_trade_price || q.last_trade_price || q.adjusted_previous_close || q.previous_close || 0) || 0;
    };
    const positions = (Array.isArray(aPositions) ? aPositions : []).map((p) => {
      const symbol = p.symbol || p.ticker;
      const qty = parseFloat(p.quantity ?? p.qty ?? 0) || 0;
      const avgCost = parseFloat(p.average_buy_price ?? p.average_cost ?? p.avg_cost ?? 0) || 0;
      const px = pxOf(symbol) || avgCost;
      return { symbol, qty, avgCost, px, value: +(qty * px).toFixed(2) };
    }).filter((p) => p.symbol && p.qty > 0);
    const cash = parseFloat(pd.cash ?? 0) || 0;
    const bp = parseFloat((pd.buying_power && pd.buying_power.buying_power) ?? pd.buying_power ?? 0) || 0;
    const posVal = positions.reduce((s, p) => s + p.value, 0);
    data.agentic = { asOf: data.generatedAt, cash, buyingPower: bp, equity: +(cash + posVal).toFixed(2), positions };
    console.log(`agentic: ${positions.length} positions · ${fmtMoney(posVal)} invested · ${fmtMoney(cash)} cash`);
  } else if (prior && prior.agentic) {
    // ⚠️ A fresh main-account portfolio.json is required for this build to run at all (see top),
    // so if we're here the agent fetched the MAIN account but NOT the agentic ••••3900 account —
    // the agentic-* rows were skipped this run. That's an every-run fetch (light AND full), so a
    // skip means the card's share counts / cash are FROZEN (only prices re-drift below). Warn loudly
    // so a persistent skip is visible in run logs instead of silently masquerading as fresh (the
    // asOf below is re-stamped to now regardless). Fix = fetch agentic-portfolio/positions.json every run.
    console.warn('⚠️  agentic: NO fresh agentic-portfolio.json this run — carrying forward FROZEN holdings/cash from the prior snapshot (only re-pricing). The ••••3900 fetch rows were skipped; new trades/deposits will NOT show until they are fetched every run (see PRODUCER.md step 2, agentic-* rows).');
    // No fresh agentic fetch this run (e.g. a light intraday run) — carry the holdings forward but
    // RE-PRICE each with THIS run's quotes, so the agentic values + drift track prices on every run
    // (3×/day), in step with the main account. The holdings are index/leader symbols that are quoted
    // every run, so a live price is available; falls back to the carried px / avg cost otherwise.
    const pxOf = (sym) => { const q = quotes[sym]; if (!q) return 0; return parseFloat(q.last_extended_hours_trade_price || q.last_trade_price || q.adjusted_previous_close || q.previous_close || 0) || 0; };
    const positions = (prior.agentic.positions || []).map((p) => { const px = pxOf(p.symbol) || p.px || p.avgCost || 0; return { ...p, px, value: +(px * (p.qty || 0)).toFixed(2) }; });
    const posVal = positions.reduce((s, p) => s + p.value, 0);
    const cash = prior.agentic.cash || 0;
    data.agentic = { ...prior.agentic, asOf: data.generatedAt, positions, equity: +(cash + posVal).toFixed(2) };
    console.log(`agentic: re-priced ${positions.length} carried positions · ${fmtMoney(posVal)} invested (no fresh fetch this run)`);
  }
  // ── Real account equity history (records FORWARD — Robinhood gives no account-equity-history endpoint,
  // so this can't be backfilled). One point per UTC day, latest wins, cap ~260 (~1y) — same shape as
  // options.ivHistory. The consumer overlays this as the REAL agentic performance line on the Portfolio
  // "Performance vs Benchmark" chart, spliced onto a synthetic modeled lead-in (its current holdings
  // priced back to Jan 1). Carried forward verbatim when there's no positive equity to record.
  // The mechanics (one point per UTC day, the deposit inference, the cumFlow running total) live in
  // equityseries.mjs so this account and the self-directed one below record IDENTICALLY — the two
  // YTD figures the consumer shows can then differ only in their inputs, never in their math.
  if (data.agentic && data.agentic.equity > 0) {
    // Prediction-market / futures settlements pay into cash with no position to explain them, so
    // they read as deposits. Subtract the realized P&L for THIS step only. ••••3900 doesn't trade
    // them today, but the term is 0 when there are none and the two accounts must record through
    // identical math — differing only in their inputs.
    const agDeriv = derivativesRealized(tradesSidecar(/^agentic-trades\.json$/), {
      since: prior && prior.agentic ? prior.agentic.asOf : null, until: data.generatedAt,
    });
    if (agDeriv) console.log(`agentic: ${fmtMoney(agDeriv)} of derivatives (prediction-market/futures) P&L this step — counted as return, not a transfer`);
    const r = appendEquityPoint({
      prev: (prior && prior.agentic && prior.agentic.equityHistory) || [],
      day: new Date(data.generatedAt).toISOString().slice(0, 10),
      equity: data.agentic.equity, positions: data.agentic.positions,
      priorEquity: prior && prior.agentic ? prior.agentic.equity : null,
      priorPositions: prior && prior.agentic ? prior.agentic.positions : null,
      extraPnl: agDeriv,
      cash: data.agentic.cash,
      priorCash: prior && prior.agentic && typeof prior.agentic.cash === 'number' ? prior.agentic.cash : undefined,
    });
    data.agentic.equityHistory = r.history;
    if (r.flow) console.log(`agentic: inferred net external cash flow ${fmtMoney(r.flow)} (cumFlow ${fmtMoney(r.cumFlow)}) — excluded from performance`);
  } else if (data.agentic && prior && prior.agentic && Array.isArray(prior.agentic.equityHistory)) {
    data.agentic.equityHistory = prior.agentic.equityHistory.slice(-260);
  }
  // ── data.agentic.drawdown (v121) — the book-level circuit breaker, computed ONCE here ─────────
  // The consumer needs this to explain why the executor has stopped deploying, and the exec gate needs
  // it to decide. Computing it in the producer (rather than re-deriving it in index.html) means the card
  // and the planner can never disagree about what the drawdown IS — the same reasoning behind
  // acctPerfStats being shared. Deposit-adjusted and memoryless; see drawdown.mjs.
  // MANDATE A (2026-09-08): the breaker is RELATIVE TO SPY, so the bench MUST be passed here exactly as
  // the exec gate passes it — otherwise this block computes an absolute-only read (trips at −20%) while
  // the gate computes a relative one (trips at −5pp), and the card, the hand-off and alerts.mjs's push
  // all read THIS one: the executor would stop buying with nothing on the phone saying so. That is the
  // "guard that fires silently" failure this repo has already shipped once, reached by the exact route
  // the comment above promises cannot happen. Caught in verify, 2026-09-08 — the first build passed
  // only the gate the bench.
  if (data.agentic && Array.isArray(data.agentic.equityHistory)) {
    const dd = bookDrawdown(data.agentic.equityHistory, { bench: (hist.day && hist.day.SPY) || [] });
    data.agentic.drawdown = { dd: dd.dd, ddBench: dd.ddBench, relDd: dd.relDd, level: dd.level, basis: dd.basis,
      peakT: dd.peakT, minRelSincePeak: dd.minRelSincePeak, points: dd.points, insufficient: dd.insufficient,
      benchStale: dd.benchStale, note: dd.note };
    if (dd.level !== 'ok') console.warn(`agentic DRAWDOWN ${dd.level.toUpperCase()}: ${dd.note}`);
    if (dd.basis !== 'relative' && !dd.insufficient) console.warn(`agentic drawdown is ABSOLUTE-ONLY (${dd.benchStale ? 'SPY bars stale' : 'no SPY bars'}) — only the −20% backstop binds this run`);
  }
  // ── Self-directed account (••••0741) real equity history = data.main ──────────────────────────
  // The Accounts tab's YTD tile used to show two DIFFERENT kinds of number on the two sides: the
  // agentic side reported the account's real, deposit-adjusted return, while the self-directed side
  // reported the benchmark card's MODELLED figure — today's holdings priced back to Jan 1 at current
  // weights. That isn't the account's year at all. It ignores every position opened or closed since
  // January, it ignores realized P&L, and (worst on this book) it is a holdings-price return, so it
  // is blind to leverage: the same 1.66× that made "Margin Used" understate risk in v116 makes a
  // modelled return understate the real swing by exactly the leverage factor.
  //
  // So this account now records forward exactly like the agentic one, through the same module.
  // EQUITY IS THE BROKERAGE BOOK — `equity_value + options_value + cash`, via brokerageEquity().
  // The v116 lesson is intact and is the reason for the `+ cash` term: `equity_value` ALONE is gross
  // long market value, which on a margin book overstates equity by the whole loan. What changed
  // (2026-09-10) is only the SOURCE: this used to read `total_value`, on the documented premise that
  // Robinhood keeps the derivatives sleeves outside it. That premise was never true — see
  // brokerageEquity() — and reading it off the components makes the basis independent of which
  // convention the broker is using, which is what keeps derivativesRealized() correct.
  // Robinhood publishes no account-equity history, so this CANNOT be backfilled; the consumer
  // says "since {date}" until a full year accrues, and falls back to the modelled figure (clearly
  // labelled) while fewer than two points exist.
  {
    const be = brokerageEquity(portfolio);
    const eqTotal = be.equity;
    const optVal = parseFloat(portfolio.options_value ?? '');
    const cashVal = parseFloat(portfolio.cash ?? '') || 0;
    const pxOf = (sym) => { const q = quotes[sym]; if (!q) return 0;
      return parseFloat(q.last_extended_hours_trade_price || q.last_trade_price || q.adjusted_previous_close || q.previous_close || 0) || 0; };
    const mainPos = (Array.isArray(positions) ? positions : []).map((p) => {
      const symbol = p.symbol || p.ticker;
      const qty = parseFloat(p.quantity ?? p.qty ?? 0) || 0;
      const avgCost = parseFloat(p.average_buy_price ?? p.average_cost ?? 0) || 0;
      const px = pxOf(symbol) || avgCost;
      return { symbol, qty, px };
    }).filter((p) => p.symbol && p.qty > 0);
    if (Number.isFinite(eqTotal) && eqTotal > 0) {
      const priorMain = (prior && prior.main) || null;
      // Prediction-market (event-contract) and futures settlements land in `cash` from OUTSIDE the
      // brokerage buckets, so the inference reads a winning bet as a deposit and neutralizes real
      // profit out of the return. Subtract this step's realized derivatives P&L. See
      // derivativesRealized() for why a blank symbol is the discriminator.
      const mainDeriv = derivativesRealized(tradesSidecar(/^main-trades\.json$/), {
        since: priorMain ? priorMain.asOf : null, until: data.generatedAt,
      });
      if (mainDeriv) console.log(`main: ${fmtMoney(mainDeriv)} of derivatives (prediction-market/futures) P&L this step — counted as return, not a transfer`);
      // THE INVARIANT, checked against the payload rather than restating the model: whatever
      // `total_value` carries beyond the brokerage book must be exactly the sleeves brokerageEquity
      // knows about. A residual means an asset bucket exists that this producer has never heard of,
      // so the recorded basis is wrong — and a wrong basis corrupts cumFlow, which is a RUNNING
      // TOTAL and therefore the one failure here the next snapshot cannot republish away.
      // It rides the alerts sidecar to the owner's phone (alerts.mjs), because a warning that only
      // reaches a scheduled run's log is this repo's own "guard that fires silently".
      if (be.residual != null && Math.abs(be.residual) > 1) {
        console.warn(`⚠️  main: ${fmtMoney(be.total)} total_value − ${fmtMoney(be.equity)} brokerage − ${fmtMoney(be.sleeves)} known sleeves leaves ${fmtMoney(be.residual)} UNACCOUNTED FOR — an asset bucket equityseries.mjs does not model. The recorded equity basis is wrong until it is either added to EXTERNAL_SLEEVE_KEYS or folded into the brokerage book.`);
      }
      if (be.basis !== 'brokerage') console.warn(`⚠️  main: portfolio payload is missing a component (equity_value / options_value / cash) — recording equity from total_value rather than the brokerage book, so any derivatives sleeve sits INSIDE the recorded figure. Expected on the Railway path (fetch_rh.py writes no options_value); unexpected on a Claude-agent run.`);
      if (be.sleeves) console.log(`main: ${fmtMoney(be.sleeves)} sits in derivatives sleeves, held OUTSIDE the recorded brokerage equity of ${fmtMoney(be.equity)}`);
      const r = appendEquityPoint({
        prev: (priorMain && priorMain.equityHistory) || [],
        preserveFrom: '2026-11-04', // Keep the self-directed baseline as the rolling history advances.
        day: new Date(data.generatedAt).toISOString().slice(0, 10),
        equity: eqTotal, positions: mainPos,
        priorEquity: priorMain && typeof priorMain.equity === 'number' ? priorMain.equity : null,
        priorPositions: priorMain ? priorMain.positions : null,
        optionsValue: Number.isFinite(optVal) ? optVal : undefined,
        priorOptionsValue: priorMain && typeof priorMain.optionsValue === 'number' ? priorMain.optionsValue : undefined,
        extraPnl: mainDeriv,
        cash: cashVal,
        priorCash: priorMain && typeof priorMain.cash === 'number' ? priorMain.cash : undefined,
        // Only when the basis was actually derivable (see brokerageEquity): stamping a sleeve value
        // we could not compute would tell the next run this series is already on the brokerage
        // basis and skip the one-time perimeter shift it still owes.
        sleeveValue: be.basis === 'brokerage' ? be.sleeves : undefined,
      });
      if (r.basisShift) console.warn(`main: recorded basis moved from total_value to the brokerage book — ${fmtMoney(be.sleeves)} of derivatives sleeve carved out of the perimeter and booked as a transfer, not a loss (one time only)`);
      data.main = {
        asOf: data.generatedAt, equity: +eqTotal.toFixed(2), cash: +cashVal.toFixed(2),
        optionsValue: Number.isFinite(optVal) ? +optVal.toFixed(2) : null,
        // Diagnostics for the invariant above — alerts.mjs transitions on basisResidual.
        sleeveValue: be.sleeves, basisResidual: be.residual, equityBasis: be.basis,
        // Kept only so the NEXT run can difference prices for the flow inference — not rendered.
        positions: mainPos, positionsCarried: !Array.isArray(positions), equityHistory: r.history,
      };
      if (r.flow) console.log(`main: inferred net external cash flow ${fmtMoney(r.flow)} (cumFlow ${fmtMoney(r.cumFlow)}) — excluded from performance`);
      console.log(`main: equity ${fmtMoney(eqTotal)} recorded · ${r.history.length} day${r.history.length === 1 ? '' : 's'} of history`);
    } else if (prior && prior.main) {
      data.main = { ...prior.main, asOf: data.generatedAt, positionsCarried: true };
      console.warn('⚠️  main: portfolio.total_value missing/invalid — carrying the prior equity history forward unchanged.');
    }
  }

  // ── Idle-cash clock (v102) = data.agentic.cashIdleSince ────────────────────────────────────────
  // The deploy planner's idle deadline needs to know HOW LONG cash has been sitting, and raw/ is wiped
  // every run, so the clock can only live in the snapshot (the ivHistory/ledger pattern). Semantics:
  // the first UTC day deployable cash crossed the floor and has stayed above it since. Falling back
  // under the floor RESETS it — otherwise a deposit spent down to nothing would leave a stale start
  // date that instantly "expires" the next deposit and force-deploys it on arrival.
  if (data.agentic) {
    const IDLE_FLOOR = 200;
    const day = String(data.generatedAt || '').slice(0, 10);
    const cashNow = +(data.agentic.cash || 0);
    const prevSince = (prior && prior.agentic && prior.agentic.cashIdleSince) || null;
    data.agentic.cashIdleSince = cashNow >= IDLE_FLOOR ? (prevSince || day) : null;
    if (data.agentic.cashIdleSince && day) {
      const d = Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(data.agentic.cashIdleSince + 'T00:00:00Z')) / 86400000);
      data.agentic.cashIdleDays = Number.isFinite(d) ? Math.max(0, d) : null;
    } else data.agentic.cashIdleDays = 0;
    // Index-parking ledger. Sourced from the COMMITTED producer/agentic-parked.json, not carried
    // forward from the prior snapshot: the executor is forbidden from writing data.json, so the
    // snapshot can never be the system of record for state the executor mutates. Same precedence
    // pattern as the target/decision ledgers — committed file wins, prior snapshot is the fallback.
    try {
      const pk = JSON.parse(readFileSync(new URL('./agentic-parked.json', import.meta.url), 'utf8'));
      // The committed ledger is authoritative INCLUDING ZERO — a reclassified/emptied waiting ground
      // (dollars 0) must not resurrect the prior snapshot's stale parked block. Prior-snapshot
      // fallback applies only when the file itself is missing or unreadable.
      if (pk && Number.isFinite(+pk.dollars)) {
        if (+pk.dollars > 0) data.agentic.parked = { vehicle: pk.vehicle || 'VTI', dollars: +pk.dollars, forNames: pk.forNames || [], since: pk.since || null };
      } else if (prior && prior.agentic && prior.agentic.parked) data.agentic.parked = prior.agentic.parked;
    } catch { if (prior && prior.agentic && prior.agentic.parked) data.agentic.parked = prior.agentic.parked; }
  }
  // ── Wash-sale ledger (taxable accounts) = data.agentic.recentLosses [{sym,date,realized?,avgCost?,exitPx,account?}],
  // rolling 31 days. The consumer's Agentic card and the deploy planner read it to BLOCK + flag
  // rebuying any name inside the 30-day window.
  //
  // CROSS-ACCOUNT (v105): the ledger merges BOTH taxable accounts' realized losses — the agentic
  // ••••3900 book (producer/raw/agentic-trades.json) AND the self-directed margin book
  // (producer/raw/main-trades.json), each entry tagged `account`. The IRS wash-sale window is per
  // TAXPAYER: on 2026-07-29 the owner sold NVDA at a loss in the margin account, and on 2026-08-11
  // the agentic executor — whose ledger only read ••••3900's (empty) trade history — bought NVDA back
  // inside the window, partially disallowing the loss. IRA losses aren't deductible, so only these two
  // accounts feed the ledger.
  //
  // PREFERRED SOURCE (v98): REAL closing trades per account — get_pnl_trade_history responses, each
  // complete history replaces its account’s holds. A partial one can add losses but never clear holds.
  //
  // FALLBACK (agentic portion only): the original inference — diff prior→fresh positions and call a
  // holding "reduced while underwater" a realized loss, dated today. Kept for the Railway producer
  // (robin_stocks has no per-trade realized feed), but it is DEMONSTRABLY unsound and must never win
  // over real trades: any run whose agentic fetch returned the wrong account's positions makes the next
  // CORRECT fetch look like a mass liquidation. That is not hypothetical — it booked five losses on
  // 2026-08-03 (LLY/NVDA/TSM/CIFR/IREN) for an account that had no closing trades that week and had
  // never held three of those names, and NVDA was then wash-sale blocked out of a real buy for 30 days
  // off it. Hence: when real trades are available they REPLACE that portion (including stale inferred
  // entries). There is NO inference for the margin book — its positions aren't even fetched per-lot.
  if (data.agentic) {
    const day = new Date(data.generatedAt).toISOString().slice(0, 10);
    const cutoff = (() => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 31); return d.toISOString().slice(0, 10); })();
    const priorLedger = ((prior && prior.agentic && prior.agentic.recentLosses) || []).filter((e) => e && e.date && e.date >= cutoff);
    // Legacy entries predate the account tag and were always agentic-sourced.
    const priorOf = (acct) => priorLedger.filter((e) => (e.account || 'agentic') === acct);

    // Agentic portion — trades file wins; else carry forward; else (Railway, never-trades ledgers) infer.
    let agLosses, agReal;
    const agRawHistory = tradesSidecar(/^agentic-trades\.json$/);
    const agTrades = coveredTradeHistory(agRawHistory,'3900',data.generatedAt);
    if (agTrades) {
      agLosses = lossesFromTrades(agTrades, { asOf: data.generatedAt, days: 31, account: 'agentic' });
      agReal = true;
      const dropped = priorOf('agentic').filter((e) => !agLosses.some((r) => r.sym === e.sym && r.date === e.date));
      if (dropped.length) console.log(`agentic wash-sale ledger: dropped ${dropped.length} INFERRED entr(ies) with no matching closing trade — ${dropped.map((e) => e.sym + '@' + e.date).join(' ')}`);
      console.log(`agentic wash-sale ledger: ${agLosses.length} real realized loss(es) in the last 31d${agLosses.length ? ' — ' + agLosses.map((e) => e.sym).join(' ') : ''} (broker trade history)`);
    } else {
      agLosses = retainObservedLosses(priorOf('agentic'), agRawHistory, { asOf: data.generatedAt, days: 31, account: 'agentic' });
      // Never mix sources: once a run has built the ledger from real closing trades, a later run that
      // merely lacks the trade file carries it forward and expires it — it does NOT layer inferences
      // back on top (that mixing is precisely what produced the phantom 2026-08-03 entries).
      agReal = prior?.agentic?.lossSource === 'trades' || agLosses.some(e => Number.isFinite(e.realized));
      if (!agReal && !filesMatching(/^agentic-trades\.json$/).length && apFile && Array.isArray(prior?.agentic?.positions)) {
        const nowQty = Object.fromEntries((data.agentic.positions || []).map((p) => [p.symbol, p.qty || 0]));
        for (const pp of prior.agentic.positions) {
          if (!pp || !pp.symbol || !(pp.qty > 0)) continue;
          const underwater = pp.px != null && pp.avgCost != null && pp.px < pp.avgCost;
          const reduced = (nowQty[pp.symbol] || 0) < pp.qty - 1e-6;   // fully exited or partially trimmed
          if (underwater && reduced && !agLosses.some((e) => e.sym === pp.symbol && e.date === day))
            agLosses.push({ sym: pp.symbol, date: day, avgCost: pp.avgCost, exitPx: pp.px, account: 'agentic' });
        }
      }
      console.warn(`agentic wash-sale ledger: incomplete history, guarding ${agLosses.length} loss(es)`);
    }

    // Margin-book portion — trades file wins, else carry forward. No inference fallback, ever.
    let mainLosses;
    const mainRawHistory = tradesSidecar(/^main-trades\.json$/);
    const mainTrades = coveredTradeHistory(mainRawHistory,'0741',data.generatedAt);
    // Match contract-reconciled expiries on both full and incomplete reads.
    const freshOptions = filesMatching(/^options\.json$/)[0];
    let mainOptionHistory = prior?.options?.incomeHistory;
    if (freshOptions) try { mainOptionHistory = readJSON(freshOptions)?.incomeHistory; } catch { /* retain prior */ }
    if (mainTrades) {
      mainLosses = lossesFromTrades(mainTrades, { asOf: data.generatedAt, days: 31, account: 'main', optionHistory: mainOptionHistory });
      console.log(`cross-account wash ledger: ${mainLosses.length} margin-book realized loss(es) in the last 31d${mainLosses.length ? ' — ' + mainLosses.map((e) => e.sym).join(' ') : ''}`);
    } else {
      mainLosses = retainObservedLosses(priorOf('main'), mainRawHistory, { asOf: data.generatedAt, days: 31, account: 'main', optionHistory: mainOptionHistory });
      console.warn(`cross-account wash ledger: incomplete margin-book history, guarding ${mainLosses.length} loss(es)`);
    }

    // Keep the entire active window. A size cap could omit a still-guarded name.
    data.agentic.recentLosses = [...agLosses, ...mainLosses]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    data.agentic.lossCoverage = {main: !!mainTrades, agentic: !!agTrades};
    data.agentic.lossSource = agReal ? 'trades' : 'inferred';   // describes the AGENTIC portion (main is always trades or carried-trades)
  }
  if (agenticTarget) {
    if (!data.agentic) data.agentic = { asOf: data.generatedAt, cash: 0, buyingPower: 0, equity: 0, positions: [] };
    data.agentic.target = agenticTarget;
    console.log(`agentic target: ${(agenticTarget.names || []).length} names (asOf ${agenticTarget.asOf})`);
  }
  // ── In-flight rebalance ticket (v96). producer/agentic-pending.json is the COMMITTED two-leg,
  // the ticket the executor drives (see agentic-pending.mjs for the state machine). Attach it
  // whenever it's live so the Agentic card can show "rebalance in flight" instead of a stale drift
  // table; done/aborted tickets are omitted (the card has nothing to say about finished ones).
  if (data.agentic) {
    try {
      const pf = join(__dirname, 'agentic-pending.json');
      if (existsSync(pf)) {
        const ticket = readJSON(pf);
        if (ticket && ticket.status && !['done', 'aborted'].includes(ticket.status)) {
          data.agentic.pending = ticket;
          console.log(`agentic pending ticket: ${ticket.id} · ${ticket.status} · turnover ${fmtMoney(ticket.turnover || 0)}`);
        }
        // Terminal tickets intentionally do not enter "pending". Preserve only their
        // dated lifecycle for the read-only Activity timeline (not proof of broker fills).
        if (ticket && ['done', 'aborted', 'cancelled', 'rejected'].includes(ticket.status)) {
          data.agentic.lastTicket = {
            id: typeof ticket.id === 'string' ? ticket.id : null,
            status: ticket.status,
            created: ticket.created || null,
            completedAt: ticket.completedAt || ticket.doneAt || null,
            autoEligible: ticket.autoEligible === true,
            history: (Array.isArray(ticket.history) ? ticket.history : [])
              .filter(h => h && typeof h.to === 'string' && typeof h.at === 'string' && Number.isFinite(Date.parse(h.at)))
              .slice(-12).map(h => ({ at: h.at, to: h.to }))
          };
        }
        // BLOCKED SELLS ride OUTSIDE `pending` (v126), because the line above deliberately omits a
        // done/aborted ticket — and a FINISHED ticket is exactly when this matters most. On 2026-08-25
        // the ticket reached `done` (its buys filled) while both exits sat blocked by the min-hold; had
        // these hitched to `pending` they'd have been dropped at that instant and the owner would still
        // have had no explanation on the phone. `pending` keeps its "in flight" meaning; this is a
        // separate, small block the Plan tab reads on its own.
        //
        // SELF-EXPIRING by `until` rather than by ticket age: a block is worth showing only while it is
        // still IN FORCE. Once the unlock date passes the guard has released and the next plan emits the
        // real sell, so a stale row would claim a trade is held when it is simply queued.
        const et = etDate();
        const live = (ticket && Array.isArray(ticket.blockedSells) ? ticket.blockedSells : [])
          .filter((b) => b && b.sym && (!b.until || String(b.until).slice(0, 10) > et));
        if (live.length) {
          data.agentic.blockedSells = { ticket: ticket.id || null, created: ticket.created || null, status: ticket.status || null, items: live };
          console.log(`agentic blocked sells: ${live.map((b) => `${b.sym} (${b.blocked}→${b.until || '?'})`).join(', ')}`);
        }
      }
    } catch { /* unreadable ticket never breaks a build */ }
  }
  // ── Rebalance decision ledger (data.agentic.decisions). The committed producer/agentic-decisions.json is
  // the owner-confirmed log of each deploy/rebalance; grade every entry against THIS run's live quotes (+ vs
  // SPY when spyAt was recorded) so the consumer's "Rebalance Log" card can show whether each call worked.
  // Carry-forward like target when the file is absent (it's committed, so normally present).
  if (data.agentic) {
    let decisions = null;
    try { const df = join(__dirname, 'agentic-decisions.json'); if (existsSync(df)) decisions = readJSON(df); } catch { decisions = null; }
    // 2026-11-04: an executor pass on 2026-10-14 rewrote this file as a BARE ARRAY instead of
    // {decisions:[…]}. The check below then failed silently every run and the snapshot carried the
    // Oct 14 log forward for three weeks — the Rebalance Log froze at Oct 8 while ~40 trades went
    // unlisted. Accept both shapes; warn so a writer that drops the wrapper is visible in the run log.
    if (Array.isArray(decisions)) { console.warn('⚠️  agentic-decisions.json is a bare array — expected {decisions:[…]}; reading it anyway'); decisions = { decisions }; }
    const asOfDay = new Date(data.generatedAt).toISOString().slice(0, 10);
    if (decisions && Array.isArray(decisions.decisions) && decisions.decisions.length) {
      const priorAgLog = (prior && prior.agentic && prior.agentic.decisions && prior.agentic.decisions.decisions) || [];
      const graded = applyMarks(gradeDecisions(decisions.decisions, quotes, asOfDay), priorAgLog, asOfDay, { histDay: hist.day });
      data.agentic.decisions = graded;
      warnIfLogShrank('agentic', priorAgLog.length, graded.decisions.length);
      logMarks('agentic', graded);
      console.log(`agentic decisions: ${graded.stats.total} logged · ${graded.stats.resolved} resolved (${graded.stats.ahead} ahead)${graded.stats.avgAlpha != null ? ` · avg alpha ${graded.stats.avgAlpha}%` : ''}`);
      // Sleeve attribution (v121) — which research sleeve is actually earning its keep. Thin sleeves are
      // labelled rather than hidden, so a small-n figure is never mistaken for a finding.
      const sv = Object.entries(graded.sleeves || {}).sort((a, b) => (b[1].alphaPct ?? -99) - (a[1].alphaPct ?? -99));
      if (sv.length) console.log(`agentic sleeves: ${sv.map(([k, v]) => `${k} ${v.alphaPct != null ? `${v.alphaPct > 0 ? '+' : ''}${v.alphaPct}pp α` : 'n/a'} (n=${v.n}${v.thin ? ', thin' : ''})`).join(' · ')}`);
    } else if (prior && prior.agentic && prior.agentic.decisions) {
      data.agentic.decisions = prior.agentic.decisions;
    }
  }

  // ── Self-directed rebalance log (data.main.decisions) ─────────────────────────────────────────
  // The same card, the same grader, the same SPY alpha — but this account has no executor to append a
  // ledger at confirm time, so the decisions are DERIVED from its real filled orders (see
  // maindecisions.mjs for why orders and never a position diff, and why the date is the ET FILL).
  // The log accumulates in the SNAPSHOT because raw/ is wiped every run and the fetch only covers a
  // recent window — the ivHistory / congressional-ledger pattern.
  if (data.main) {
    const asOfDay = new Date(data.generatedAt).toISOString().slice(0, 10);
    const priorLog = (prior && prior.main && prior.main.decisions && Array.isArray(prior.main.decisions.decisions))
      ? prior.main.decisions.decisions : [];
    const ordersFile = filesMatching(/^main-orders\.json$/)[0];
    const orderPages = filesMatching(/^main-orders-page-\d+\.json$/).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const incrementalFile = filesMatching(/^main-orders-incremental\.json$/)[0];
    let incremental = null;
    let ordersPayload = null;
    try {
      if (incrementalFile) {
        incremental = deriveIncrementalOrders(readBrokerPages(RAWDIR,basename(incrementalFile)), { prior: priorLog,
          spyCloses: spyClosesFrom((hist.day && hist.day.SPY) || []), asOfDay });
        ordersPayload = {};
      } else if (orderPages.length) ordersPayload = mergeOrderPages(orderPages.map(readJSON), shiftDay(asOfDay, -FETCH_DAYS));
      else if (ordersFile) ordersPayload = readJSON(ordersFile);
    } catch (error) {
      console.warn(`self-directed decisions: invalid order pages; preserving prior history. ${error.message}`);
    }
    // Owner annotation (optional, committed): the manual half of "same process" — it can give a
    // derived day a real rationale, never invent a day the broker has no orders for.
    let owned = [];
    try { const of = join(__dirname, 'main-decisions.json'); if (existsSync(of)) { const j = readJSON(of); if (Array.isArray(j.decisions)) owned = j.decisions; } } catch { owned = []; }
    let ledger;
    if (ordersPayload) {
      const spyCloses = spyClosesFrom((hist.day && hist.day.SPY) || []);
      // deriveLog owns the pagination rule: get_equity_orders caps its page, so the sweep window is
      // taken from what the payload actually covers — a fixed one would delete real history whenever
      // the fetch came back short. See maindecisions.mjs.
      // `prior` arms deriveLog's short-payload guard: an untruncated page cannot prove it reached
      // back to sinceDay, so the prior log is what reveals a narrowed fetch (by the history the
      // sweep would orphan) before it is deleted rather than after.
      const r = incremental || deriveLog(ordersPayload, { spyCloses, sinceDay: shiftDay(asOfDay, -FETCH_DAYS), prior: priorLog });
      if (r.warning) console.warn(`⚠️  self-directed decisions: ${r.warning}`);
      const orderStatus = incremental ? r.status : (r.warning || r.truncated || !r.coveredFrom ? 'partial' : 'fetched');
      if (orderStatus === 'partial') console.warn('REFRESH_PARTIAL: order-history coverage is incomplete; prior uncovered history is preserved.');
      data.main.orderHistoryRefresh = { status: orderStatus,
        attemptedAt: data.generatedAt, pages: orderPages.length || 1, orders: r.orders,
        coveredFrom: r.coveredFrom, warning: r.warning || null,
        requestedFrom: r.requestedFrom || shiftDay(asOfDay, -FETCH_DAYS),
        historicalCoverage: incremental ? 'retained-not-reconciled' : orderStatus,
        lastIncrementalAt: orderStatus === 'incremental' ? data.generatedAt : prior?.main?.orderHistoryRefresh?.lastIncrementalAt || null };
      ledger = mergeDecisions(r.decisions, priorLog, { windowFrom: r.windowFrom, committed: owned, asOf: asOfDay });
      const noSpy = ledger.filter((d) => d.spyAt == null).length;
      console.log(`self-directed decisions: ${r.decisions.length} trading day(s) derived from ${r.orders} filled order(s)${r.truncated ? ` · page truncated, sweeping only from ${r.windowFrom}` : ''} · ${ledger.length} in the log${noSpy ? ` · ${noSpy} without a SPY close (graded on absolute return)` : ''}`);
    } else {
      // No fetch this run ⇒ derive NOTHING and sweep nothing, or a missing file would erase the log.
      ledger = mergeDecisions([], priorLog, { committed: owned, asOf: asOfDay });
      data.main.orderHistoryRefresh = { status: 'carried-forward', attemptedAt: data.generatedAt,
        pages: 0, orders: null, coveredFrom: prior?.main?.orderHistoryRefresh?.coveredFrom || null };
      console.warn('REFRESH_PARTIAL: self-directed order history was not refreshed; portfolio updates can still publish.');
      if (priorLog.length) console.log(`self-directed decisions: no main-orders.json this run — carrying ${ledger.length} record(s) forward`);
      else console.warn('self-directed decisions: no main-orders.json and nothing carried — the Rebalance Log will render empty (PRODUCER.md step 2).');
    }
    if (ledger.length) {
      const graded = applyMarks(gradeDecisions(ledger, quotes, asOfDay), priorLog, asOfDay, { histDay: hist.day });
      data.main.decisions = graded;
      warnIfLogShrank('self-directed', priorLog.length, graded.decisions.length);
      logMarks('self-directed', graded);
      console.log(`self-directed log: ${graded.stats.total} logged · ${graded.stats.resolved} resolved (${graded.stats.ahead} ahead)${graded.stats.avgAlpha != null ? ` · avg alpha ${graded.stats.avgAlpha}pp vs SPY` : ''}`);
    }
  }
}
// v260: ••••0741 open sell orders (raw/main-open-orders.json, EVERY-RUN) for the Apex morning ticket's "Placed"
// marks. Never carried forward: a stale order list could hide a to-do, so a run without the file publishes null
// and the ticket shows every row.
if (data.main) {
  const f = filesMatching(/^main-open-orders\.json$/)[0];
  let open = null;
  try { if (f) open = summarizeOpenOrders(readBrokerPages(RAWDIR,basename(f)), data.generatedAt); } catch (error) { console.warn(`open orders: unreadable (${error.message}); ticket shows every row.`); }
  data.main.openOrders = open;
  console.log(open ? `open orders: ${Object.keys(open.bySym).length} symbol(s) with a resting sell` : 'open orders: not fetched this run (ticket shows every row)');
}
// v267: ••••0741 BUY orders (open + recently filled; the same two raw files, no new fetch) for the ticket's buy rows.
// Never carried forward, same reason as openOrders: a stale list could hide a to-do.
if (data.main) {
  let buys = null;
  try {
    const fo = filesMatching(/^main-open-orders\.json$/)[0], ff = filesMatching(/^main-orders-incremental\.json$/)[0];
    buys = summarizeBuyOrders(fo ? readBrokerPages(RAWDIR,basename(fo)) : null, ff ? readBrokerPages(RAWDIR,basename(ff)) : null, data.generatedAt);
  } catch (error) { console.warn(`placed buys: unreadable (${error.message}); ticket shows every buy.`); }
  data.main.placedBuys = buys;
  console.log(buys ? `placed buys: ${Object.keys(buys.bySym).length} symbol(s) with a buy order open or filled` : 'placed buys: no order files this run (ticket shows every buy)');
}
// Flow & Positioning signals (producer/raw/flow/<SYM>.json, written by flow-fetch.mjs — analyst revision
// momentum, insider Form 4 clusters, earnings-surprise drift; each already scored by flow.mjs). Merged
// PER SYMBOL over the prior snapshot, exactly like quotes: flow-fetch runs once/day and covers the held
// book, so on light runs (and for any name whose providers were briefly unusable) the prior read carries
// forward rather than the name dropping out of the card. DISPLAY-ONLY — nothing here touches
// agentic-target.json until the sleeve weight is switched on (PROPOSAL-flow-signals.md Phase 4).
{
  // ── Provider fetch-day stamps (data.fetchDays) ────────────────────────────────────────────────
  // The once/day gates in av-fetch.mjs / extfund-fetch.mjs USED to key off a `.fetched` marker inside
  // producer/raw/ — which is gitignored and empty on every scheduled run, so the gate never tripped and
  // both re-spent their full call budget on all ~13 runs of the day. Any once/day gating has to derive
  // from the COMMITTED snapshot (the standing rule in CLAUDE.md), so this records the ET day each
  // provider last actually landed data, and CARRIES IT FORWARD on runs where it didn't run — otherwise
  // the very act of skipping would clear the stamp and trigger a re-fetch on the next run.
  // (The flow layer keys off `data.flow.asOf`, which is part of the payload the card renders anyway.)
  {
    /* ET, NOT UTC. `fetchgate.fetchedToday(key, todayET)` compares this stamp for EQUALITY against a
       date every fetcher computes in ET (av-fetch/extfund-fetch via Intl, flow-fetch via etDate), so a
       UTC stamp and an ET gate disagree for the four hours a night when the two dates differ — and the
       failure is SILENT AND INVERTED: a build landing at, say, 01:00 UTC stamps TOMORROW's ET date, so
       the next morning's fetcher sees "already fetched today" and SKIPS a whole day of provider data.
       That is the same class of bug as the raw/-marker gate this stamp replaced, pointed the other way:
       that one over-spent the budget, this one silently starves it. Latent rather than historical —
       preflight SKIPs once the day's close is captured, so no scheduled build has ever landed in that
       window — but that is preflight's behavior protecting it, not anything structural here. */
    const day = etDate(new Date(data.generatedAt));
    const priorDays = (prior && prior.fetchDays) || {};
    const fetchDays = { ...priorDays };
    if (avCount > 0) fetchDays.av = day;
    if (extSeen > 0) fetchDays.extfund = day;   // ext RAN today, even if every name it covered already had an overview
    if (Object.keys(fetchDays).length) data.fetchDays = fetchDays;
  }

  // ── data.vix (v121) — the regime input for deployment pacing ──────────────────────────────────
  // VIX is already recorded (the Markets tab's Macro Signals read it straight out of `recorded`), but
  // only the CONSUMER could parse it, so the producer-side deploy planner had no way to see the tape.
  // Surfacing it as a small top-level block lets agentic-deploy pace deployment by regime without the
  // exec gate having to re-implement the AV response parsing. ADDITIVE — nothing keys on it, so the
  // replay contract and validate.mjs are untouched. Carried forward like every other block, and simply
  // absent when unparseable, which the planner treats as 'calm' (fails open to today's behaviour).
  {
    const parseAVLite = (v) => {           // mirrors index.html's parseAV coalescing order
      if (!v) return null;
      if (v.structuredContent) return v.structuredContent;
      if (Array.isArray(v.content) && v.content[0] && v.content[0].text) { try { return JSON.parse(v.content[0].text); } catch { return null; } }
      if (typeof v.result === 'string') { try { return JSON.parse(v.result); } catch { return null; } }
      return v;
    };
    let vix = null;
    try {
      const d = parseAVLite(recorded[avKey('INDEX_DATA', { symbol: 'VIX', interval: 'daily' })]);
      const arr = d && (d.data || (Array.isArray(d) ? d : null));
      if (Array.isArray(arr) && arr.length) {
        const v = parseFloat(arr[0].close ?? arr[0].Close ?? arr[0]['4. close'] ?? 0);
        if (Number.isFinite(v) && v > 0) vix = { v: +v.toFixed(2), asOf: arr[0].date || arr[0].Date || new Date(data.generatedAt).toISOString().slice(0, 10) };
      }
    } catch { /* unparseable → carry forward / absent */ }
    const carried = prior && prior.vix;
    if (vix) data.vix = vix;
    else if (carried) data.vix = carried;
  }

  const flowDir = join(RAWDIR, 'flow');
  const flowDay = etDate(new Date(data.generatedAt));   // ET for the same reason as fetchDays above — flow-fetch gates on this with etDate()
  const symbols = (prior && prior.flow && prior.flow.symbols) ? { ...prior.flow.symbols } : {};
  let fresh = 0;
  if (archiveReplay && existsSync(flowDir)) {
    for (const f of readdirSync(flowDir).filter((x) => x.endsWith('.json') && !x.startsWith('_') && !x.startsWith('.'))) {
      try {
        const read = readJSON(join(flowDir, f));
        if (read && read.sym) { symbols[read.sym] = read; fresh++; }
      } catch { /* a corrupt sidecar keeps the carried-forward read */ }
    }
  }
  // Congressional disclosure ledger. The FMP tier serves only the ~50 newest rows market-wide per poll
  // and raw/ is wiped every scheduled run, so the ledger has to ACCUMULATE in the snapshot — this is the
  // ivHistory/equityHistory pattern, not a re-derivable projection. mergeEvents de-duplicates, so the
  // same trade re-served by tomorrow's rolling window can't inflate a cluster.
  let polEvents = (prior && prior.flow && Array.isArray(prior.flow.polEvents)) ? prior.flow.polEvents : [];
  let polClusters = (prior && prior.flow && prior.flow.polClusters) || {};
  const polFile = join(flowDir, '_polflow.json');
  if (archiveReplay && existsSync(polFile)) {
    try {
      const freshPol = (readJSON(polFile) || {}).events || [];
      const before = polEvents.length;
      polEvents = mergeEvents(polEvents, freshPol, { asOf: flowDay });
      polClusters = detectClusters(polEvents, { asOf: flowDay });
      const added = polEvents.length - before;
      console.log(`congressional ledger: ${polEvents.length} events (+${added > 0 ? added : 0} new of ${freshPol.length} polled) · ${Object.keys(polClusters).length} cluster(s) — zero score weight by design`);
    } catch { /* a corrupt sidecar keeps the accumulated ledger */ }
  } else if (polEvents.length) {
    polEvents = mergeEvents(polEvents, [], { asOf: flowDay });   // still age out stale events
    polClusters = detectClusters(polEvents, { asOf: flowDay });
  }

  if (Object.keys(symbols).length || polEvents.length) {
    data.flow = { asOf: fresh ? flowDay : ((prior && prior.flow && prior.flow.asOf) || flowDay), symbols };
    if (polEvents.length) { data.flow.polEvents = polEvents; data.flow.polClusters = polClusters; }
    // Smart Money scorecard (v175): carried-forward trade marks + per-person board. Marks only move on
    // a run that has today's _marks.json; otherwise the prior ledger carries forward unchanged.
    try {
      const priorPerf = (prior && prior.flow && prior.flow.perf) || null;
      const marksFile = join(flowDir, '_marks.json');
      const marks = archiveReplay && existsSync(marksFile) ? readJSON(marksFile) : null;
      let perf = priorPerf;
      if (marks && marks.quotes) perf = updatePerf(priorPerf, data.flow, marks.quotes, { asOf: marks.asOf || flowDay });
      if (perf && Array.isArray(perf.trades) && perf.trades.length) {
        data.flow.perf = { ...perf, trades: perf.trades.map((t) => ({ ...t, res: tradeResult(t) })) };
        data.flow.scoreboard = scoreboard(perf);
        if (marks && marks.quotes) console.log(`smart-money scorecard: ${perf.trades.length} trades tracked · ${perf.trades.filter((t) => t.entry != null).length} marked · ${data.flow.scoreboard.filter((b) => b.enough).length} people with enough history`);
      }
    } catch (e) { console.warn(`smart-money scorecard skipped: ${e.message}`); }
    const scored = Object.values(symbols).filter((s) => s && s.flow).length;
    const clusters = Object.values(symbols).filter((s) => s && s.insider && s.insider.cluster).length;
    console.log(`flow signals: ${Object.keys(symbols).length} symbols (${fresh} fresh this run) · ${scored} with a composite · ${clusters} insider cluster(s)`);
    if (Object.keys(symbols).length && !fresh) console.warn('flow signals: none fetched this run — carrying the prior read forward');
  }
}

function fmtMoney(n) { return '$' + (Math.round(n * 100) / 100).toLocaleString('en-US'); }
// Daily Picks (Robinhood scanner → scored in picks-build.mjs). Embedded as data.picks; the
// dashboard reads it directly. Fresh when built this run, else carried from the prior snapshot.
const picksFile = filesMatching(/^picks\.json$/)[0];
if (picksFile) {
  try { data.picks = readJSON(picksFile); }
  catch { data.picks = prior?.picks; console.warn('picks.json unreadable — retaining prior coverage.'); }
}
else if (prior && prior.picks) data.picks = prior.picks;

// Pick track-record ledger (data.picks.history). When a FRESH scan is built (new date), archive the
// OUTGOING (prior) top picks with their entry/target/stop so the consumer can grade them against
// subsequent prices (closing-basis: hit TP1/TP2, stopped, or still open) and show a real hit-rate.
// Carried forward unchanged on light runs; capped to the most recent 40 dated entries.
if (data.picks) {
  let history = (prior && prior.picks && Array.isArray(prior.picks.history)) ? prior.picks.history.slice() : [];
  const pp = prior && prior.picks;
  const replaced = picksFile && pp && Array.isArray(pp.picks) && pp.picks.length && pp.ts && pp.ts !== data.picks.ts;
  if (replaced && !history.some((h) => h.ts === pp.ts)) {
    const entryRef = (p) => { const m = /([\d.]+)/.exec(String(p.entry || '')); return m ? +m[1] : p.basePrice; };
    history.unshift({
      ts: pp.ts, date: pp.date,
      picks: pp.picks.map((p) => ({
        ticker: p.ticker, basePrice: p.basePrice, entry: p.entry, entryRef: entryRef(p),
        tp1: p.tp1 && p.tp1.price, tp2: p.tp2 && p.tp2.price, sl: p.sl && p.sl.price,
        composite: p.composite, signal: p.signal,
      })),
    });
    history = history.slice(0, 40);
  }
  data.picks.history = history;

  // ── Track record: GRADE the archived picks here, and FREEZE each outcome (pickgrade.mjs) ──────
  // This used to be done entirely on the phone, walking data.hist.day live on every load. That
  // series goes STALE PER SYMBOL — the producer only bar-fetches its current rotation, so a pick's
  // series freezes within days of the scan that named it — and the client-side grader read a series
  // that merely stopped as "still open". Live on 2026-09-08: 12 of 44 episodes were graded over ZERO
  // bars and the card reported 0% hit rate · 0W·2L · 42 open, which was a statement about the price
  // history and not about the picks. Grading here lets a resolved outcome be STAMPED ONCE into the
  // snapshot (the v129 frozen-marks rule), so the record no longer depends on the bars staying fresh
  // — and `universe` is then the small, SELF-DRAINING set of symbols still needing prices, which is
  // what PRODUCER.md step 2 feeds back into the fetch.
  try {
    const asOfET = etDate(new Date(data.generatedAt || Date.now()));
    const priorGrades = prior && prior.picks && prior.picks.grades;
    const graded = gradeAll(history, hist.day || {}, { asOf: asOfET, prior: priorGrades });
    graded.universe = gradingUniverse(history, { asOf: asOfET, grades: graded });
    data.picks.grades = graded;
    const st = graded.stats;
    // Dec 9 2026 — public coverage marker (counts only) for the snapshot commit subject: the snapshot is
    // encrypted, so this is how a run proves from GitHub whether grading recovered. `was` = the prior snapshot.
    try {
      const was = priorGrades && Array.isArray(priorGrades.episodes) ? gradeStats(priorGrades.episodes) : null;
      writeFileSync(join(RAWDIR, 'picks-grades-marker.json'), JSON.stringify({ marker: gradingMarker(st, was) }));
    } catch (e) { console.warn('picks: coverage marker not written —', e.message); }
    console.log(`picks track record: ${st.n} episode(s) — graded ${st.graded}/${st.n} (${st.pending} pending · ${st.stale} stale · ${st.missing} missing) — ${st.wins}W ${st.losses}L · ${st.open} open · ` +
      `${st.expired} expired · ${st.unmeasured} unmeasured` +
      (st.hitRate == null ? ' · hit rate n/a' : ` · hit rate ${st.hitRate}%`));
    if (st.unmeasured) {
      // Loud on purpose: an unmeasured episode is one whose prices we stopped receiving, and the
      // ONLY fix is upstream — the fetch step must quote/bar these names (PRODUCER.md step 2).
      console.warn(`⚠️  picks: ${st.unmeasured} episode(s) cannot be graded — price history does not reach. ` +
        `Refresh needed for: ${graded.universe.join(',') || '(none in window)'}`);
    }
  } catch (e) {
    console.warn('⚠️  picks: track-record grading failed — carrying the prior grades forward:', e.message);
    if (prior && prior.picks && prior.picks.grades) data.picks.grades = prior.picks.grades;
  }
}
// Options page (your positions/pending + directional ideas). Embedded as data.options.
const optionsFile = filesMatching(/^options\.json$/)[0];
let loadedOptions = false;
if (optionsFile) {
  try { data.options = readJSON(optionsFile); loadedOptions = true; }
  catch { data.options = prior?.options; console.warn('options.json unreadable — retaining prior coverage.'); }
}
else if (prior && prior.options) data.options = prior.options;

// IV RANK: maintain a rolling per-symbol implied-vol history (the only options state that must
// survive the producer's fresh-clone runs — options-build can't see the prior snapshot, build-data
// can). Append today's observed IVs (one point per UTC day, latest wins), cap to ~1y of points, and
// derive IV rank = where today's IV sits in its trailing min/max range (0 = cheapest, 100 = richest).
// Then decorate every position/pending/idea with `ivRank` so the consumer can flag cheap vs. rich
// options without re-deriving it. Skipped cleanly when options were merely carried forward.
if (data.options && loadedOptions) {
  const today = data.generatedAt.slice(0, 10);
  const histPrev = (prior && prior.options && prior.options.ivHistory) || {};
  const ivHistory = {};
  for (const sym of Object.keys(histPrev)) ivHistory[sym] = histPrev[sym].slice();
  const observed = data.options.ivObserved || {};
  for (const [sym, iv] of Object.entries(observed)) {
    if (!(iv > 0)) continue;
    const series = (ivHistory[sym] = ivHistory[sym] || []);
    if (series.length && series[series.length - 1].d === today) series[series.length - 1].v = iv;
    else series.push({ d: today, v: iv });
    if (series.length > 260) ivHistory[sym] = series.slice(-260);
  }
  const ivRank = {};
  for (const [sym, series] of Object.entries(ivHistory)) {
    // Require a current reading and 60 observed days. Retain short histories without scoring them.
    if (!Array.isArray(series) || !(observed[sym] > 0)) continue;
    const distinct = new Map(series.filter(p => p && Number.isFinite(p.v) && p.v > 0 && /^\d{4}-\d\d-\d\d$/.test(p.d)).map(p => [p.d,p.v]));
    if (distinct.size < 60) continue;
    const vals = [...distinct.values()].slice(-260);
    const lo = Math.min(...vals), hi = Math.max(...vals), cur = vals[vals.length - 1];
    if (hi > lo) ivRank[sym] = Math.round(((cur - lo) / (hi - lo)) * 100);
  }
  data.options.ivHistory = ivHistory;
  data.options.ivRank = ivRank;
  const decorate = (a) => { if (a && a.underlying && ivRank[a.underlying] != null) a.ivRank = ivRank[a.underlying]; };
  (data.options.positions || []).forEach(decorate);
  (data.options.pending || []).forEach(decorate);
  if (data.options.ideas && Array.isArray(data.options.ideas.ideas)) data.options.ideas.ideas.forEach(decorate);
}

// Realized P&L for the Income & Tax widget — PER ACCOUNT (v98).
//
// This used to be a single owner-maintained figure typed in from Robinhood's tax center
// (producer/realized.json), which meant it (a) froze at whatever was last typed, since it is carried
// forward on every run, and (b) described the MARGIN book only — the agentic ••••3900 account's
// realized gains appeared nowhere in the dashboard. The connector's get_realized_pnl endpoint gives
// the real numbers per account per asset class, so the producer now fetches them (PRODUCER.md step 2,
// realized-* rows) and this assembles data.realized:
//
//   { year, asOf, source:'robinhood', approx:false, accounts:{ main:{…}, agentic:{…} },
//     equity, options, total, premiumYTD }
//
// Top-level equity/options/total are ALL-ACCOUNT sums (so an older cached consumer that only knows
// the flat shape shows a correct combined figure rather than a margin-only one); `accounts` carries
// the per-account split the Income & Tax card renders.
//
// PRECEDENCE: fresh broker fetch → committed producer/realized.json (owner override / the fallback
// for the Railway producer, whose robin_stocks path has no realized endpoint) → prior snapshot.
{
  const rawPnl = (name) => { const f = filesMatching(new RegExp(`^${name}\\.json$`))[0]; try { return f ? readJSON(f) : null; } catch { return null; } };
  const mainEq = rawPnl('realized-main'), mainOpt = rawPnl('realized-main-opt');
  const agEq = rawPnl('realized-agentic'), agOpt = rawPnl('realized-agentic-opt');
  const year = String(new Date(data.generatedAt).getUTCFullYear()) + ' YTD';
  if (mainEq || agEq) {
    const accounts = {};
    if (mainEq || mainOpt) accounts.main = accountRealized({ equity: mainEq, options: mainOpt, label: 'Individual margin', mask: '••••0741' });
    if (agEq || agOpt) accounts.agentic = accountRealized({ equity: agEq, options: agOpt, label: 'Agentic', mask: '••••3900' });
    data.realized = buildRealized({ accounts, year, asOf: data.generatedAt });
    console.log(`realized: ${Object.entries(accounts).map(([k, a]) => `${k} ${fmtMoney(a.total)}`).join(' · ')} → total ${fmtMoney(data.realized.total)} (broker-reported)`);
  } else {
    const realizedFile = join(__dirname, 'realized.json');
    if (existsSync(realizedFile)) {
      const r = readJSON(realizedFile);
      if (r && r.total == null) r.total = (r.equity || 0) + (r.options || 0);
      data.realized = r;
    } else if (prior && prior.realized) {
      // No fresh figure this run — carry forward the prior snapshot's realized (already decrypted in
      // loadPrior) so the tile persists across the routine's fresh-clone runs.
      data.realized = prior.realized;
    }
  }
}
// Prediction markets (event contracts) — a SEPARATE line item, never folded into `total`.
//
// get_realized_pnl is per ASSET CLASS (equity/option) and does not cover them, so a settled bet is
// absent from every realized figure on the dashboard — the 2026-08-30 Scottie win landed
// nowhere. get_pnl_trade_history does report them, so the ledger is accumulated in the snapshot
// (mergeEventTrades — raw/ is wiped every run and the fetch is a rolling 3-month window).
//
// It stays OUT of `data.realized.total` and out of `accounts` on purpose: those are broker-reported
// per-account figures, and mixing a snapshot-accumulated ledger into them would desync the split from
// the totals — the exact failure the options-override guard above exists to prevent. The consumer
// renders it as its own row.
{
  const pm = mergeEventTrades(
    (prior && prior.realized && prior.realized.predictionMarket) || null,
    tradesSidecar(/^main-trades\.json$/),
    { asOf: data.generatedAt },
  );
  if (pm && (pm.count || (pm.trades && pm.trades.length))) {
    data.realized = data.realized || { year: pm.year, asOf: data.generatedAt, approx: true };
    data.realized.predictionMarket = pm;
    console.log(`prediction markets: ${fmtMoney(pm.ytd)} realized YTD across ${pm.count} settlement${pm.count === 1 ? '' : 's'} (separate line item — not in realized total)`);
  }
}

// Legacy options snapshots may supply realizedYTD; v158 emits null and uses broker realized.
// Recorded premium-collected (YTD) comes from options.json every run. The
// PREMIUM figure is always worth carrying (it's the cash banked selling calls/puts, which the tile
// shows separately), but the realized OVERRIDE only applies to owner/carry-forward sourced figures —
// a broker-reported block already has the real per-account options realized and must not be
// clobbered by the options-book estimate, which would desync accounts.* from the totals.
if (data.options && (data.options.realizedYTD != null || data.options.premiumYTD != null)) {
  data.realized = data.realized || { approx: true };
  if (data.options.premiumYTD != null) data.realized.premiumYTD = data.options.premiumYTD;
  if (data.realized.source !== 'robinhood' && data.options.realizedYTD != null) {
    data.realized.options = data.options.realizedYTD;
    data.realized.total = (data.realized.equity || 0) + (data.realized.options || 0);
  }
  if (data.realized.year == null) data.realized.year = String(new Date().getUTCFullYear()) + ' YTD';
}

// Owner editorial notes (OPTIONAL). A small, hand-maintained producer/notes.json lets the owner
// attach short context that renders in the dashboard (e.g. the Risk card's concentration commentary)
// WITHOUT baking ticker-/date-specific prose into index.html. Shape: a plain string, or
// { risk: "…" } for section-targeted notes. Absent → the UI derives everything from live data.
// Carried forward from the prior snapshot when not re-supplied, like realized/picks.
const notesFile = join(__dirname, 'notes.json');
if (existsSync(notesFile)) {
  const n = readJSON(notesFile);
  if (n != null && (typeof n === 'string' ? n.trim() : (n.risk || Object.keys(n).length))) data.notes = n;
} else if (prior && prior.notes) {
  data.notes = prior.notes;
}

// News sentiment (OPTIONAL — Alpha Vantage NEWS_SENTIMENT). The agent may save a raw AV
// result to producer/raw/news/<SYM>.json for a few top holdings if AV budget remains (it's
// rate-limited, so this is opt-in and never required). Aggregated per ticker for the Analyze
// tab's News card; absent → the card simply hides. data.news = { SYM: {score,label,n,recent[]} }.
const newsDir = join(RAWDIR, 'news');
if (archiveReplay && existsSync(newsDir)) {
  const news = {};
  for (const f of readdirSync(newsDir).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace(/\.json$/, '').toUpperCase();
    const d = unwrap(readJSON(join(newsDir, f)));
    const feed = d.feed ?? d.data?.feed ?? [];
    if (!Array.isArray(feed) || !feed.length) continue;
    const recent = [], scores = [];
    for (const item of feed.slice(0, 12)) {
      let ts = null, lab = item.overall_sentiment_label;
      const tk = (item.ticker_sentiment || []).find((t) => (t.ticker || '').toUpperCase() === sym);
      if (tk) { ts = parseFloat(tk.ticker_sentiment_score); lab = tk.ticker_sentiment_label || lab; }
      else if (item.overall_sentiment_score != null) ts = parseFloat(item.overall_sentiment_score);
      if (ts != null && Number.isFinite(ts)) scores.push(ts);
      if (recent.length < 4) recent.push({ title: item.title, url: item.url, source: item.source || null, sentiment: lab || null });
    }
    if (!scores.length) continue;
    const avg = scores.reduce((s, v) => s + v, 0) / scores.length;
    const label = avg >= 0.35 ? 'Bullish' : avg >= 0.15 ? 'Somewhat-Bullish'
      : avg <= -0.35 ? 'Bearish' : avg <= -0.15 ? 'Somewhat-Bearish' : 'Neutral';
    news[sym] = { score: +avg.toFixed(2), label, n: feed.length, recent };
  }
  if (Object.keys(news).length) data.news = news;
}

// Only broker popularity is a refresh input. The archived social parser has
// no network fallback. Retain the original time on historical data.
{
  const heldSyms = (positions || []).map((p) => p.symbol).filter(Boolean);
  const pickSyms = (data.picks && Array.isArray(data.picks.candidates))
    ? data.picks.candidates.map((c) => c.ticker).filter(Boolean) : [];
  const wantSet = [...new Set([...heldSyms, ...pickSyms].map((s) => String(s).toUpperCase()))];

  let social = null;
  if (archiveReplay) {
    const file = filesMatching(/^social-pages\.json$/)[0];
    if (file) try { social = shapeSocial(unwrap(readJSON(file)), wantSet); } catch { /* unavailable */ }
    if (social) console.log('social: offline archive');
  }

  // Robinhood retail popularity: the "100 most popular" watchlist items in rank order. The agent
  // optionally saves a get_watchlist_items result to producer/raw/popular.json; rank = list order.
  const rhRank = {};
  const popFile = filesMatching(/^popular\.json$/)[0];
  if (popFile) try {
    const d = unwrap(readJSON(popFile));
    const items = d.data?.items ?? d.items ?? d.data?.results ?? d.results ?? (Array.isArray(d) ? d : []);
    items.forEach((it, i) => { const s = (it.symbol || it.ticker || '').toUpperCase(); if (s && !(s in rhRank)) rhRank[s] = i + 1; });
  } catch { console.warn('Popularity unavailable.'); }

  if (social || Object.keys(rhRank).length) {
    social = social || { asOf: new Date().toISOString(), source: 'rh', universe: 0, tickers: {}, trending: [] };
    for (const sym of wantSet) {
      const t = (social.tickers[sym] = social.tickers[sym] || { tracked: false });
      if (rhRank[sym] != null) t.rhRank = rhRank[sym];
      const nw = archiveReplay && data.news && data.news[sym];
      if (nw) t.news = { label: nw.label, score: nw.score };
    }
    data.social = social;
  }
}

// Breadth / Movers (the Markets "Breadth" card → MKTX via data.picks.markets). Computed from
// data already collected — VIX (Robinhood) + biggest movers in your own book — no extra calls.
// News sentiment is left out unless AV supplies it (rate-limited); the card degrades gracefully.
(() => {
  const fmtChg = (v) => (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  const held = new Set((positions || []).map((p) => p.symbol));
  const moves = [];
  for (const sym of held) {
    const q = quotes[sym]; if (!q) continue;
    const px = parseFloat(q.last_trade_price || 0), pv = parseFloat(q.adjusted_previous_close || q.previous_close || 0);
    if (px > 0 && pv > 0) moves.push({ t: sym, n: (px / pv - 1) * 100 });
  }
  moves.sort((a, b) => b.n - a.n);
  const top = (arr) => arr.slice(0, 4).map((m) => ({ t: m.t, chg: fmtChg(m.n) }));
  const markets = {};
  if (vix != null) markets.vix = { level: vix.toFixed(2), chg: '' };
  if (moves.length) markets.movers = { gainers: top(moves), losers: top([...moves].reverse()) };
  if (Object.keys(markets).length) { data.picks = data.picks || {}; data.picks.markets = markets; }
})();

// ── v252: every HELD name must carry a usable daily series ─────────────────────────────────────
// Analyze withholds its whole technical read for a name with no bars or bars older than the tail
// window (the DXCM "STALE DATA" card, 2026-11-18: a 20% holding that is on no static bench). The
// planner now seeds such a name, but a missed fetch must not be silent: it is named in
// refreshInputs.missing (so a FULL run gets its one bounded retry) and warned in the run log.
try {
  const held = [...new Set([
    ...(positions || []).filter((p) => p && parseFloat(p.quantity ?? p.qty ?? 0) > 0).map((p) => p.symbol),
    ...((data.agentic && data.agentic.positions) || []).filter((p) => p && +p.qty > 0).map((p) => p.symbol),
  ])].filter(Boolean);
  const gaps = heldHistoryGaps(held, data.hist, etDate(new Date(data.generatedAt)), 50);
  if (gaps.length && data.refreshInputs) {
    const line = 'holdings-history: ' + gaps.map((g) => g.sym).join(', ');
    data.refreshInputs.missing = [...(data.refreshInputs.missing || []), line];
    data.refreshInputs.status = 'partial';
    console.warn('REFRESH_PARTIAL: ' + line + ' (no daily bars inside the last 10 days; Analyze withholds its technical read)');
  }
} catch (e) { console.warn('held-history check failed:', e.message); }

// --- Alerts: level crossings since the prior snapshot (alerts.mjs — pure transition detection,
// no sent-state to persist). Written to a raw sidecar; the AGENT delivers post-publish via
// PushNotification (best-effort, like the watchlist syncs — see PRODUCER.md step 8). The Railway
// entrypoint just logs them (no push channel there).
try {
  const heldSyms = [...new Set([
    ...(positions || []).map((p) => p.symbol),
    ...((data.agentic && data.agentic.positions) || []).map((p) => p.symbol),
  ])].filter(Boolean);
  const alerts = computeAlerts(prior, data, heldSyms);
  writeFileSync(join(RAWDIR, 'alerts.json'), JSON.stringify({ asOf: data.generatedAt, alerts }, null, 2));
  if (alerts.length) {
    console.log(`[alerts] ${alerts.length} crossing${alerts.length === 1 ? '' : 's'} since the prior snapshot:`);
    for (const a of alerts) console.log('[alerts]   ' + a.msg);
  } else console.log('[alerts] none');
} catch (e) { console.warn('[alerts] skipped:', e && e.message); }

// --- Agentic event triggers (agentic-triggers.mjs — pure): idle/new cash ready to deploy, and whether a
// deposit or a big held-name gap should force an EARLY research refresh this run (vs waiting out the weekly
// gate). Written to a raw sidecar; the AGENT reads it post-publish (PRODUCER.md step 7) — PushNotifies any
// 'deploy-cash' trigger and runs the research workflow when refreshResearch is set. Best-effort like alerts.
try {
  const trig = computeAgenticTriggers(prior, data);
  writeFileSync(join(RAWDIR, 'agentic-triggers.json'), JSON.stringify({ asOf: data.generatedAt, ...trig }, null, 2));
  if (trig.triggers.length || trig.refreshResearch) {
    for (const t of trig.triggers) console.log('[agentic-trigger]   ' + t.msg);
    if (trig.refreshResearch) console.log('[agentic-trigger]   ↻ refresh research early: ' + trig.refreshReasons.join(' · '));
  } else console.log('[agentic-trigger] none');
} catch (e) { console.warn('[agentic-trigger] skipped:', e && e.message); }

if (data.agentic) {
  const optional = name => { try { return readJSON(join(RAWDIR,name)); } catch { return null; } };
  const old = prior?.agentic?.correctness || {};
  data.agentic.correctness = {
    shadow: observeTargets({prior:old.shadow, target:data.agentic.target, histDay:hist.day,
      asOf:data.generatedAt, equityHistory:data.agentic.equityHistory || [], totalReturn:optional('agentic-total-return.json') || {},
      actualCloses:optional('agentic-performance-closes.json') || []}),
    risk: riskDiagnostics(data.agentic.target?.names || [],hist.day,data.generatedAt),
  };
}

// Optional, explicitly authenticated event-contract feed. Kept inside the encrypted account
// snapshot, never the public predictions file. Missing/invalid input retains its ORIGINAL age.
{
  const f = join(RAWDIR, 'prediction-account.json');
  let fresh = null;
  if (existsSync(f)) {
    try { fresh = normalizePredictionAccount(unwrap(readJSON(f))); }
    catch { console.warn('Predict: unreadable account payload; preserving the prior capture.'); }
    if (!fresh) console.warn('Predict: account schema/source not verified; preserving the prior capture.');
  }
  if (fresh) data.predictions = fresh;
  else if (prior?.predictions?.source === 'robinhood') data.predictions = prior.predictions;
}

// Private Predict SETTLED ledger from Robinhood payout emails (PRODUCER.md step 2e). Encrypted
// snapshot only. Append-only by Gmail message id; no mailbox read this run => carried forward as is.
{
  let search = null; const messages = [];
  const sf = join(RAWDIR, 'predict-mail-search.json');
  if (archiveReplay && existsSync(sf)) { try { search = unwrap(readJSON(sf)); } catch { console.warn('Predict mail: unreadable search result; mailbox not marked as read.'); } }
  for (const f of archiveReplay && existsSync(RAWDIR) ? readdirSync(RAWDIR) : []) {
    if (!/^predict-mail-.+\.json$/.test(f) || f === 'predict-mail-search.json') continue;
    try { messages.push(unwrap(readJSON(join(RAWDIR, f)))); } catch { console.warn('Predict mail: unreadable ' + f + ' skipped.'); }
  }
  data.predictionSettlements = buildSettlementLedger({ prior: prior?.predictionSettlements || null, messages,
    search: search && typeof search === 'object' ? search : null, account: data.predictions || null, now: data.generatedAt });
  const s = data.predictionSettlements;
  console.log('Predict settled ledger:', s.records.length, 'records ·', s.summary.payouts, 'counted ·', s.summary.needsReview,
    'need review · mailbox', s.mailbox.status + (s.mailbox.status === 'read' ? ' (+' + s.mailbox.added + ' new, ' + s.mailbox.rejected + ' rejected)' : ''));
}

// Apex held-name entry plans: the v2.9 selection levels a held name was bought on, kept in the
// encrypted book across weekly changes (producer/apex-entry-plans.mjs). Research levels only.
if (data.main) {
  const opt = f => { try { return JSON.parse(readFileSync(join(__dirname, '../data', f), 'utf8')); } catch { return null; } };
  const syms = m => (m && m.positionsCarried === false && Array.isArray(m.positions)) ? m.positions.map(p => p && p.symbol) : null;
  const ep = carryEntryPlans({ prior: prior?.main?.apexEntryPlans || null, manifest: opt('apex-live-v29.json'),
    legacy: opt('apex-targets.json'), held: syms(data.main), priorHeld: syms(prior?.main), at: data.generatedAt });
  data.main.apexEntryPlans = { asOf: ep.asOf, plans: ep.plans };
  console.log(`apex entry plans: ${Object.keys(ep.plans).length} kept · ${ep.added.length} added · ${ep.dropped.length} dropped (no longer held)`);
}
buildPrivate(RAWDIR,join(__dirname,'../data/apex-targets.json'),data,mainPositionsRaw,prior,{codeOnly:true,researchMatched:selectionMatches(join(__dirname,'..'))});
// Attach only at publication, outside canonical account history.
const scoreFile = join(RAWDIR, 'score-close-private.json');
let estimate = prior?.agenticScoreClose;
if (existsSync(scoreFile)) {
  try { estimate = readJSON(scoreFile); } catch { estimate = null; }
}
const scorePoint = scoreClose(data.agentic?.equityHistory, estimate);
if (scorePoint) data.agenticScoreClose = scorePoint;
else delete data.agenticScoreClose;
console.log('Agentic reconstructed scoreboard close', scorePoint ? 'available' : 'unused');
await emit(data);
// Public widget file (percent returns only). Written to the gitignored raw dir; run.mjs publishes it
// beside the encrypted data.json. A failure here never blocks the snapshot itself.
rmSync(join(RAWDIR, 'perf-public.json'), { force: true });   // never republish an earlier run's file
try {
  writeFileSync(join(RAWDIR, 'perf-public.json'), JSON.stringify(buildPerfPublic(data), null, 1) + '\n');
  console.log('perf-public: widget returns written (percent only)');
} catch (e) { console.warn('perf-public: skipped —', e.message); }
console.log('Producer inputs assembled.', Array.isArray(data.picks?.candidates) ? 'picks available' : 'no picks');

// --- Markets-tab coverage check ---------------------------------------------
// The Markets tab renders a fixed set of benchmark/risk/sector tickers. Anything
// missing here renders as "—" on the phone, so surface it loudly — it almost
// always means the producer didn't fetch quotes/historicals for those symbols.
const missingQuotes = MARKET_SYMBOLS.filter((s) => !quotes[s]);
const missingDay = MARKET_SYMBOLS.filter((s) => !(hist.day && hist.day[s]));
const missingMonth = MARKET_SYMBOLS.filter((s) => !(hist.month && hist.month[s]));
const warn = (label, syms) => { if (syms.length) console.warn(`⚠️  Markets tab will show "—" — missing ${label} for: ${syms.join(', ')}`); };
warn('quotes (price + day%)', missingQuotes);
warn('day historicals (YTD%)', missingDay);
warn('month historicals (5Y%)', missingMonth);
if (!missingQuotes.length && !missingDay.length && !missingMonth.length) {
  console.log('Markets coverage: ✅ all', MARKET_SYMBOLS.length, 'index/risk/sector symbols present');
}
