// Generates a small, valid SAMPLE data.json so the PWA renders before the real
// producer ever runs. Deterministic (no randomness). The real snapshot replaces this.
// Prices run through the latest finished NYSE session, and nothing else about the build time is used:
// builds with the same latest session are byte-identical. PF_SAMPLE_AT=<ISO time> builds as of then.
// Run: node producer/make-sample-data.mjs   (writes ../data.json)
import { writeFileSync } from 'node:fs';
import { makeDecision, gradeDecisions } from './agentic-ledger.mjs';
import { decisionsFromOrders, spyClosesFrom } from './maindecisions.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { makeKey, RH } from './key.mjs';
import { emit } from './emit.mjs';
import { MARKET_SYMBOLS } from './markets.mjs';
import { LEADERS } from './leaders.mjs';
import { avKey } from './av.mjs';
import { updatePerf, tradeResult, scoreboard } from './smartmoney-perf.mjs';
import { buildPicks } from './picks.mjs';
import { gradeAll, gradingUniverse } from './pickgrade.mjs';
import { analyzeLeg, buildIdeas } from './options.mjs';
import { DAILY_BARS, closeInstant, dailyBars, lastFinishedSession, monthlyBars, sessionsThrough } from './sample-parts.mjs';
import { sampleEquity, samplePaper, sampleResearch } from './sample-research.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/* The snapshot is taken at the last session's close. The clock stays on that moment until the file is written, so the
   real scoring and grading modules called below cannot pick up the time of the build. */
const SESSION = lastFinishedSession(new Date(process.env.PF_SAMPLE_AT || Date.now()));
const STAMP = closeInstant(SESSION);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [STAMP])); }
  static now() { return STAMP; }
};
const DAYS = sessionsThrough(SESSION, DAILY_BARS);

// --- a tiny sample book (4 positions) ---
// Smart Money sample (v174): [name, side, daysAgo, shares, price] → the insiderTrades row shape.
const sampleInsiders = (list) => list.map(([name, side, t, shares, price]) => {
  const d = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  return { name, side, shares, price, value: Math.round(shares * price), txn: d(t), filed: d(Math.max(0, t - 2)) };
});
const POS = [
  { symbol: 'NVDA', quantity: '40',  average_buy_price: '95.00',  px: 168.4, prev: 165.1 },
  { symbol: 'MSFT', quantity: '18',  average_buy_price: '410.00', px: 498.2, prev: 495.0 },
  { symbol: 'AAPL', quantity: '30',  average_buy_price: '180.00', px: 296.0, prev: 299.3 },
  { symbol: 'GLD',  quantity: '25',  average_buy_price: '210.00', px: 252.7, prev: 251.9 },
  /* A 100+ share, underwater, high-vol name — the only kind that can carry a covered call. Without
     one, NOTHING in local preview exercised the option-collateral rules: no idea could be generated,
     no position could pledge shares, and the Plan tab's "held back by your own covered calls" path
     was unreachable. Mirrors the real ••••0741 IREN lot (350 sh @ $46.94, 300 of them pledged). */
  { symbol: 'IREN', quantity: '350', average_buy_price: '46.94', px: 42.85, prev: 42.84 },
];
/* `PF_SAMPLE_CONCENTRATED=1` shrinks the rest of the book so IREN breaches the 50% single-name cap
   by MORE than its 50 unpledged shares can cover. That is the case the reserve exists for and the
   only way to see it: the plan must trim what it can, then say plainly that the remaining overage is
   locked behind the covered calls and name buying them back as the way out. Same pattern as
   PF_SAMPLE_MARGIN — the default fixture stays a normal book. */
if (process.env.PF_SAMPLE_CONCENTRATED) {
  POS.splice(POS.findIndex((p) => p.symbol === 'GLD'), 1);
  POS.find((p) => p.symbol === 'AAPL').quantity = '10';
}
const BENCH = [ { symbol: 'SPY', px: 612.4 }, { symbol: 'QQQ', px: 548.9 } ];
/* Two invented tickers, held by neither account. DEMO has every input. STALE keeps a live quote, but its bars stop
   45 sessions early, so the old-history warnings can be seen on purpose. */
const EXTRA = [
  { symbol: 'DEMO',  px: 123.45, prev: 122.3, days: DAYS },
  { symbol: 'STALE', px: 77.77,  prev: 77.1,  days: sessionsThrough(DAYS[DAYS.length - 46], DAILY_BARS) },
];

const equityVal = POS.reduce((s, p) => s + p.px * (+p.quantity), 0);
/* Mirror the real payload contract: total_value = equity_value + options_value + cash. `equity_value`
   is GROSS long market value, so on margin (cash < 0) the two diverge by the whole loan — the fixture
   used to set total_value = equity_value and carry positive cash, which is internally inconsistent and
   meant the margin banner / Margin Used tile were never exercised in local preview. That is how the
   v116 "37.7% of equity" bug (loan ÷ gross exposure) survived. `PF_SAMPLE_MARGIN=1` renders a levered
   book so those surfaces can be eyeballed. */
/* PF_SAMPLE_MARGIN=1 reproduces the real account's screen (loan 11,282.65 / bp 16,976.33 => a
   28,258.98 line at 39.9% utilisation) — BELOW the owner's 50% cruise band, so it exercises the calm
   banner and the press-room block. PF_SAMPLE_MARGIN=hot pushes the same line to ~75% utilisation
   (21,194.24 / 7,064.74) so the over-the-ceiling red path — banner, MARGIN do-now, the step-1
   paydown table — is reachable in preview too. Preview-only; neither figure reaches a real run. */
const MARGIN_HOT = process.env.PF_SAMPLE_MARGIN === 'hot';
const cash = MARGIN_HOT ? -21194.24 : (process.env.PF_SAMPLE_MARGIN ? -11282.65 : 1200.0);
const totalVal = equityVal + cash;

// Deterministic pseudo-price for a symbol so the sample Markets tab is fully populated.
function mktPx(sym) {
  let h = 0; for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) >>> 0;
  return 40 + (h % 600); // stable 40–640 range
}

const recorded = {};   // exact-key calls: portfolio, positions, (AV in the real producer)
const quotes = {};     // per-symbol quote store
const hist = { day: {}, month: {} }; // per-symbol historicals, by interval

// get_portfolio
recorded[makeKey(RH + 'get_portfolio', { account_number: 'ACCT' })] = {
  structuredContent: { data: {
    total_value: totalVal.toFixed(2),
    equity_value: equityVal.toFixed(2),
    cash: cash.toFixed(2),
    /* In margin mode use the real account's buying power, so the fixture reproduces the reported
       screen exactly: margin total = buying_power + loan = 16,976.33 + 11,282.65 = 28,258.98, which
       is the figure the Leverage tile's "% of line" divides by. */
    buying_power: { buying_power: (MARGIN_HOT ? 7064.74 : (process.env.PF_SAMPLE_MARGIN ? 16976.33 : Math.max(0, totalVal * 2 - equityVal))).toFixed(2) },
  } },
};

// get_equity_positions
recorded[makeKey(RH + 'get_equity_positions', { account_number: 'ACCT' })] = {
  structuredContent: { data: { positions: POS.map((p) => ({
    symbol: p.symbol, quantity: p.quantity, average_buy_price: p.average_buy_price,
  })) } },
};

// per-symbol quotes
for (const p of POS) quotes[p.symbol] = { last_trade_price: String(p.px), adjusted_previous_close: String(p.prev) };
for (const x of EXTRA) quotes[x.symbol] = { last_trade_price: String(x.px), adjusted_previous_close: String(x.prev) };
for (const b of BENCH) quotes[b.symbol] = { last_trade_price: String(b.px), adjusted_previous_close: String((b.px * 0.997).toFixed(2)) };

// Daily bars for every position, benchmark, invented ticker and Markets symbol, each ending on its own quote.
// `drift` is the move over the window. Month bars are for the longer views, and STALE has none.
const drift = { NVDA: 0.42, MSFT: 0.18, AAPL: 0.12, GLD: 0.21, IREN: 0.35, DEMO: 0.3, SPY: 0.11, QQQ: 0.14 };
const wobble = { NVDA: 0.017, IREN: 0.035, STALE: 0.014 };
function addBars(s, days = DAYS) {
  const q = quotes[s];
  hist.day[s] = dailyBars(s, { days, end: +q.last_trade_price, prev: +q.adjusted_previous_close,
    drift: drift[s] ?? 0.12, vol: wobble[s] ?? 0.011 });
  if (days === DAYS) hist.month[s] = monthlyBars(hist.day[s], (drift[s] ?? 0.12) + 0.6);
}
for (const p of POS) addBars(p.symbol);
for (const x of EXTRA) addBars(x.symbol, x.days);
for (const s of ['SPY', 'QQQ', ...MARKET_SYMBOLS]) {
  if (hist.day[s]) continue;
  if (!quotes[s]) { const px = mktPx(s); quotes[s] = { last_trade_price: String(px), adjusted_previous_close: (px * 0.997).toFixed(2) }; }
  addBars(s);
}

// Mega-cap leaders bench (Plan-page Ideal Portfolio) — give each a sample quote so the preview can
// price + bracket them, just like the real producer (which quotes LEADER_SYMBOLS every run).
const leaderPx = { NVDA:164.3, MSFT:498.2, AAPL:295.9, AVGO:338.1, ORCL:201.4, GOOGL:359.5, META:712.6, NFLX:76.5, AMZN:238.7, HD:412.0, LLY:842.3, UNH:498.6, JPM:289.4, V:357.8, MA:561.2, COST:955.8, WMT:104.6, PG:168.9, XOM:118.3 };
for (const l of LEADERS) {
  if (!quotes[l.sym]) { const px = leaderPx[l.sym] || 100; quotes[l.sym] = { last_trade_price: String(px), adjusted_previous_close: (px * 0.996).toFixed(2) }; }
}

// --- sample Alpha Vantage responses (macro + fundamentals + earnings) -------
// Shapes match what index.html's parseAV/fetchMacro/fetchOverviewBatch expect.
const avText = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] });
const avStruct = (obj) => ({ structuredContent: obj });
// macro: the live free-tier connector returns CSV (header `timestamp,value`, newest first)
// for these economic indicators — mirror that here so preview exercises the parseCSV path.
// (VIX/INDEX_DATA is premium-only on the free key, so it's intentionally absent → tile "—".)
const monthAgo = (n) => new Date(Date.UTC(+SESSION.slice(0, 4), +SESSION.slice(5, 7) - 1 - n, 1)).toISOString().slice(0, 10);
const csv = (rows) => 'timestamp,value\n' + rows.map((r) => `${r.t},${r.v}`).join('\n');
recorded[avKey('TREASURY_YIELD', { interval: 'monthly', maturity: '10year' })] =
  avText(csv([{ t: monthAgo(1), v: '4.32' }, { t: monthAgo(2), v: '4.48' }]));
recorded[avKey('TREASURY_YIELD', { interval: 'monthly', maturity: '2year' })] =
  avText(csv([{ t: monthAgo(1), v: '3.95' }, { t: monthAgo(2), v: '4.05' }]));
recorded[avKey('FEDERAL_FUNDS_RATE', { interval: 'monthly' })] =
  avText(csv([{ t: monthAgo(1), v: '4.33' }, { t: monthAgo(2), v: '4.33' }]));
recorded[avKey('CPI', { interval: 'monthly' })] =
  avText(csv(Array.from({ length: 14 }, (_, i) => ({ t: monthAgo(i + 1), v: (315.4 - i * 0.6).toFixed(1) }))));
// VIX: build-data.mjs synthesizes this INDEX_DATA shape from the free Robinhood index
// quote (AV's INDEX_DATA is premium). Mirror that here so the sample macro card shows it.
recorded[avKey('INDEX_DATA', { symbol: 'VIX', interval: 'daily' })] = { structuredContent: { data: [{ close: '16.4' }] } };
// earnings calendar → CSV string (parseAV returns it verbatim; consumer parseCSV's it)
const earnDate = new Date(Date.now() + 9 * 86400 * 1000).toISOString().slice(0, 10);
recorded[avKey('EARNINGS_CALENDAR', { horizon: '3month' })] =
  avText(`symbol,name,reportDate,fiscalDateEnding,estimate,currency\nNVDA,NVIDIA Corp,${earnDate},2026-07-31,1.05,USD`);
// company overview per sample holding → object with Symbol + fundamentals fields
const OV = {
  NVDA: { Sector: 'TECHNOLOGY', Industry: 'Semiconductors', PERatio: '52.1', ForwardPE: '38.4', PEGRatio: '1.3', Beta: '1.72', DividendYield: '0.0003', EPS: '3.10', QuarterlyRevenueGrowthYOY: '0.69', AnalystTargetPrice: '185', ProfitMargin: '0.55', OperatingMarginTTM: '0.6', ReturnOnEquityTTM: '0.9', QuarterlyEarningsGrowthYOY: '0.75' },
  MSFT: { Sector: 'TECHNOLOGY', Industry: 'Software', PERatio: '36.8', ForwardPE: '31.2', PEGRatio: '2.1', Beta: '0.91', DividendYield: '0.0072', EPS: '13.05', QuarterlyRevenueGrowthYOY: '0.16', AnalystTargetPrice: '540', ProfitMargin: '0.36', OperatingMarginTTM: '0.45', ReturnOnEquityTTM: '0.33', QuarterlyEarningsGrowthYOY: '0.18' },
  AAPL: { Sector: 'TECHNOLOGY', Industry: 'Consumer Electronics', PERatio: '31.0', ForwardPE: '28.5', PEGRatio: '2.6', Beta: '1.25', DividendYield: '0.0044', EPS: '6.95', QuarterlyRevenueGrowthYOY: '0.05', AnalystTargetPrice: '310', ProfitMargin: '0.25', OperatingMarginTTM: '0.3', ReturnOnEquityTTM: '1.2', QuarterlyEarningsGrowthYOY: '0.07' },
  // A real gold fund has no margins, sales or P/E, and the app then answers "Not applicable" three times. These are
  // invented company numbers, only here so the sample GLD can show all eight answers.
  GLD:  { Sector: 'N/A', Industry: 'Exchange Traded Fund', PERatio: '15.0', ForwardPE: '14.0', PEGRatio: '1.5', Beta: '0.12', DividendYield: '0.0', EPS: '16.85', QuarterlyRevenueGrowthYOY: '0.08', AnalystTargetPrice: '275', ProfitMargin: '0.22', OperatingMarginTTM: '0.25', ReturnOnEquityTTM: '0.16', QuarterlyEarningsGrowthYOY: '0.09' },
  DEMO: { Sector: 'INDUSTRIALS', Industry: 'Invented company', PERatio: '20.0', ForwardPE: '18.0', PEGRatio: '0.9', Beta: '1.10', DividendYield: '0.01', EPS: '6.17', QuarterlyRevenueGrowthYOY: '0.12', AnalystTargetPrice: '140', ProfitMargin: '0.12', OperatingMarginTTM: '0.15', ReturnOnEquityTTM: '0.18', QuarterlyEarningsGrowthYOY: '0.14' },
  STALE:{ Sector: 'INDUSTRIALS', Industry: 'Invented company', PERatio: '17.0', ForwardPE: '16.0', PEGRatio: '1.8', Beta: '0.90', DividendYield: '0.02', EPS: '4.57', QuarterlyRevenueGrowthYOY: '0.03', AnalystTargetPrice: '85', ProfitMargin: '0.08', OperatingMarginTTM: '0.11', ReturnOnEquityTTM: '0.10', QuarterlyEarningsGrowthYOY: '0.02' },
  // The agentic book's names — real runs record these too (load() covers ••••3900's holdings since
  // v98), so without them the Accounts page's agentic Allocation/Fundamentals/Income cards render
  // mostly "Uncategorized" in preview and can't show whether those paths actually work.
  V:    { Sector: 'FINANCIAL SERVICES', Industry: 'Credit Services', PERatio: '31.4', ForwardPE: '26.8', PEGRatio: '2.2', Beta: '0.95', DividendYield: '0.0071', EPS: '10.75', QuarterlyRevenueGrowthYOY: '0.10', AnalystTargetPrice: '385', ProfitMargin: '0.54' },
  GOOGL:{ Sector: 'COMMUNICATION SERVICES', Industry: 'Internet Content', PERatio: '25.8', ForwardPE: '22.4', PEGRatio: '1.4', Beta: '1.04', DividendYield: '0.0042', EPS: '13.20', QuarterlyRevenueGrowthYOY: '0.22', AnalystTargetPrice: '405', ProfitMargin: '0.31' },
  SPY:  { Sector: 'N/A', Industry: 'Exchange Traded Fund', PERatio: 'None', ForwardPE: 'None', PEGRatio: 'None', Beta: '1.00', DividendYield: '0.0118', DividendPerShare: '7.20', ExDividendDate: '2026-09-19', EPS: 'None', QuarterlyRevenueGrowthYOY: 'None', AnalystTargetPrice: 'None', ProfitMargin: 'None' },
};
// Margin holdings ∪ the agentic book, so both sides of the Accounts tab have overviews in preview.
const OV_SYMS = [...new Set([...POS.map((p) => p.symbol), 'V', 'GOOGL', 'SPY', ...EXTRA.map((x) => x.symbol)])];
const yearRange = (sym) => { // from the sample's own bars, so the 52-week range always contains the price
  const bars = hist.day[sym];
  return bars ? { '52WeekHigh': Math.max(...bars.map((b) => +b.high_price)).toFixed(2), '52WeekLow': Math.min(...bars.map((b) => +b.low_price)).toFixed(2) } : {};
};
for (const sym of OV_SYMS) recorded[avKey('COMPANY_OVERVIEW', { symbol: sym.replace(/\./g, '-') })] =
  avStruct(Object.assign({ Symbol: sym, Name: sym }, yearRange(sym), OV[sym] || {}));

// --- sample Daily Picks (exercises the same scoring engine the producer uses) ---
const pickFinalists = [
  { ticker: 'NFLX',  name: 'Netflix Inc.',        price: 77.33,  rsi: 28, marketCap: 3.26e11 },
  { ticker: 'PEP',   name: 'PepsiCo Inc.',        price: 142.5,  rsi: 36, marketCap: 1.95e11 },
  { ticker: 'KLAC',  name: 'KLA Corporation',     price: 261.1,  rsi: 41, marketCap: 3.39e11 },
  { ticker: 'CVX',   name: 'Chevron Corporation', price: 173.9,  rsi: 43, marketCap: 3.46e11 },
];
const pickFund = {
  NFLX: { symbol: 'NFLX', pe_ratio: '24.0', pb_ratio: '9.1', sector: 'Communication Services', dividend_yield: '0.0', high_52_weeks: '112.0', low_52_weeks: '70.0' },
  PEP:  { symbol: 'PEP',  pe_ratio: '16.5', pb_ratio: '11.2', sector: 'Consumer Defensive', dividend_yield: '3.6', high_52_weeks: '180.0', low_52_weeks: '138.0' },
  KLAC: { symbol: 'KLAC', pe_ratio: '28.4', pb_ratio: '18.0', sector: 'Technology', dividend_yield: '0.8', high_52_weeks: '310.0', low_52_weeks: '230.0' },
  CVX:  { symbol: 'CVX',  pe_ratio: '13.8', pb_ratio: '1.8', sector: 'Energy', dividend_yield: '4.5', high_52_weeks: '195.0', low_52_weeks: '160.0' },
};
const pickOv = { // hybrid: AV growth on a couple of finalists; others fall back to value-only
  NFLX: { Symbol: 'NFLX', Sector: 'Communication Services', ForwardPE: '24.0', QuarterlyRevenueGrowthYOY: '0.162' },
  PEP:  { Symbol: 'PEP',  Sector: 'Consumer Defensive', ForwardPE: '16.5', QuarterlyRevenueGrowthYOY: '0.085' },
};
const picks = buildPicks(pickFinalists, pickFund, pickOv);
/* ── Track Record fixture (2026-09-09) ────────────────────────────────────────────────────────────
   Without this the card sat in its empty state in preview, which is exactly how the grading bug
   survived: the one surface that would have shown "42 open, 0% hit rate" was never rendered locally.
   The archived scans + their bars are dated back from the sample's own session (a track record must
   reach the snapshot or every episode is unmeasurable by construction), and the grades are produced
   by running the REAL gradeAll — so the fixture cannot drift from the shipped shape. It deliberately covers all five outcomes, including the UNMEASURED
   one, since that state is the whole point of the fix. */
{
  // The session on, or last before, the date `n` calendar days back.
  const dISO = (n) => { const d = new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); return DAYS.filter((x) => x <= d).pop(); };
  // Flat at `entry` until the scan `n` days back, then a deterministic path to `end`.
  const trackBars = (entry, end, n, stopAt) => {
    const from = DAYS.indexOf(dISO(n)), span = DAYS.length - 1 - from;
    return DAYS.map((day, i) => {
      let c = entry + (end - entry) * Math.max(0, i - from) / span;
      if (stopAt != null && i === from + Math.floor(span * 0.35)) c = stopAt;   // one dip that trips the stop
      return { begins_at: day + 'T13:30:00Z', close_price: c.toFixed(2), interpolated: false };
    });
  };
  const trk = (ticker, entryRef, signal) => ({
    ticker, basePrice: entryRef, entry: '$' + (entryRef * 0.98).toFixed(2) + ' – $' + entryRef.toFixed(2),
    entryRef, tp1: +(entryRef * 1.134).toFixed(2), tp2: +(entryRef * 1.237).toFixed(2),
    sl: +(entryRef * 0.938).toFixed(2), composite: 6.9, signal,
  });
  // WINNER runs to TP2 · BANKER touches TP1 · BROKEN dips through its stop · RUNNER is still going ·
  // GHOST's prices stop three sessions after the scan, so it CANNOT be graded (the bug's signature). Its short,
  // old series is deliberate.
  hist.day.WINNER = trackBars(100, 130, 30);
  hist.day.BANKER = trackBars(50, 58, 25);
  hist.day.BROKEN = trackBars(80, 84, 28, 74);
  hist.day.RUNNER = trackBars(200, 206, 12);
  hist.day.GHOST  = DAYS.filter((d) => d >= dISO(20)).slice(0, 4).map((d, i) => (
    { begins_at: d + 'T13:30:00Z', close_price: (40 + i / 3).toFixed(2), interpolated: false }));
  for (const s of ['WINNER', 'BANKER', 'BROKEN', 'RUNNER', 'GHOST']) {
    const bs = hist.day[s]; quotes[s] = { last_trade_price: bs[bs.length - 1].close_price,
      adjusted_previous_close: bs[Math.max(0, bs.length - 2)].close_price };
  }
  const scan = (n, ...pk) => ({ ts: dISO(n), date: dISO(n), picks: pk });
  picks.history = [
    scan(12, trk('RUNNER', 200, 'BUY')),
    // GHOST re-listed twice inside the cooldown → ONE episode (the ORCL 0W·10L dedupe).
    scan(19, trk('GHOST', 40, 'CAUTIOUS BUY')),
    scan(20, trk('GHOST', 40, 'CAUTIOUS BUY'), trk('BANKER', 50, 'BUY')),
    scan(28, trk('BROKEN', 80, 'CAUTIOUS BUY')),
    scan(30, trk('WINNER', 100, 'BUY')),
  ];
  picks.grades = gradeAll(picks.history, hist.day, { asOf: new Date().toISOString().slice(0, 10) });
  picks.grades.universe = gradingUniverse(picks.history, {
    asOf: new Date().toISOString().slice(0, 10), grades: picks.grades });
}

// sample breadth (VIX + your-book movers) for the Markets "Breadth" card
picks.markets = {
  vix: { level: '16.40', chg: '' },
  movers: { gainers: [{ t: 'NVDA', chg: '+2.0%' }, { t: 'MSFT', chg: '+0.6%' }],
            losers: [{ t: 'AAPL', chg: '-1.1%' }, { t: 'GLD', chg: '-0.2%' }] },
};

// --- sample Options (pending covered call + directional ideas) ---
/* A QUEUED sell-to-open on the same IREN lot. It reserves collateral just like a filled one — the
   shares are spoken for the moment the order is live — so the fixture keeps the pledge internally
   consistent: 2 open contracts + 1 pending = 300 of the 350 shares, leaving 50 free. `premium` is
   the whole order's credit ($3.40/sh × 100 × 1). */
// Expirations are Fridays counted from the snapshot, so no sample contract is already past its date.
const fridayAfter = (n) => { const t = new Date(SESSION + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n + (12 - t.getUTCDay() - n % 7) % 7); return t.toISOString().slice(0, 10); };
const openCallExp = fridayAfter(17);
const optPending = [ analyzeLeg(
  { chain_symbol:'IREN', side:'sell', option_type:'call', strike_price:'52', expiration_date:fridayAfter(24) },
  42.85, 350, { quantity:1, premium:340, direction:'credit', chain_symbol:'IREN', costBasis:46.94 }) ];
optPending[0].state='queued';
Object.assign(optPending[0], { mark:3.45, bid:3.40, ask:3.50, delta:0.35, theta:-0.114, vega:0.082, gamma:0.0125, iv:102, ivRank:68, openInterest:10412, assignProb:35, itm:false, costBasis:46.94, limitPrice:3.40, live:true });
/* IREN is passed with freeShares 50, so the generator must DECLINE to write a fourth call on it and
   fall through to GRAB. That refusal is the fix under test — before it, the sample cheerfully
   offered a covered call on shares that were already pledged. */
const sampleIdeas = buildIdeas(picks.candidates, [
  { symbol:'IREN', underlying:'IREN', shares:350, freeShares:50, px:42.85 },
  { symbol:'GRAB', underlying:'GRAB', shares:124, px:4.50 },
], { NFLX:'77.33', PEP:'142.5', KLAC:'261.1', GRAB:'4.50' }, {
  // sample live quotes so preview shows the LIVE path (real producer fills these from RH)
  NFLX:{ strike:81, expiration:fridayAfter(38), mark:3.45, bid:3.40, ask:3.50, breakeven:84.45, iv:1.02, delta:0.35, theta:-0.118, vega:0.090, gamma:0.011, openInterest:10412, volume:2969, popLong:0.20 },
});
// sample IV ranks so preview shows the cheap/rich badge
const sampleIvRank = { NFLX:62, IREN:68, PEP:24, KLAC:55, GRAB:71 };
sampleIdeas.ideas.forEach((i) => { if (sampleIvRank[i.underlying] != null) i.ivRank = sampleIvRank[i.underlying]; });
/* Two OPEN short calls against the 350-share IREN lot; a third is queued below, so 300 of the 350
   shares are pledged and 50 are free. This is the real
   account's position, and it makes every option-collateral surface reachable in local preview: the
   Plan tab must hold those 300 shares back from any exit or cap trim (selling them would leave the
   calls NAKED), and the idea generator must decline to write a fourth call on 50 free shares.
   Units mirror the real payload and are the whole point of the fixture: `premium` is the WHOLE
   position's credit in dollars ($2.92/sh × 100 × 2 = $584) and `perShare` is per share. Confusing
   the two by 100× is precisely the bug that reported an $87,600 credit on an $876 trade. */
const optPositions = [{
  underlying: 'IREN', type: 'call', side: 'short', contracts: 2, strike: 50, expiration: openCallExp,
  dte: Math.round((Date.parse(openCallExp) - Date.parse(SESSION)) / 864e5), premium: 584, perShare: 2.92, covered: true, itm: false, moneyness: 'OTM -14.3%',
  breakeven: 52.92, maxProfit: 1196, underlyingPx: 42.85, costBasis: 46.94,
  mark: 1.99, bid: 1.81, ask: 2.17, delta: 0.32, theta: -0.088, vega: 0.038, gamma: 0.0327,
  iv: 102, openInterest: 966, pnl: 186, assignProb: 32, live: true, ivRank: 41,
  summary: 'Covered call — income trade. Keep the $584 premium; 200 sh capped at $50 until ' + openCallExp + '.',
  rollAlert: null,
}];
const options = {
  asOf: new Date().toISOString(), pending: optPending, positions: optPositions,
  history: [{ symbol: 'AMC', net: -61, trades: 2, date: '2024-05-17' }], realized: -61,
  ideas: sampleIdeas,
  ivObserved: { NFLX:102, IREN:95, PEP:31, KLAC:48 }, ivRank: sampleIvRank,
  premiumYTD: 924,
  exposure: { positions:2, contracts:3, netDelta:-99, cspCash:0, sharesCapped:300, openPremium:743 },
};

// --- sample news sentiment (Analyze tab News card; real producer fills from AV NEWS_SENTIMENT) ---
const news = {
  NVDA: { score: 0.28, label: 'Somewhat-Bullish', n: 42, recent: [
    { title: 'NVIDIA data-center demand stays strong into next quarter', url: 'https://example.com/nvda1', source: 'Newswire', sentiment: 'Bullish' },
    { title: 'Analysts nudge NVDA targets higher on AI capex', url: 'https://example.com/nvda2', source: 'MarketDesk', sentiment: 'Somewhat-Bullish' },
    { title: 'Chip supply normalizing, margins watched', url: 'https://example.com/nvda3', source: 'TechWire', sentiment: 'Neutral' },
  ] },
  AAPL: { score: -0.12, label: 'Neutral', n: 31, recent: [
    { title: 'Apple services growth offsets hardware softness', url: 'https://example.com/aapl1', source: 'Newswire', sentiment: 'Neutral' },
    { title: 'Regulatory scrutiny continues in EU', url: 'https://example.com/aapl2', source: 'PolicyDesk', sentiment: 'Somewhat-Bearish' },
  ] },
};

const now = new Date(); // sample stamp only
const RECORDED = 130;    // sessions of recorded account history, enough for a 90-session score window
const closeOn = (sym, day) => +hist.day[sym].filter((b) => b.begins_at.slice(0, 10) <= day).pop().close_price;
// v277: quotes carry the run stamp the real producer writes (build-data `_fetchedAt`), so the preview's
// Daily Picks prices read as live; an unstamped quote would show its scan price instead.
for (const q of Object.values(quotes)) if (q && typeof q === 'object') q._fetchedAt = now.toISOString();
const data = {
  schemaVersion: 1,
  generatedAt: now.toISOString(),
  generatedAtLabel: 'SAMPLE DATA · ' + new Date(SESSION + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) + ' close',
  sample: true,
  // Read only by the sample display code (index.html __pfSample). A copy whose generatedAt was edited no longer
  // matches sampleStamp, so the usual age warnings apply to it again.
  sampleStamp: now.toISOString(),
  sampleDay: SESSION,
  sampleFeeds: {
    research: sampleResearch(SESSION),
    paper: samplePaper({ days: DAYS, spy: hist.day.SPY.map((b) => +b.close_price), asOf: now.toISOString() }),
  },
  // v121: the regime input for deployment pacing. PF_SAMPLE_VIX=33 (or 25) exercises the stressed /
  // elevated banner + the stretched idle-cash deadline; default is a calm tape, which renders nothing.
  vix: { v: +(process.env.PF_SAMPLE_VIX || 15.9), asOf: now.toISOString().slice(0, 10) },
  recorded,
  quotes,
  hist,
  picks,
  options,
  news,
  leaders: LEADERS,
  // Broker realized figures + the PREDICTION-MARKET line item (2026-08-30). Event contracts settle
  // through Robinhood Derivatives and get_realized_pnl never reports them, so the Income & Tax card
  // shows them as their own strip below the tiles — which is unreachable in preview without a
  // fixture, exactly like the margin/concentration surfaces before PF_SAMPLE_MARGIN.
  realized: {
    year: String(now.getUTCFullYear()) + ' YTD', asOf: now.toISOString(), source: 'robinhood',
    approx: false, equity: 2410.55, options: 318.4, total: 2728.95, premiumYTD: 612,
    accounts: {
      main: { label: 'Individual margin', mask: '••••0741', equity: 2158.3, options: 318.4, total: 2476.7 },
      agentic: { label: 'Agentic', mask: '••••3900', equity: 252.25, options: null, total: 252.25 },
    },
    predictionMarket: {
      asOf: now.toISOString(), year: String(now.getUTCFullYear()) + ' YTD', ytd: 968.45, count: 2,
      trades: [
        { t: new Date(now.getTime() - 1 * 864e5).toISOString(), qty: 1245, realized: 1008.45 },
        { t: new Date(now.getTime() - 26 * 864e5).toISOString(), qty: 100, realized: -40 },
      ],
    },
  },
  // Sample flow read spanning BOTH books: each account side of the Accounts tab renders its OWN
  // Flow card filtered to its own names, so the fixture needs margin names (NVDA/MSFT/AAPL/GLD)
  // AND agentic ones (SPY/NVDA/V/GOOGL + LLY, a target name not yet opened) to exercise both.
  flow: {
    asOf: now.toISOString().slice(0, 10),
    symbols: {
      NVDA: { sym: 'NVDA', flow: { score: 6.8 }, revision: { score: 6.4, delta: 0.05 }, insider: { score: 3.2, cluster: 'sell', buyers: 1, sellers: 6 }, surprise: { score: 7.5 }, insiderTrades: sampleInsiders([['SAMPLE INSIDER CFO', 'sell', 9, 12000, 171.2], ['SAMPLE INSIDER DIRECTOR', 'sell', 15, 4000, 166.8], ['SAMPLE INSIDER EVP', 'buy', 22, 1500, 158.4]]) },
      SPY:  { sym: 'SPY',  flow: null, revision: null, insider: null, surprise: null },
      AAPL: { sym: 'AAPL', flow: { score: 5.4 }, revision: { score: 5.9, delta: 0 }, insider: { score: 4.8, cluster: null, buyers: 2, sellers: 3 }, surprise: { score: 6.1 } },
      MSFT: { sym: 'MSFT', flow: { score: 6.2 }, revision: { score: 6.6, delta: 0.04 }, insider: { score: 4.1, cluster: 'sell', buyers: 0, sellers: 4 }, surprise: { score: 7.0 } },
      GLD:  { sym: 'GLD',  flow: null, revision: null, insider: null, surprise: null },
      V:    { sym: 'V',    flow: { score: 6.9 }, revision: { score: 6.8, delta: 0.06 }, insider: { score: 5.2, cluster: null, buyers: 2, sellers: 2 }, surprise: { score: 7.4 } },
      GOOGL:{ sym: 'GOOGL',flow: { score: 7.5 }, revision: { score: 7.3, delta: 0.14 }, insider: { score: 6.0, cluster: 'buy', buyers: 3, sellers: 1 }, surprise: { score: 8.1 }, insiderTrades: sampleInsiders([['SAMPLE INSIDER CEO', 'buy', 4, 8000, 354.1], ['SAMPLE INSIDER CTO', 'buy', 6, 3000, 351.6], ['SAMPLE INSIDER DIRECTOR B', 'buy', 8, 2000, 349.8]]) },
      LLY:  { sym: 'LLY',  flow: { score: 7.2 }, revision: { score: 7.0, delta: 0.11 }, insider: { score: 6.5, cluster: 'buy', buyers: 4, sellers: 1 }, surprise: { score: 7.8 }, award: { score: 4.0 } },
    },
    // Smart Money tab (v174): congressional ledger rows in the real normalizeDisclosure shape, and
    // insider trade rows in the insiderTrades shape. All names are synthetic placeholders.
    polEvents: (() => {
      const d = (n) => new Date(now.getTime() - n * 86400000).toISOString().slice(0, 10);
      const ev = (filer, chamber, sym, side, t, lag, amount) => ({ sym, side, txn: d(t), disc: d(t - lag), filer, chamber, amount, lag });
      return [
        ev('SAMPLE MEMBER A', 'house', 'NVDA', 'buy', 26, 21, '$15,001 - $50,000'),
        ev('SAMPLE MEMBER A', 'house', 'NVDA', 'buy', 31, 26, '$1,001 - $15,000'),
        ev('SAMPLE MEMBER A', 'house', 'NVDA', 'buy', 32, 27, '$1,001 - $15,000'),
        ev('SAMPLE MEMBER A', 'house', 'GOOGL', 'buy', 40, 18, '$1,001 - $15,000'),
        ev('SAMPLE MEMBER A', 'house', 'MSFT', 'sell', 44, 19, '$1,001 - $15,000'),
        ev('SAMPLE MEMBER B', 'senate', 'LLY', 'buy', 60, 45, '$50,001 - $100,000'),
        ev('SAMPLE MEMBER C', 'house', 'LLY', 'buy', 52, 30, '$1,001 - $15,000'),
        ev('SAMPLE MEMBER D', 'house', 'LLY', 'buy', 48, 28, '$15,001 - $50,000'),
        ev('SAMPLE MEMBER B', 'senate', 'XOM', 'sell', 70, 40, '$15,001 - $50,000'),
        ev('SAMPLE MEMBER E', 'house', 'AMAT', 'buy', 33, 25, '$1,001 - $15,000'),
      ].sort((a, b) => b.txn.localeCompare(a.txn));
    })(),
    polClusters: {},
  },
  // Sample agentic account so the Agentic Portfolio card renders populated in local preview
  // (real runs emit this from agentic-portfolio.json/agentic-positions.json in build-data.mjs).
  /* The self-directed account's REAL recorded equity history — the same shape build-data.mjs writes
     from get_portfolio.total_value, so the Accounts tab's YTD tile and the "This account since …"
     stat render in preview instead of falling back to the modelled figure (which is what they did
     before this account had a series at all). One point per SPY bar date, about six months, so every
     benchmark comparison and score window has its closes. Carries a deposit so the deposit-adjusted
     math is exercised, and an `optionsValue` on each point so the flow inference's options term is
     visible in the fixture. */
  main: (() => {
    const spy = hist.day.SPY || [];
    const held = DAYS.slice(-RECORDED);
    const out = sampleEquity('SAMPLE MAIN', held, { end: totalVal, prev: totalVal - POS.reduce((s, p) => s + (p.px - p.prev) * (+p.quantity), 0),
      drift: 0.09, deposit: 2000, depositAt: held.length - 9 }).map((p) => ({ ...p, optionsValue: -597 }));
    const dates = held.slice(-15);
    /* The self-directed Rebalance Log (Plan tab). Built by running the REAL derivation over a
       synthetic get_equity_orders payload — same reasoning as the agentic ledger fixture above: a
       hand-written `decisions` block would drift from the shipped shape the first time the record
       changes, and the whole point of the fixture is to prove the code path renders. Anchored to the
       SPY bar dates so each row actually finds a benchmark close and the "vs SPY" column is
       exercised rather than showing "—". Deliberately covers all three kinds: a buys-only deploy, a
       sells-only cash raise, and a two-sided rebalance. */
    const orders = (() => {
      const at = (i) => dates[i] + 'T18:00:00Z';   // 14:00 ET — unambiguously that ET date
      const o = (symbol, side, qty, px, i) => ({ symbol, side, state: 'filled', placed_agent: 'user',
        cumulative_quantity: String(qty), average_price: String(px), last_transaction_at: at(i) });
      return { data: { orders: [
        o('NVDA', 'buy', 12, closeOn('NVDA', dates[1]), 1), o('MSFT', 'buy', 4, closeOn('MSFT', dates[1]), 1),     // deploy
        o('IREN', 'sell', 40, closeOn('IREN', dates[6]), 6),                                                       // raise cash
        o('AAPL', 'buy', 10, closeOn('AAPL', dates[11]), 11), o('GLD', 'sell', 6, closeOn('GLD', dates[11]), 11),  // rebalance
        // Excluded by design, so preview proves the filters bite: a DRIP fill and a cancelled order.
        { symbol: 'SPY', side: 'buy', state: 'filled', placed_agent: 'drip', cumulative_quantity: '0.1', average_price: '700', last_transaction_at: at(11) },
        { symbol: 'MSFT', side: 'sell', state: 'cancelled', placed_agent: 'user', cumulative_quantity: '0', average_price: null, last_transaction_at: at(11) },
      ] } };
    })();
    const decisions = gradeDecisions(
      decisionsFromOrders(orders, { spyCloses: spyClosesFrom(spy) }),
      quotes, new Date().toISOString().slice(0, 10));
    return { asOf: new Date().toISOString(), equity: +totalVal.toFixed(2), cash: +cash.toFixed(2),
      optionsValue: -597, positions: POS.map((p) => ({ symbol: p.symbol, qty: +p.quantity, px: p.px })),
      equityHistory: out, decisions };
  })(),
  agentic: (() => {
    // Priced FROM the fixture's own quotes — the real producer prices agentic positions off the
    // same quote table, and two consumer surfaces cross-check them in preview: the day-move hero
    // computes qty×(px − quote prev close), and Account Performance reads equity against the
    // history. Hardcoded px values that disagree with the quotes made the hero show a fake ~+5%
    // day on a flat sample book (and a made-up round equity contradicted "money made").
    const pos = [['SPY', 0.231, 0.006], ['NVDA', 0.770, 0.007], ['V', 0.416, 0.005], ['GOOGL', 0.381, 0.001], ['VTI', 0.402, 0.002]]
      .map(([symbol, qty, gain]) => {
        const px = parseFloat((quotes[symbol] || {}).last_trade_price) || 100;
        return { symbol, qty, avgCost: +(px * (1 - gain)).toFixed(2), px, value: +(qty * px).toFixed(2) };
      });
    const cash = 196.0;
    const equity = +(cash + pos.reduce((s, p) => s + p.value, 0)).toFixed(2);
    return {
    asOf: now.toISOString(),
    cash,
    buyingPower: cash,
    equity,
    positions: pos,
    // Sample research target: the four held names + one not yet opened (LLY), so preview
    // exercises the research-target path, the Targets-to-open strip, and the Flow card's 🎯 tag.
    target: { asOf: now.toISOString().slice(0, 10), method: 'sample', driftTriggerPp: 5, names: [
      { ticker: 'SPY',   weightPct: 30, sector: 'Index', thesis: 'Uncapped index ballast; core hold, not a trade.' },
      // Entry zone deliberately BELOW the fixture's NVDA quote so the Plan page's `above-entry`
      // deferral (and the VTI parking that follows it) actually renders in preview.
      { ticker: 'NVDA',  weightPct: 22, sector: 'Technology', entry: '150 – 160', stop: 138, target: 205, drivers: ['momentum', 'growth'], thesis: 'AI capex cycle leader; sized under the cluster cap.' },
      { ticker: 'V',     weightPct: 18, sector: 'Financial Services', thesis: 'Toll booth on card volume; steady compounder.' },
      { ticker: 'GOOGL', weightPct: 18, sector: 'Communication Services', thesis: 'Search cash flows fund the cloud/AI build.' },
      { ticker: 'LLY',   weightPct: 12, sector: 'Healthcare', entry: '$830 – $850', stop: 790, target: 930, thesis: 'Incretin franchise still supply-constrained.' },
    ],
      // v124: the defensive read finalize-target.mjs now emits. Deliberately SHORT of the 15% floor —
      // this fixture holds no qualifying defensive name (LLY's range disqualifies it, exactly as in the
      // live book), so the Plan tab's Guardrails row renders its ⚠️ shortfall state in preview rather
      // than the silent satisfied one. Set PF_SAMPLE_DEFENSIVE=1 for a book that clears the floor.
      // MANDATE A (2026-09-08): the floor is 0, so the default fixture reports NO shortfall — a preview
      // that still showed "⚠️ short 11.9pp" would contradict the shipped planner. PF_SAMPLE_DEFENSIVE=floor
      // restores a 15% floor so the shortfall/satisfied states stay previewable for the day it comes back.
      defensive: process.env.PF_SAMPLE_DEFENSIVE === 'floor'
        ? { direct: 0, lookThrough: 3.1, total: 3.1, floor: 15, shortfall: 11.9 }
        : process.env.PF_SAMPLE_DEFENSIVE
          ? { direct: 16.4, lookThrough: 3.1, total: 19.5, floor: 0, shortfall: 0 }
          : { direct: 0, lookThrough: 3.1, total: 3.1, floor: 0, shortfall: 0 } },
    // ── Plan-tab (v108) fixtures: the executor/planner state the agentic PLAN page reads. Without
    //    these, local preview shows every card in its empty state and the deferral/parking/ticket
    //    paths go unexercised. Mirrors the shapes build-data.mjs emits from the committed
    //    agentic-parked.json / agentic-pending.json / trade history.
    cashIdleSince: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 4); return d.toISOString().slice(0, 10); })(),
    parked: { vehicle: 'VTI', dollars: 120.4, forNames: ['NVDA'], since: now.toISOString().slice(0, 10) },
    // A cross-account loss (booked in the self-directed book) — the v105 case the wash guard exists
    // for: the IRS window is per taxpayer, so it must block a rebuy in the agentic account too.
    recentLosses: [{ sym: 'GOOGL', date: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 9); return d.toISOString().slice(0, 10); })(), realized: -84.2, account: 'main' }],
    lossSource: 'trades',
    // v121: a graded decision ledger WITH sleeve drivers, so the Rebalance Log's "By research sleeve"
    // strip renders in preview instead of sitting invisible. Built through the REAL gradeDecisions /
    // makeDecision path rather than hand-written, so the fixture can't drift from the shipped shape.
    decisions: (() => {
      const d = (n) => { const x = new Date(now); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };
      const tgt = { names: [
        { ticker: 'SPY', drivers: ['quality'] },
        { ticker: 'NVDA', drivers: ['momentum', 'growth'] },
        { ticker: 'GOOGL', drivers: ['quality', 'valuation'] },
        { ticker: 'LLY', drivers: ['growth'] },
      ]};
      const buy = (sym, dollars, price) => ({ sym, dollars, shares: +(dollars / price).toFixed(3), price });
      const decs = [
        makeDecision({ date: d(38), book: 9000, spyAt: closeOn('SPY', d(38)), target: tgt, rationale: 'initial deploy into the verified target',
          buys: [buy('SPY', 900, closeOn('SPY', d(38))), buy('NVDA', 700, closeOn('NVDA', d(38)))] }),
        makeDecision({ date: d(24), book: 9600, spyAt: closeOn('SPY', d(24)), target: tgt, rationale: 'deposit deployed',
          buys: [buy('GOOGL', 600, 341), buy('NVDA', 400, closeOn('NVDA', d(24)))] }),
        makeDecision({ date: d(11), book: 10050, spyAt: closeOn('SPY', d(11)), target: tgt, rationale: 'drift top-up',
          buys: [buy('LLY', 500, 826), buy('GOOGL', 300, 348)] }),
      ];
      return gradeDecisions(decs, quotes, now.toISOString().slice(0, 10));
    })(),
    // ── v121 fixtures: the surfaces added with the drawdown breaker / regime pacing / sleeve
    //    attribution. A surface that can't be previewed rots (the v116 lesson), so each of these
    //    exists purely so the local preview exercises the new card states.
    //    PF_SAMPLE_DRAWDOWN=soft|hard trips the book-level breaker banner + its guardrail row.
    //    MANDATE A (2026-09-08): the breaker is RELATIVE to SPY, so the fixture must carry the shape the
    //    real module now emits — dd + ddBench + relDd + basis. The soft/hard levels are deliberately a
    //    book that fell only MODERATELY against a market that barely moved: that is the case the relative
    //    breaker exists to catch, and it is the one an absolute breaker would have missed. Getting this
    //    fixture wrong is how a surface rots unnoticed — `make-sample-data.mjs` being internally
    //    inconsistent with the real payload is exactly what hid the v116 margin bug from local preview.
    //    PF_SAMPLE_DRAWDOWN=soft|hard trips the book-level breaker banner + its guardrail row.
    //    PF_SAMPLE_DRAWDOWN=abs exercises the absolute-only fallback (a stale/missing SPY series).
    drawdown: (() => {
      const lvl = String(process.env.PF_SAMPLE_DRAWDOWN || '').toLowerCase();
      const peak = () => { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 21); return d.toISOString().slice(0, 10); };
      if (lvl === 'abs') return { dd: -0.212, ddBench: null, relDd: null, level: 'hard', basis: 'absolute-only',
        peakT: peak(), minRelSincePeak: null, minDdSincePeak: -0.212, points: 39, insufficient: false, benchStale: true,
        note: 'book -21.2% from its peak has breached the -20.0% absolute backstop — new deployment paused and defensive cash raised to 20% of book' };
      if (lvl !== 'soft' && lvl !== 'hard') return { dd: -0.016, ddBench: -0.011, relDd: -0.005, level: 'ok', basis: 'relative',
        peakT: now.toISOString().slice(0, 10), minRelSincePeak: -0.005, minDdSincePeak: -0.016, points: 39, insufficient: false, benchStale: false,
        note: 'book -1.6% from its peak vs benchmark -1.1% over the same window — -0.5pp relative; deployment normal' };
      const dd = lvl === 'hard' ? -0.101 : -0.073, ddBench = -0.012, relDd = +(dd - ddBench).toFixed(4);
      return { dd, ddBench, relDd, level: lvl, basis: 'relative', peakT: peak(),
        minRelSincePeak: relDd, minDdSincePeak: dd, points: 39, insufficient: false, benchStale: false,
        note: `book is ${(relDd * 100).toFixed(1)}pp BEHIND the benchmark since its peak (book ${(dd * 100).toFixed(1)}% vs market ${(ddBench * 100).toFixed(1)}%) — new deployment paused${lvl === 'hard' ? ' and defensive cash raised to 20% of book' : ''}` };
    })(),
    pending: { id: now.toISOString().slice(0, 10) + '-sample', created: now.toISOString().slice(0, 10), status: 'proposed',
      autoEligible: false, turnover: 1420.5, book: equity, taxSummary: { gains: 61.4, losses: -22.8, net: 38.6 },
      legs: { sells: [{ sym: 'V', kind: 'trim', dollars: 62.4 }], buysNow: [{ sym: 'SPY', dollars: 48.1 }, { sym: 'LLY', dollars: 120.6 }], buysT1: [] },
      // Sell-side blocks, so the Plan tab's "Sells held back" list is reachable in preview rather than
      // only appearing on a live ticket. One of each guard: a min-hold on an off-target EXIT (the 08-25
      // case — the exit the planner wanted and the churn governor held at day 13) and a PDT block on a
      // trim of a name bought earlier the same session.
      blockedSells: [
        { sym: 'JPM', kind: 'exit', blocked: 'min-hold', dollars: 1211.37, pl: 1.54, plPct: 0.1,
          until: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })(),
          heldDays: 13, note: 'bought 13d ago (min-hold 14d) — churn guard' },
        { sym: 'NVDA', kind: 'trim', blocked: 'day-trade', dollars: 94.2, pl: null, plPct: null,
          until: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })(),
          heldDays: 0, note: 'bought earlier today — selling now would be a day trade (PDT)' },
      ],
      warnings: ['2 sell(s) held by the 14d min-hold (JPM) — churn guard: positions opened within the window aren\'t flipped by the next research refresh'] },
    /* The block the CONSUMER actually reads (v126). build-data emits this OUTSIDE `pending`, because a
       done/aborted ticket is stripped from `pending` and a finished ticket is precisely when a held-back
       sell still needs explaining. Mirrored here so preview exercises the real path, not the fallback —
       and marked `done` deliberately, which is the 08-25 shape: buys filled, ticket closed, exits still
       held. Kept in step with the `pending.blockedSells` rows above. */
    blockedSells: { ticket: now.toISOString().slice(0, 10) + '-sample', created: now.toISOString().slice(0, 10), status: 'done',
      items: [
        { sym: 'JPM', kind: 'exit', blocked: 'min-hold', dollars: 1211.37, pl: 1.54, plPct: 0.1,
          until: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })(),
          heldDays: 13, note: 'bought 13d ago (min-hold 14d) — churn guard' },
        { sym: 'NVDA', kind: 'trim', blocked: 'day-trade', dollars: 94.2, pl: null, plPct: null,
          until: (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })(),
          heldDays: 0, note: 'bought earlier today — selling now would be a day trade (PDT)' },
      ] },
    // Sample real equity history so the consumer's REAL agentic line, the "Agentic since" stat and the
    // Account Performance card all render. Includes a $250 DEPOSIT (annotated via the running cumFlow,
    // exactly as build-data.mjs infers it) so the deposit-adjusted math is actually exercised in local
    // preview: raw equity jumps, but the time-weighted return must not — and the Value-mode chart shows
    // the contribution step. One point per SPY bar date, so every benchmark comparison has its closes.
    equityHistory: sampleEquity('SAMPLE AGENTIC', DAYS.slice(-RECORDED), { end: equity,
      prev: equity - pos.reduce((s, p) => s + p.qty * (p.px - (+quotes[p.symbol]?.adjusted_previous_close || p.px)), 0),
      drift: 0.08, deposit: 250, depositAt: RECORDED - 7 }),
    };
  })(),
};

// Smart Money scorecard sample (v175): two synthetic mark days so the "Who's good" board, person track
// record and per-trade lines render in preview. Prices are invented for layout only.
{
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const syms = ['SPY', 'NVDA', 'GOOGL', 'MSFT', 'LLY', 'XOM', 'AMAT'];
  const moved = { SPY: 0.02, NVDA: 0.069, GOOGL: 0.092, MSFT: -0.022, LLY: 0.064, XOM: -0.052, AMAT: -0.021 };
  const p1 = Object.fromEntries(syms.map((s) => [s, quotes[s] ? +quotes[s].last_trade_price : 186]));
  const p0 = Object.fromEntries(syms.map((s) => [s, +(p1[s] / (1 + moved[s])).toFixed(2)]));
  let perf = updatePerf(null, data.flow, p0, { asOf: day(12) });
  perf = updatePerf(perf, data.flow, Object.fromEntries(syms.map((s) => [s, p1[s]])), { asOf: day(0) });
  data.flow.perf = { ...perf, trades: perf.trades.map((t) => ({ ...t, res: tradeResult(t) })) };
  data.flow.scoreboard = scoreboard(perf, { minScored: 2 });
}
globalThis.Date = RealDate;
await emit(data);
console.log('  sample:', Object.keys(recorded).length, 'recorded (incl. AV macro/fundamentals/earnings) ·',
  Object.keys(quotes).length, 'quotes ·', Object.keys(hist.day).length, 'daily ·', Object.keys(hist.month).length, 'monthly histories ·',
  picks.candidates.length, 'picks (top:', picks.picks.map((p) => p.ticker).join('/') + ')');
