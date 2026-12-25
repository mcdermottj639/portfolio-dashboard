// INTEGRATION check of build-data.mjs — runs the real script against fixture raw/ inputs and a
// plaintext prior data.json, then asserts the carry-forward + guard behavior that has bitten us:
//   · a fresh EMPTY bars array must NOT wipe the carried-forward hist series
//   · quotes carry forward per-symbol (a missing symbol keeps its last price, not $0)
//   · a run with NO picks (and no prior picks) must still publish (the post-emit log guard)
//   · the social-pages sidecar is reused instead of a live ApeWisdom fetch
//   · alerts.json records a ±7% day-move crossing for a held name
//   · flow sidecars land in data.flow and carry forward per-symbol (this path referenced an
//     out-of-scope variable once — an empty fixture would not have caught it)
//
// The repo's real data.json is backed up and restored (even on failure) — this test writes a
// PLAINTEXT data.json while it runs, so never commit mid-test. No network, no MCP.
// Run: node producer/build-data.test.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { avKey } from './av.mjs';
import { etDate } from './market.mjs';
import ApexReview from '../ui/apex-review.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DATA = join(ROOT, 'data.json');
const RAW = join(__dirname, 'raw');
const BAK = join(RAW, '.data.json.testbak'); // raw/ is gitignored — safe scratch for the backup

let pass = 0, fail = 0;
const eq = (label, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; } else { fail++; console.error(`✗ ${label}\n    got  ${g}\n    want ${w}`); } };

const q = (last, prev) => ({ last_trade_price: String(last), adjusted_previous_close: String(prev), previous_close: String(prev) });
const bars = (n, base) => Array.from({ length: n }, (_, i) => ({ begins_at: `2026-06-${10 + i}T13:30:00Z`, close_price: String(base + i), interpolated: false }));
// A dated run of daily bars starting `from` (YYYY-MM-DD), one calendar day apart — needed for the
// v141 tail-merge fixture, where the series is long enough to cross a month boundary.
const dayBars = (n, from, base) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
  return { begins_at: `${d.toISOString().slice(0, 10)}T13:30:00Z`, close_price: String(base + i), interpolated: false };
});

// The self-directed Rebalance Log only DERIVES days inside the broker fetch window (FETCH_DAYS = 120
// in maindecisions.mjs), so the two "in-window" fixture days must be anchored to the run date, not
// hard-coded — the original 2026-06-11/12 dates aged past the window on 2026-10-10 and the test went
// red on every push with nothing wrong in the product. D2 is the two-sided day, D1 the evening before.
const todayISO = () => new Date().toISOString().slice(0, 10);
const relDay = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const D1 = relDay(41), D2 = relDay(40);
const venueTime = '2026-01-06T15:06:08.123456789Z';
const tradeTime = '2026-01-06T15:06:08.123Z';
const older = { ...q(19, 20), last_trade_at: '2026-01-06T15:05:00Z', ask_price: '19.05' };
const newer = { ...q(24, 20), venue_last_trade_time: venueTime, ask_price: '24.05' };
const conflict = { ...newer, last_trade_price: '19' };
const untimed = { ...q(19, 20) };
// A 5-bar daily series centred on D2 (D2 is index 2 → close base+2), so spyAt reads base+2 on D2.
const barsAround = (base) => Array.from({ length: 5 }, (_, i) => ({ begins_at: `${relDay(42 - i)}T13:30:00Z`, close_price: String(base + i), interpolated: false }));

const FIXTURES = {
  // Synthetic Robinhood payout email (PRODUCER.md step 2e) — reaches the encrypted Settled ledger.
  'predict-mail-search.json': { threads: [{ id: 'synthmail01' }] },
  'predict-mail-synthmail01.json': { id: 'synthmail01', date: '2026-10-25T20:12:54Z', sender: 'noreply@robinhood.com',
    subject: 'Your $30.00 payout is available', viewUrl: 'https://mail.google.com/mail/#all/synthmail01',
    plaintextBody: '<div><b>Amount</b>: $30.00<br><b>Contract</b>: Yes Team A, Yes Team B<br><b>Quantity</b>: 30 Yes</div>' +
      '<a href="https://applink.robinhood.com/event_contract_payout?contract_id=11111111-2222-4333-8444-555555555555">View payout</a>' },
  'prediction-account.json': {schemaVersion:1,source:'robinhood',asOf:'2026-09-01T12:00:00Z',
    historyStart:'2026-01-01',historyComplete:true,coverage:{balance:true,positions:true,transactions:true,fees:true},
    balance:{value:21,availableCash:21},positions:[],transactions:[]},
  // The self-directed account. The recorded EQUITY is the brokerage book — equity_value + options_value
  // + cash = 1000 — not `total_value`: v116 is why the loan-bearing `cash` term is in there
  // (equity_value alone is gross long market value), and v143 is why it is not read off `total_value`,
  // which on this broker INCLUDES the derivatives sleeves. The 288.75 event-contract sleeve below is
  // what makes the two differ here, so this fixture actually exercises the carve-out: `total_value`
  // is 1288.75 while the recorded equity must still be 1000. options_value rides along so the flow
  // inference can subtract an options mark move rather than reading it as a transfer.
  'portfolio.json': { data: { total_value: '1288.75', equity_value: '1200.00', options_value: '-840', cash: '640.00',
                              event_contracts_value: '288.75', futures_value: '0', crypto_value: '0' } },
  'positions.json': { data: { positions: [{ symbol: 'AAA', quantity: '1', average_buy_price: '95' }] } },
  // Of the held names, fresh quotes cover AAA only. BBB must carry forward.
  // AAA jumps to +9.1% on the day (prior snapshot had it at +1.0%) → a day-move alert must fire.
  'quotes-1.json': { data: { results: [
    { symbol: 'AAA', ...q(108, 99) },
    { symbol: 'VNU', quote: { symbol: 'VNU', ...q(21, 20), venue_last_trade_time: venueTime,
      last_non_reg_trade_price: '22', venue_last_non_reg_trade_time: '2026-01-06T21:20:00Z' } },
    { symbol: 'STD', ...q(21, 20), last_trade_at: tradeTime, stale: false, trading_halted: false },
    { symbol: 'SAME', ...q(21, 20), last_trade_at: '2026-01-06T10:06:08.123-05:00', venue_last_trade_time: venueTime },
    { symbol: 'DIFF', ...q(21, 20), last_trade_at: tradeTime, venue_last_trade_time: '2026-01-06T15:07:08Z' },
    { symbol: 'BROKE', ...q(21, 20), last_trade_at: tradeTime, venue_last_trade_time: 'unknown' },
    { symbol: 'BAD', ...q(21, 20), venue_last_trade_time: '2026-02-30T15:06:08Z' },
    { symbol: 'LOCAL', ...q(21, 20), venue_last_trade_time: '2026-01-06T15:06:08' },
    { symbol: 'AHEAD', ...q(21, 20), venue_last_trade_time: '2999-01-06T15:06:08Z' },
    { symbol: 'EXT', ...q(21, 20), venue_last_non_reg_trade_time: venueTime },
    { symbol: 'NOPX', last_non_reg_trade_price: '22', venue_last_trade_time: venueTime },
    { symbol: 'HEX', ...newer, last_trade_price: '0x15' },
    { symbol: 'STALE', stale: true, quote: { symbol: 'STALE', ...newer } },
    { symbol: 'HALT', quote: { symbol: 'HALT', ...newer, trading_halted: true } },
    { symbol: 'HALTW', trading_halted: true, quote: { symbol: 'HALTW', ...newer } },
    { symbol: 'STALEI', quote: { symbol: 'STALEI', ...newer, stale: true } },
    { symbol: 'FLAG', ...newer, trading_halted: 'true' },
    { symbol: 'CASE', ...older }, { symbol: 'case', ...newer },
    { symbol: 'SPACE ', ...newer }, { symbol: 'SPACE', ...older },
    { symbol: 'OUTER', ...newer },
    { symbol: 'OUTER', quote: { symbol: 'INNER', ...q(21, 20), venue_last_trade_time: venueTime } },
    { symbol: 'INNER', ...newer },
    { symbol: 'LATE', ...older }, { symbol: 'LATE', ...newer },
    { symbol: 'EARLY', ...newer }, { symbol: 'EARLY', ...older },
    { symbol: 'CROSS', ...newer }, { symbol: 'REV', ...older },
    { symbol: 'TIE', ...newer }, { symbol: 'FLIP', ...conflict },
    { symbol: 'GAP', ...newer }, { symbol: 'HOLE', ...untimed },
    { symbol: 'AGREE', ...newer },
  ] } },
  'quotes-2.json': { data: { results: [
    { symbol: 'CROSS', ...older }, { symbol: 'REV', ...newer },
    { symbol: 'TIE', ...conflict }, { symbol: 'FLIP', ...newer },
    { symbol: 'GAP', ...untimed }, { symbol: 'HOLE', ...newer },
    { symbol: 'AGREE', ...newer, last_trade_price: '24.000' },
  ] } },
  // Fresh day-hist returns AAA with EMPTY bars — must not clobber the carried series.
  'hist-day-1.json': { data: { results: [{ symbol: 'AAA', bars: [] }] } },
  // v141 TAIL MERGE. TTT carries a 150-bar series forward from the prior snapshot; this run fetches
  // only a 7-bar TAIL (3 dates it already holds + 4 genuinely new). The old whole-array spread would
  // have replaced 150 bars with 7 — the wide bench is only affordable because this no longer happens.
  'hist-day-2.json': { data: { results: [{ symbol: 'TTT', bars: dayBars(7, '2026-05-29', 2147) }] } },
  // v252: the SAME symbol in a second raw file (a held-name seed beside the tail). The two must be
  // unioned; last-file-wins would leave whichever file sorted last. Two dates the tail does not carry.
  'hist-day-held-1.json': { data: { results: [{ symbol: 'TTT', bars: dayBars(2, '2026-06-20', 3000) }] } },
  // Sidecar as picks-build would leave it — build-data must reuse it (no live ApeWisdom fetch).
  'social-pages.json': { asOf: '2026-07-02T14:00:00.000Z', source: 'apewisdom', rows: [
    { ticker: 'AAA', name: 'Aaa Inc', rank: '12', mentions: '50', mentions_24h_ago: '40' },
  ] },
  // Agentic account: fresh fetch holds 10 sh AAA (priced @108 from quotes-1) + $2000 cash. The prior
  // snapshot held the SAME 10 sh @100 with only $50 cash → equity 1050 → 3080. The $8/sh price move
  // accounts for +$80; the remaining ~$1950 is a DEPOSIT and must be inferred into cumFlow, not return.
  'agentic-portfolio.json': { data: { cash: '2000.00', buying_power: '2000.00' } },
  'agentic-positions.json': { data: { positions: [{ symbol: 'AAA', quantity: '10', average_buy_price: '95' }] } },
  // Broker-reported realized P&L, per account and per asset class (get_realized_pnl). Both accounts
  // are present, so data.realized must carry the split AND all-account totals.
  'realized-main.json': { data: { window: '2026-01-01..2026-07-02', data_points: [
    { realized_gain: '5218.40', number_of_trades: 512 }, { realized_gain: null, number_of_trades: 0 },
  ], total_returns: '5218.40' } },
  'realized-main-opt.json': { data: { data_points: [{ realized_gain: '700', number_of_trades: 3 }], total_returns: '700' } },
  'realized-agentic.json': { data: { data_points: [{ realized_gain: '233.18', number_of_trades: 5 }], total_returns: '233.18' } },
  // Real closing trades for the agentic account — the wash-sale ledger's authoritative source. One
  // loss (CCC), one gain (AAA, must be ignored). The prior snapshot's INFERRED 'ZZZ' entry has no
  // matching trade and must be dropped rather than keep blocking a buy for 30 days.
  // EEE is a DE-MINIMIS loss (−$1.01, the real 2026-09-02 VTI figure): under WASH_MIN_LOSS, so it must
  // never reach the ledger and never block a buy. That penny was gating a $29.25 target buy for 30 days.
  'agentic-trades.json': { data: { account_number:'3900', span:'3month', trades: [
    { timestamp: new Date(Date.now() - 3 * 24 * 3600e3).toISOString(), symbol: 'CCC', side: 'sell', quantity: '2', price: '41.10', realized_gain: '-118.40' },
    { timestamp: new Date(Date.now() - 2 * 24 * 3600e3).toISOString(), symbol: 'AAA', side: 'sell', quantity: '1', price: '108.00', realized_gain: '12.00' },
    { timestamp: new Date(Date.now() - 2 * 24 * 3600e3).toISOString(), symbol: 'EEE', side: 'sell', quantity: '1', price: '377.04', realized_gain: '-1.01' },
  ] } },
  // The SELF-DIRECTED book's closing trades (v105) — its losses must land in the SAME ledger tagged
  // 'main' (the cross-account wash guard: the real Jul-29 NVDA loss the agentic executor rebought
  // through on Aug-11). The gain must be ignored like any other.
  // The SELF-DIRECTED account's filled equity orders — the source the Rebalance Log is DERIVED from
  // (there is no executor on this side to append a ledger, so the broker's own order history is the
  // record). One two-sided day → a 'rebalance'; a DRIP fill and a cancelled order that must both be
  // dropped; a fill timestamped 02:00Z which is really the PREVIOUS evening in ET.
  'main-orders.json': { data: { orders: [
    { symbol: 'AAA', side: 'buy', state: 'filled', placed_agent: 'user', cumulative_quantity: '4', average_price: '100.00',
      created_at: `${D1}T20:00:00Z`, last_transaction_at: `${D2}T17:00:00Z` },
    { symbol: 'BBB', side: 'sell', state: 'filled', placed_agent: 'user', cumulative_quantity: '3', average_price: '52.00',
      created_at: `${D2}T14:00:00Z`, last_transaction_at: `${D2}T18:00:00Z` },
    { symbol: 'SPY', side: 'buy', state: 'filled', placed_agent: 'drip', cumulative_quantity: '0.1', average_price: '600.00',
      last_transaction_at: `${D2}T18:00:00Z` },
    { symbol: 'AAA', side: 'sell', state: 'cancelled', placed_agent: 'user', cumulative_quantity: '0', average_price: null,
      last_transaction_at: `${D2}T18:00:00Z` },
    { symbol: 'AAA', side: 'buy', state: 'filled', placed_agent: 'user', cumulative_quantity: '2', average_price: '96.00',
      last_transaction_at: `${D2}T02:00:00Z` },
  ] } },
  'main-trades.json': { data: { account_number:'0741', span:'3month', trades: [
    { timestamp: new Date(Date.now() - 4 * 24 * 3600e3).toISOString(), symbol: 'MMM', side: 'sell', quantity: '48', price: '195.53', realized_gain: '-592.13' },
    { timestamp: new Date(Date.now() - 2 * 24 * 3600e3).toISOString(), symbol: 'DDD', side: 'sell', quantity: '5', price: '210.00', realized_gain: '250.00' },
    // A PREDICTION-MARKET settlement: blank symbol, blank side (the real Robinhood shape). It pays
    // into cash with no position to explain it, so the deposit inference would book it as funding
    // and the consumer's time-weighted return would drop the profit. Inside this step's window.
    { timestamp: new Date(Date.now() - 3 * 3600e3).toISOString(), symbol: '', side: '', quantity: '1680', price: '1', realized_gain: '15.00' },
    // A LOSING one, dated before the prior snapshot: outside the flow step (so it must not shrink
    // this run's inferred deposit) but inside the 31-day wash window — and a bet is not a security,
    // so it must never reach the wash-sale ledger either.
    { timestamp: new Date(Date.now() - 5 * 24 * 3600e3).toISOString(), symbol: '', side: '', quantity: '500', price: '0', realized_gain: '-500.00' },
  ] } },
};

/* ── Daily-Picks track record (2026-09-09) ────────────────────────────────────────────────────────
   The card graded archived picks on the phone by walking data.hist.day, and that series goes STALE
   PER SYMBOL — so an episode whose prices simply stopped was rendered "still open", and the live
   snapshot reported a 0% hit rate built out of names nobody had graded. Grading moved into the
   producer so a resolved outcome can be FROZEN into the snapshot. Three things are pinned below,
   and each is reachable ONLY if the wiring is real: a resolved episode, an UNMEASURED one (the
   abstention — it cannot be produced by a symbol whose bars reach), and a frozen prior outcome
   surviving with no bars at all. */
const dayISO = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const pkBars = (fromDaysAgo, closes) => closes.map((c, i) => ({ begins_at: dayISO(fromDaysAgo - i) + 'T13:30:00Z', close_price: String(c) }));
const PK_HISTORY = [
  // GRD: bars run right up to the present and cross TP1 → resolves on merit.
  { ts: dayISO(20), date: dayISO(20), picks: [{ ticker: 'GRD', basePrice: 100, entry: '$100', entryRef: 100, tp1: 110, tp2: 200, sl: 80, signal: 'BUY' }] },
  // STL: bars stop three days after the scan → UNMEASURED, and inside the horizon, so the producer
  // must ALSO list it in grades.universe as a symbol whose prices need refreshing.
  { ts: dayISO(20), date: dayISO(20), picks: [{ ticker: 'STL', basePrice: 50, entry: '$50', entryRef: 50, tp1: 60, tp2: 70, sl: 40, signal: 'BUY' }] },
  // FRZ: no bars at all any more. Its outcome was stamped on an earlier run and must survive.
  { ts: dayISO(30), date: dayISO(30), picks: [{ ticker: 'FRZ', basePrice: 10, entry: '$10', entryRef: 10, tp1: 12, tp2: 14, sl: 8, signal: 'BUY' }] },
];
const PK_GRADES_PRIOR = { asOf: dayISO(1), horizonDays: 60, episodes: [
  { key: 'FRZ|' + dayISO(30), sym: 'FRZ', firstTs: dayISO(30), lastTs: dayISO(30), count: 1,
    status: 'TP2', resolved: true, entry: 10, exitPx: 14, ret: 40, retAsOf: dayISO(25), retBasis: 'exit' },
], stats: {} };

const prior = {
  schemaVersion: 1,
  generatedAt: new Date(Date.now() - 24 * 3600e3).toISOString(),
  generatedAtLabel: 'test prior',
  quotes: { AAA: q(100, 99), BBB: q(55, 54), SPY: q(660, 655) },
  // SPY's bars straddle D2 (close 602 there) so the derived Rebalance Log can stamp spyAt; they still
  // end >5 days before today, so the drawdown breaker's stale-bench check below is unchanged.
  hist: { day: { AAA: bars(5, 95), BBB: bars(5, 50), SPY: barsAround(600), TTT: dayBars(150, '2026-01-02', 1000),
    GRD: pkBars(20, [100, 103, 106, 109, 112, 115, 118]), STL: pkBars(20, [50, 50.5, 51, 51.5]) },
    month: { AAA: bars(3, 80) } },
  // No `candidates` on purpose — the no-picks log guard above must still hold while the track
  // record (which lives on `history`) is graded.
  picks: { ts: '2026-07-01', date: 'July 1, 2026', history: PK_HISTORY, grades: PK_GRADES_PRIOR },
  recorded: {
    // v141 FMP rotation clock: BBB was refreshed by the ext providers on a previous day. This run's
    // ext sidecars cover AAA only, and the Robinhood synth rebuilds BBB's overview — the stamp must
    // SURVIVE that, or BBB reads as never-refreshed and jumps the rotation queue ahead of names that
    // genuinely have never been covered.
    [avKey('COMPANY_OVERVIEW', { symbol: 'BBB' })]: { structuredContent: {
      // Deliberately NOT AV-rich (no ForwardPE/EPS/RevGrowth), so the existing accumulation guard
      // does NOT fire and the carry-forward of the stamp itself is what is being exercised.
      Symbol: 'BBB', Sector: 'Technology', PERatio: '19', _extAsOf: '2026-08-01' } },
  },
  agentic: {
    asOf: new Date(Date.now() - 24 * 3600e3).toISOString(), cash: 50, buyingPower: 50, equity: 1050,
    positions: [{ symbol: 'AAA', qty: 10, avgCost: 95, px: 100, value: 1000 }],
    // Five points so the drawdown breaker has enough to establish a peak (DD_MIN_POINTS) — the LAST
    // point is the one the deposit inference below differences against, so it is unchanged.
    equityHistory: [
      { t: '2026-06-24', equity: 1040, cumFlow: 0 }, { t: '2026-06-25', equity: 1044, cumFlow: 0 },
      { t: '2026-06-26', equity: 1046, cumFlow: 0 }, { t: '2026-06-27', equity: 1048, cumFlow: 0 },
      { t: '2026-07-01', equity: 1050, cumFlow: 0 },
    ],
    // A phantom entry from the old position-diff inference (a wrong-account fetch booked it).
    recentLosses: [{ sym: 'ZZZ', date: new Date(Date.now() - 5 * 24 * 3600e3).toISOString().slice(0, 10), avgCost: 50, exitPx: 44 }],
  },
  // Self-directed account, one day back: equity 900 holding 1 sh AAA @100. Today it is 1000 with AAA
  // at 108 — only +$8 of that is price, so ~$92 is an external deposit and must land in cumFlow
  // rather than in the account's return.
  main: {
    asOf: new Date(Date.now() - 24 * 3600e3).toISOString(), equity: 900, cash: 543, optionsValue: -840,
    positions: [{ symbol: 'AAA', qty: 1, px: 100 }],
    // `sleeveValue` present ⇒ this series is already on the brokerage basis, so the one-time
    // perimeter shift must NOT fire and the deposit below is measured cleanly. (The shift itself,
    // including that it fires exactly once and survives ~13 same-day re-runs, is pinned in
    // equityseries.test.mjs.)
    equityHistory: [{ t: '2026-07-01', equity: 900, cumFlow: 0, optionsValue: -840, sleeveValue: 288.75 }],
    // The accumulated Rebalance Log. raw/ is wiped every run and the fetch only covers a window, so
    // the snapshot is the only place older records can live. The 2026-01 record is OUTSIDE the sweep
    // window and must survive untouched; the D1 one is INSIDE it and the fresh derivation
    // must replace it wholesale rather than leaving a phantom day the broker no longer reports.
    decisions: { decisions: [
      { id: `${D1}-sd`, date: D1, kind: 'deploy', source: 'orders', spyAt: 601,
        trades: [{ sym: 'PHANTOM', side: 'BUY', dollars: 10, priceAt: 10 }] },
      { id: '2026-01-15-sd', date: '2026-01-15', kind: 'deploy', source: 'orders', spyAt: 580,
        trades: [{ sym: 'AAA', side: 'BUY', dollars: 500, priceAt: 90 }] },
    ], stats: {} },
  },
  // The stale owner-typed margin-only figure the broker fetch must supersede.
  realized: { year: '2026 YTD', equity: 3026, options: 0, total: 3026, approx: true },
  // av last landed data on an earlier day and does NOT run this run — its stamp must survive, or the
  // once/day gate would clear itself and re-fetch on the very next run.
  fetchDays: { av: '2026-07-30' },
  // v141 FMP rotation clock: BBB was refreshed by the ext providers on a previous day. This run's
  // ext sidecars cover AAA only, and the RH-synth path rebuilds BBB's overview — the stamp must
  // SURVIVE that, or BBB reads as never-refreshed and jumps the rotation queue ahead of names that
  // genuinely have never been covered.

  // BBB was scored on an earlier run and is NOT re-fetched this run — it must carry forward.
  flow: { asOf: '2026-07-01', symbols: {
    BBB: { sym: 'BBB', asOf: '2026-07-01', flow: { score: 6.1, coverage: ['revision', 'insider'], components: { revision: 7, insider: 4.8 } } },
  }, polEvents: [
    { filer: 'FILER A', sym: 'LMT', side: 'buy', txn: relDay(30), chamber: 'house', lag: 40 },
    { filer: 'FILER B', sym: 'LMT', side: 'buy', txn: relDay(25), chamber: 'house', lag: 40 },
  ] },
};

// Fresh flow sidecar for AAA only (flow-fetch.mjs writes these into raw/flow/<SYM>.json).
const FLOWDIR = join(RAW, 'flow');
const EXTDIR = join(RAW, 'ext-fund');
const FLOW_FIXTURE = {
  sym: 'AAA', asOf: '2026-07-02',
  flow: { score: 7.4, coverage: ['revision', 'insider', 'surprise'], components: { revision: 8.2, insider: 7.0, surprise: 6.2 } },
  revision: { score: 8.2, level: 8.1, delta: 0.24, analysts: 41 },
  insider: { score: 7.0, buyers: 3, sellers: 0, cluster: 'buy', filings: 3 },
  surprise: { score: 6.2, avgSurprisePct: 2.9, positives: 3, quarters: 4 },
};

// Congressional ledger (dates relative to today — polflow retains 120 days, so fixed dates expire): the poll re-serves one row the prior snapshot already holds (the rolling 25-row
// window does this constantly) plus one genuinely new filer. Dedup must keep the ledger at 3, and the
// third distinct filer must tip LMT into a cluster.
const pol = (filer, sym, side, txn) => ({ filer, sym, side, txn, chamber: 'house', lag: 40 });
const POLFLOW_FIXTURE = { asOf: '2026-07-02', events: [
  pol('FILER B', 'LMT', 'buy', relDay(25)),   // duplicate of one already in `prior`
  pol('FILER C', 'LMT', 'buy', relDay(22)),   // new → third distinct filer → cluster
] };

const hadData = existsSync(DATA);
mkdirSync(RAW, { recursive: true });
if (hadData) copyFileSync(DATA, BAK);
const fixturePaths = Object.keys(FIXTURES).map((f) => join(RAW, f));

// The COMMITTED rebalance ticket (v126). Swapped for a fixture and restored in `finally`, like data.json
// — it lives in producer/, not raw/, so it must be put back. Status is deliberately `done`: build-data
// strips a done ticket out of `data.agentic.pending`, and that is exactly when a held-back sell still
// needs explaining (the 2026-08-25 ticket closed the moment its buys filled while both exits sat
// blocked). If `blockedSells` ever hitches back onto `pending`, this fixture catches it.
const TICKET = join(__dirname, 'agentic-pending.json');
const TBAK = join(RAW, '.agentic-pending.testbak');
const hadTicket = existsSync(TICKET);
if (hadTicket) copyFileSync(TICKET, TBAK);

// The COMMITTED self-directed owner overlay (producer/main-decisions.json) is merged into EVERY build
// unconditionally and is never swept, so whatever it holds lands in data.main.decisions regardless of
// the orders fixture. Since 2026-08-31 it also carries 13 recovered REAL records (a narrow orders fetch
// had deleted them from the snapshot), which means it now injects real June/July history into this
// fixture and made three assertions here fail — the DRIP filter, the ET-day grouping and the ordering
// all read the overlay's records instead of the synthetic ones. Move it aside so the fixture is
// hermetic; the overlay's own merge behaviour is covered by maindecisions.test.mjs.
const OVERLAY = join(__dirname, 'main-decisions.json');
const OBAK = join(RAW, '.main-decisions.testbak');
const hadOverlay = existsSync(OVERLAY);
if (hadOverlay) { copyFileSync(OVERLAY, OBAK); unlinkSync(OVERLAY); }
const farFuture = '2099-01-01', longPast = '2020-01-01';
writeFileSync(TICKET, JSON.stringify({
  id: 'TEST-TICKET', created: '2026-07-31', status: 'done', completedAt: '2026-07-31T14:00:00Z', turnover: 100, planHash: 's[]b[]t[]',
  history: [{ at: '2026-07-31', to: 'proposed' }, { at: '2026-07-31', to: 'confirmed' }, { at: '2026-07-31', to: 'done' }],
  legs: { sells: [], buysNow: [], buysT1: [] },
  blockedSells: [
    { sym: 'AAA', kind: 'exit', blocked: 'min-hold', dollars: 500, until: farFuture, heldDays: 13, note: 'still held' },
    { sym: 'BBB', kind: 'trim', blocked: 'day-trade', dollars: 40, until: longPast, note: 'already cleared' },
  ],
}));

let stdout = '';
try {
  writeFileSync(DATA, JSON.stringify(prior));
  // A confirmed long-option expiry must not manufacture a stock rebuy block.
  const expiryStamp = new Date(Date.now() - 2 * 86400e3).toISOString();
  const expiryRow = {symbol:'OPTLOSS', side:'', quantity:'1', price:'0', realized_gain:'-100', timestamp:expiryStamp};
  const { pnlExpiryCandidates } = await import('./option-history.mjs');
  const expiryId = pnlExpiryCandidates([expiryRow])[0].id;
  FIXTURES['main-trades.json'].data.trades.push(expiryRow);
  FIXTURES['options.json'] = {incomeHistory:{events:[{id:expiryId, source:'robinhood_pnl_trade_history',
    option_id:'exact-long-contract', type:'expiration', state:'confirmed', date:expiryStamp,
    quantity:1, realized_gain:-100, total_cash_amount:0, equity_components:[]}]}};
  for (const [f, obj] of Object.entries(FIXTURES)) writeFileSync(join(RAW, f), JSON.stringify(obj));
  // Earnings dates for the Analyze page: this run's saved calendar, 31 days and then 14 more.
  const earnDay = n => { const d = new Date(etDate(new Date()) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const earnFiles = [join(RAW, 'analyze-earnings-1.json'), join(RAW, 'analyze-earnings-2.json')];
  const earnRow = (symbol, date, verified) => ({ symbol, year: 2027, quarter: 1, eps: { estimate: '2.500000', actual: null }, report: { date, timing: 'am', verified } });
  writeFileSync(earnFiles[0], JSON.stringify({ request: { symbols: ['AAA', 'BBB', 'CCC'], start_date: earnDay(0), days: 31 },
    payload: { data: { results: [earnRow('AAA', earnDay(9), true)] }, guide: 'text' } }));
  writeFileSync(earnFiles[1], JSON.stringify({ request: { symbols: ['AAA', 'BBB', 'CCC'], start_date: earnDay(31), days: 14 },
    payload: { data: { results: [earnRow('BBB', earnDay(35), false)] }, guide: 'text' } }));
  fixturePaths.push(...earnFiles);
  mkdirSync(FLOWDIR, { recursive: true });
  writeFileSync(join(FLOWDIR, 'AAA.json'), JSON.stringify(FLOW_FIXTURE));
  writeFileSync(join(FLOWDIR, '_polflow.json'), JSON.stringify(POLFLOW_FIXTURE));
  // A fresh ext-fund sidecar this run → the extfund fetch-day stamp must be set to today.
  mkdirSync(EXTDIR, { recursive: true });
  writeFileSync(join(EXTDIR, 'overview-AAA.json'), JSON.stringify({ structuredContent: { Symbol: 'AAA', EPS: '4.20', ForwardPE: '18.5' } }));
  // BBB gets NO ext sidecar this run but IS rebuilt by the Robinhood synth below, so its carried
  // `_extAsOf` is the thing under test.
  writeFileSync(join(RAW, 'holdings-fund.json'), JSON.stringify({ data: { results: [
    { symbol: 'BBB', sector: 'Technology', pe_ratio: '20', market_cap: '1000000' },
  ] } }));

  // PF_PASSPHRASE stripped → plaintext in, plaintext out (dev mode). Throws on non-zero exit —
  // which is itself the regression test for the old unguarded data.picks.candidates.length crash.
  stdout = execFileSync(process.execPath, [join(__dirname, 'build-data.mjs'), 'integration test','ACCT','--offline-archive'],
    { env: { ...process.env, PF_PASSPHRASE: '' }, cwd: ROOT, encoding: 'utf8', stderr: 'pipe' });

  const out = JSON.parse(readFileSync(DATA, 'utf8'));
  eq('explicit Predict account is normalized into the account snapshot', out.predictions.balance.value, 21);
  eq('saved earnings calendar gives each name its next report date', out.earnings,
    { AAA: { date: earnDay(9), when: 'am', eps_est: 2.5, verified: true }, BBB: { date: earnDay(35), when: 'am', eps_est: 2.5, verified: false } });
  eq('the calendar records which names were asked and through which day',
    [out.earningsWindow.from, out.earningsWindow.through, out.earningsWindow.symbols, out.earningsWindow.asOf === out.generatedAt],
    [earnDay(0), earnDay(44), ['AAA', 'BBB', 'CCC'], true]);
  eq('Predict capture timestamp is not the build timestamp', out.predictions.asOf, '2026-09-01T12:00:00Z');
  eq('payout email reaches the encrypted Settled ledger as one combo, gross only',
    [out.predictionSettlements.summary.payouts, out.predictionSettlements.summary.grossReceived, out.predictionSettlements.records[0].legs.length,
     out.predictionSettlements.records[0].net, out.predictionSettlements.mailbox.status], [1, 30, 2, null, 'read']);
  eq('empty fresh bars do NOT wipe carried hist', out.hist.day.AAA.length, 5);
  // Bars are compacted at build time (histbars.mjs) — hist was 91% of the snapshot and the
  // snapshot is an encrypted blob committed ~13x/day to a public repo. This assertion keeps
  // its original intent (the carried-forward series still holds the right close) but reads it
  // through the SAME coalescing every real consumer uses, so it holds under either shape.
  const bar0 = out.hist.day.AAA[0];
  eq('carried hist content intact', Number(bar0.close_price ?? bar0.c), 95);
  eq('carried hist bars are compacted', bar0.t, '2026-06-10T13:30:00Z');
  eq('provably-unread bar fields are not written',
    JSON.stringify([bar0.open_price, bar0.session]), '[null,null]');
  // interpolated:false carried ~22 bytes on 88.7% of bars to say nothing; absent is equally falsy.
  eq('interpolated:false is not written', bar0.interpolated, undefined);
  eq('unfetched symbol hist carries forward', out.hist.day.BBB.length, 5);
  eq('month hist carries forward', out.hist.month.AAA.length, 3);
  // v141: the 7-bar tail glues onto the 150-bar carried series (3 dates overlap, 4 are new).
  {
    const tt = out.hist.day.TTT;
    eq('a 7-bar tail AND a second raw file for the same symbol both merge onto the carried series', tt.length, 156);
    eq('…the second file is not dropped by the first (v252 union across raw files)', tt.some((b) => Number(b.c ?? b.close_price) === 3001), true);
    eq('…with no duplicated dates', tt.length, new Set(tt.map((b) => String(b.t ?? b.begins_at).slice(0, 10))).size);
    eq('…sorted ascending', tt.map((b) => String(b.t).slice(0, 10)).join() === [...tt.map((b) => String(b.t).slice(0, 10))].sort().join(), true);
    eq('…the fresh bar wins its shared date', Number(tt[147].c ?? tt[147].close_price), 2147);
    eq('…and the head of the carried series is untouched', Number(tt[0].c ?? tt[0].close_price), 1000);
  }
  // v252: AAA is HELD and its only bars are months old, so the snapshot must say so by name.
  eq('a held name with no recent daily bars is named in refreshInputs.missing',
    (out.refreshInputs.missing || []).some((m) => /^holdings-history: .*\bAAA\b/.test(m)), true);
  eq('…and the run is marked partial', out.refreshInputs.status, 'partial');
  eq('fresh quote wins', out.quotes.AAA.last_trade_price, '108');
  eq('regular venue time retained at full source precision', out.quotes.VNU.venue_last_trade_time, venueTime);
  for (const sym of ['VNU', 'STD', 'SAME']) eq(sym+' uses the regular trade instant', out.quotes[sym].last_trade_at, tradeTime);
  for (const sym of ['LATE', 'EARLY', 'CROSS', 'REV', 'AGREE']) {
    const row = out.quotes[sym];
    eq(sym+' keeps the newest complete quote regardless of input order',
      [Number(row.last_trade_price), row.last_trade_at, row.ask_price], [24, tradeTime, '24.05']);
  }
  for (const sym of ['AAA', 'DIFF', 'BROKE', 'BAD', 'LOCAL', 'AHEAD', 'EXT', 'NOPX', 'INNER', 'OUTER',
                     'TIE', 'FLIP', 'GAP', 'HOLE', 'HEX', 'STALE', 'HALT', 'HALTW', 'STALEI', 'FLAG', 'CASE', 'SPACE'])
    eq(sym+' supplies no usable regular trade time', out.quotes[sym]?.last_trade_at, undefined);
  eq('ambiguous quotes still retain display fields', out.quotes.TIE.ask_price, '24.05');
  const generatedAt = '2026-01-06T15:07:00Z';
  const observed = ApexReview.review({sym:'VNU', limit:21, orderType:'limit'}, '2026-01-05T13:00:00Z',
    {generatedAt, quotes:{VNU:{...out.quotes.VNU, _fetchedAt:generatedAt}}}, Date.parse(generatedAt));
  eq('Apex sees the regular price and original instant in session',
    [observed.quote, observed.quoteAsOf, observed.sessionOpen], [21, tradeTime, true]);
  eq('a fresh download cannot renew the old print', ApexReview.review({sym:'VNU'}, tradeTime, out, Date.parse(out.generatedAt)).quote, null);
  eq('missing quote carries forward (no $0)', out.quotes.BBB.last_trade_price, '55');
  // v277: a quote fetched by this run carries the run stamp; a carried one never does, so the
  // dashboard can tell a live price from a days-old one (Daily Picks, Dec 1 2026).
  eq('fresh quote stamped with this run', out.quotes.AAA._fetchedAt, out.generatedAt);
  eq('carried quote keeps no current-run stamp', out.quotes.BBB._fetchedAt === out.generatedAt, false);
  eq('no-picks run still publishes (log guard)', stdout.includes('no picks'), true);
  eq('social legacy sidecar is available only for explicit offline archive replay', stdout.includes('social: offline archive'), true);
  eq('social shaped from sidecar', out.social.tickers.AAA.tracked, true);

  // ── Track record: graded + frozen in the producer (2026-09-09) ──────────────────────────────
  const G = out.picks.grades, byS = Object.fromEntries((G.episodes || []).map((e) => [e.sym, e]));
  eq('picks graded into the snapshot', (G.episodes || []).length, 3);
  eq('an episode whose bars reach resolves on merit', byS.GRD && byS.GRD.status, 'TP1');
  eq('a resolved episode returns at its EXIT, not marked to today', byS.GRD && byS.GRD.ret, 10);
  // THE assertion this file exists for: "unmeasured" cannot be faked by a symbol with fresh bars.
  eq('a stale series is UNMEASURED, never open', byS.STL && byS.STL.status, 'UNMEASURED');
  eq('an unmeasured episode carries NO return', byS.STL && byS.STL.ret, null);
  eq('the unmeasured name is listed for refetch', (G.universe || []).includes('STL'), true);
  eq('a resolved name is NOT refetched (the list drains)', (G.universe || []).includes('GRD'), false);
  eq('a frozen outcome survives with no bars at all', byS.FRZ && byS.FRZ.status, 'TP2');
  eq('frozen outcomes are flagged as carried', byS.FRZ && byS.FRZ.frozen, true);
  eq('hit rate counts resolved only', G.stats.hitRate, 100);
  eq('unmeasured is counted apart from open', [G.stats.unmeasured, G.stats.open], [1, 0]);
  // The run log must SAY the record is incomplete — an ungraded episode is a fetch problem upstream,
  // and this line is the only place it surfaces on a scheduled run. (The louder console.warn naming
  // the symbols goes to stderr; this asserts the stdout summary the run log keeps.)
  eq('the run log states what it could not grade', /picks track record:.*1 unmeasured/.test(stdout), true);

  const alerts = JSON.parse(readFileSync(join(RAW, 'alerts.json'), 'utf8')).alerts;
  eq('day-move crossing alert fired for held name', alerts.map((a) => a.kind + ':' + a.symbol), ['day-move:AAA']);

  // Agentic deposit inference: equity 1050 → 3080 (10sh AAA @108 = 1080 + 2000 cash). Price move on the
  // held 10 sh = 10×(108−100)=+80; the rest (~1950) is a deposit → cumFlow ≈ 1950, NOT return.
  eq('forward observations are emitted by the real producer', !!out.agentic.correctness?.shadow, true);
  eq('risk diagnostics reach the snapshot', Array.isArray(out.agentic.correctness.risk.vol), true);
  const agEH = out.agentic.equityHistory;
  const newPt = agEH[agEH.length - 1];
  eq('agentic equity point recorded', newPt.equity, 3080);
  eq('deposit inferred into cumFlow (not counted as return)', Math.abs(newPt.cumFlow - 1950) < 1, true);

  // MANDATE A drawdown (verify, 2026-09-08). The first build passed SPY's bars to the exec gate's
  // bookDrawdown but NOT to this one, so the snapshot carried an absolute-only read (trips at −20%)
  // while the executor computed a relative one (trips at −5pp) — and the card, the hand-off and
  // alerts.mjs all read the snapshot. Two things pin it: the FULL shape must reach the snapshot, and
  // `benchStale` must be TRUE here — the fixture's SPY bars end 2026-06-14 against a point dated
  // today, so a bench that actually reached bookDrawdown is refused as stale, whereas a call that
  // never passed one reports benchStale:false. That flag can only be true if the bench was passed.
  const dd = out.agentic.drawdown;
  eq('drawdown block carries the relative-breaker shape', ['ddBench', 'relDd', 'basis', 'benchStale', 'minRelSincePeak'].every((k) => k in dd), true);
  eq('build-data passes SPY bars to the breaker (a stale bench is detected, which needs a bench)', dd.benchStale, true);
  eq('…and a stale bench falls back to the absolute basis rather than blaming the book', dd.basis, 'absolute-only');
  eq('…with the level still computed (fails open, not closed)', dd.level, 'ok');

  // Self-directed account equity recorded forward, through the SAME module as the agentic one — this
  // is what makes the Accounts tab's two YTD tiles the same kind of number (v119).
  eq('fresh main positions available for stock reconciliation', out.main.positionsCarried, false);
  const mnEH = out.main.equityHistory;
  const mnPt = mnEH[mnEH.length - 1];
  // THE CARVE-OUT AT THE BUILD-DATA SEAM. `total_value` is 1288.75; the recorded equity is the
  // brokerage book alone. Asserting it here and not only in equityseries.test.mjs is the Mandate A
  // verify lesson — a shared computation wired into one call site and not the other is exactly the
  // seam that ships a guard which fires in the executor and nowhere else.
  eq('main equity recorded from the BROKERAGE book, with the derivatives sleeve carved out', mnPt.equity, 1000);
  eq('the sleeve total is stamped on the point (so the perimeter shift can never re-fire)', mnPt.sleeveValue, 288.75);
  eq('no perimeter shift on a series already carrying sleeveValue', mnPt.basisShift, undefined);
  eq('THE INVARIANT: total_value fully explained by the brokerage book + known sleeves', out.main.basisResidual, 0);
  // Cash-based inference (2026-08-30): Δcash is +97 (543 → 640) with AAA's quantity unchanged, and
  // $15 of that is the prediction-market settlement — so the real external deposit is $82. Note AAA
  // also moved 100 → 108 in the same run and contributes NOTHING, which is the stale-quote immunity:
  // marks never enter the formula, only quantity CHANGES do.
  eq('main deposit inferred into cumFlow, net of the settlement', Math.abs(mnPt.cumFlow - 82) < 1, true);
  eq('a prediction-market win is return, not a contribution', mnPt.cumFlow < 97, true);
  eq('a blank-symbol settlement never reaches the wash-sale ledger',
    out.agentic.recentLosses.some((l) => !l.sym || l.sym === ''), false);
  eq('main options value recorded for the next run to difference', mnPt.optionsValue, -840);
  eq('main positions kept for the next flow inference', out.main.positions[0].symbol, 'AAA');
  eq('main history appended, not replaced', mnEH.length, 2);

  // ── Self-directed Rebalance Log, derived from filled orders (v127) ──────────────────────────
  const sdLog = out.main.decisions.decisions;
  const sdBy = Object.fromEntries(sdLog.map((d) => [d.date, d]));
  eq('a two-sided trading day becomes one rebalance record', [sdBy[D2].kind, sdBy[D2].trades.map((t) => t.sym).sort()],
    ['rebalance', ['AAA', 'BBB']]);
  eq('a DRIP fill is not a decision', sdLog.some((d) => d.trades.some((t) => t.sym === 'SPY')), false);
  eq('a cancelled order is not a decision', sdBy[D2].trades.length, 2);
  eq('a 02:00Z fill files under the previous ET day', sdBy[D1].trades.map((t) => t.sym), ['AAA']);
  eq("spyAt is stamped from that day's SPY close", sdBy[D2].spyAt, 602);
  eq('the log grades vs SPY through the SAME ledger as the agentic side',
    [sdBy[D2].grade.spyRet != null, sdBy[D2].grade.alpha != null], [true, true]);
  eq('a stale in-window record the broker no longer reports is swept',
    sdLog.some((d) => d.trades.some((t) => t.sym === 'PHANTOM')), false);
  eq('a record outside the sweep window carries forward', sdBy['2026-01-15'].trades[0].dollars, 500);
  eq('log is newest-first', sdLog.map((d) => d.date), [D2, D1, '2026-01-15']);

  // Realized P&L is now per account and broker-sourced — the stale owner figure must NOT win.
  eq('realized is broker-sourced when the fetch landed', out.realized.source, 'robinhood');
  eq('stale owner realized figure superseded', out.realized.total !== 3026, true);
  eq('margin account realized split by asset class', [out.realized.accounts.main.equity, out.realized.accounts.main.options], [5218.40, 700]);
  eq('agentic account realized captured', out.realized.accounts.agentic.total, 233.18);
  eq('top-level total covers BOTH accounts', out.realized.total, 6151.58);
  eq('broker figures are not flagged approx', out.realized.approx, false);
  eq('account masks carried for the card', [out.realized.accounts.main.mask, out.realized.accounts.agentic.mask], ['••••0741', '••••3900']);

  // Wash-sale ledger: real closing trades replace the inference wholesale, and (v105) the ledger
  // merges BOTH taxable accounts — the margin book's losses guard agentic rebuys too.
  eq('ledger sourced from real trades', out.agentic.lossSource, 'trades');
  eq('both accounts\' losses merged, most-recent-first', out.agentic.recentLosses.map((l) => l.sym), ['CCC', 'MMM']);
  eq('entries carry their account tag', out.agentic.recentLosses.map((l) => l.account), ['agentic', 'main']);
  eq('margin-book GAIN ignored', out.agentic.recentLosses.some((l) => l.sym === 'DDD'), false);
  eq('confirmed long-option expiry is not a stock loss', out.agentic.recentLosses.some(l => l.sym === 'OPTLOSS'), false);
  eq('phantom inferred entry dropped', out.agentic.recentLosses.some((l) => l.sym === 'ZZZ'), false);
  eq('dropped phantom is logged', stdout.includes('no matching closing trade'), true);
  eq('realized loss amounts carried', out.agentic.recentLosses.map((l) => l.realized), [-118.40, -592.13]);
  // The $25 de-minimis floor (owner-set 2026-09-03), end-to-end: a −$1.01 loss must not enter the
  // ledger at all, so it cannot block a rebuy. Live, a $1.01 VTI loss was deferring a $29.25 buy.
  eq('de-minimis loss never reaches the ledger', out.agentic.recentLosses.some((l) => l.sym === 'EEE'), false);
  eq('margin-book fetch is logged', stdout.includes('cross-account wash ledger: 1 margin-book realized loss'), true);

  // Flow & Positioning: the fresh sidecar lands, the unfetched name carries forward, and asOf advances
  // to THIS run's ET day — ET because flow-fetch.mjs gates on this exact field with etDate(), so a UTC
  // stamp here would skip a whole day of flow data after any build in the 00:00-04:00 UTC window.
  eq('fresh flow sidecar lands in data.flow', out.flow.symbols.AAA.flow.score, 7.4);
  eq('flow component detail preserved for display', out.flow.symbols.AAA.insider.cluster, 'buy');
  eq('unfetched symbol flow carries forward', out.flow.symbols.BBB.flow.score, 6.1);
  eq('flow asOf advances on a fresh fetch (ET, matching the flow-fetch gate)', out.flow.asOf, etDate(new Date(out.generatedAt)));
  eq('flow run logged', stdout.includes('flow signals: 2 symbols (1 fresh this run)'), true);

  // Congressional ledger accumulates across runs (raw/ is wiped every run, so it can only live here).
  eq('ledger accumulated, duplicate poll row not double-counted', out.flow.polEvents.length, 3);
  eq('third distinct filer tips it into a cluster', out.flow.polClusters.LMT.filers, 3);
  eq('cluster direction recorded', out.flow.polClusters.LMT.side, 'buy');

  // Provider fetch-day stamps. These are what the once/day gates key off, and they MUST carry forward
  // on a run where that provider didn't fetch — raw/ is wiped every scheduled run, so if skipping
  // cleared the stamp the next run would re-fetch and the gate would never hold.
  /* ET, matching the producer. `fetchDays` and `_extAsOf` are both stamped on the ET day, because
     fetchgate compares them for equality against a date every fetcher computes in ET. Slicing the UTC
     ISO string made these assertions go red for the four hours a night when the two dates differ —
     and that red was real signal: the stamps were genuinely UTC until 2026-09-12. */
  const today = etDate(new Date(out.generatedAt));
  const utcDay = new Date(out.generatedAt).toISOString().slice(0, 10);
  if (utcDay !== today) eq('the stamp is the ET day, NOT the UTC day', out.fetchDays.extfund === utcDay, false);
  eq('extfund stamp set when fresh sidecars landed', out.fetchDays.extfund, today);
  // v141: the ext providers' per-symbol refresh clock (drives the FMP rotation).
  {
    const ovOf = (sym) => {
      const e = Object.values(out.recorded).find((v) => {
        const o = v && (v.structuredContent && typeof v.structuredContent === 'object' ? v.structuredContent : (v.Symbol ? v : null));
        return o && o.Symbol === sym;
      });
      return e && (e.structuredContent || e);
    };
    eq('an ext-refreshed overview is stamped with today', ovOf('AAA')._extAsOf, today);
    eq('…and the stamp does not disturb the fields the consumer reads', ovOf('AAA').ForwardPE, '18.5');
    eq('a prior stamp survives a run that rebuilt the overview without ext coverage',
      ovOf('BBB')._extAsOf, '2026-08-01');
  }
  eq('av stamp carried forward when av did not run', out.fetchDays.av, '2026-07-30');

  // Blocked sells (v126) — the reason a planned exit did NOT happen has to survive to the consumer.
  eq('a done ticket is still stripped from pending', out.agentic.pending, undefined);
  eq('finished ticket history reaches the snapshot separately from active pending',
    [out.agentic.lastTicket.id, out.agentic.lastTicket.status, out.agentic.lastTicket.completedAt,
      out.agentic.lastTicket.history.map(h => h.to)],
    ['TEST-TICKET', 'done', '2026-07-31T14:00:00Z', ['proposed', 'confirmed', 'done']]);
  eq('historical ticket projection exposes no order legs or account details',
    Object.keys(out.agentic.lastTicket).sort(),
    ['autoEligible','completedAt','created','history','id','status']);
  eq('…but its blocked sells are emitted separately', out.agentic.blockedSells.items.map((b) => b.sym), ['AAA']);
  eq('an expired block is filtered out (the guard already released)',
    out.agentic.blockedSells.items.some((b) => b.sym === 'BBB'), false);
  eq('the guard, unlock date and would-have-been kind all reach the consumer',
    [out.agentic.blockedSells.items[0].blocked, out.agentic.blockedSells.items[0].until, out.agentic.blockedSells.items[0].kind],
    ['min-hold', farFuture, 'exit']);
  eq('the source ticket is identified so the card can date it',
    [out.agentic.blockedSells.ticket, out.agentic.blockedSells.status], ['TEST-TICKET', 'done']);
  // Replay a refresh with an empty narrow order response over the built snapshot.
  // Derivation, snapshot carry-forward and grading must all retain the saved history.
  const savedDecisions = out.main.decisions.decisions;
  for (const [name,symbol,account_number] of [['main','MNEW','0741'],['agentic','ANEW','3900']]) {
    const partial = { data:{account_number,span:'3month',next_cursor:'more',
      trades:[{timestamp:new Date().toISOString(),symbol,side:'sell',realized_gain:'-75.00'}]} };
    writeFileSync(join(RAW,name+'-trades.json'), JSON.stringify({content:[{type:'text',text:JSON.stringify(partial)}]}));
  }
  unlinkSync(join(RAW, 'prediction-account.json'));
  unlinkSync(join(RAW, 'predict-mail-search.json')); unlinkSync(join(RAW, 'predict-mail-synthmail01.json'));
  for (const f of earnFiles) unlinkSync(f); // a later run of the day saves no calendar
  writeFileSync(join(RAW, 'main-orders.json'), JSON.stringify({ data: { orders: [], next: null } }));
  execFileSync(process.execPath, [join(__dirname, 'build-data.mjs'), 'empty orders regression'],
    { env: { ...process.env, PF_PASSPHRASE: '' }, cwd: ROOT, encoding: 'utf8', stderr: 'pipe' });
  const refreshed = JSON.parse(readFileSync(DATA, 'utf8'));
  eq('a run without a calendar keeps the last good one, with its own time',
    [refreshed.earnings, refreshed.earningsWindow], [out.earnings, out.earningsWindow]);
  eq('partial histories add observed losses and retain earlier guards',
    refreshed.agentic.recentLosses.map(e=>e.account+'-'+e.sym).sort(), ['agentic-ANEW','agentic-CCC','main-MMM','main-MNEW']);
  eq('observed losses never certify coverage',refreshed.agentic.lossCoverage,{main:false,agentic:false});
  for (const name of ['main-trades.json','agentic-trades.json']) writeFileSync(join(RAW,name), JSON.stringify(FIXTURES[name]));
  eq('missing fresh Predict input carries forward the original account capture unchanged', refreshed.predictions, out.predictions);
  eq('no mailbox read: the Settled ledger and its last read time carry forward unchanged',
    [refreshed.predictionSettlements.records, refreshed.predictionSettlements.mailbox], [out.predictionSettlements.records, out.predictionSettlements.mailbox]);
  const history = (rows) => rows.map(({ id, date, trades, source }) => ({ id, date, trades, source }));
  eq('empty orders refresh preserves saved decision IDs, dates, sources and trades',
    history(refreshed.main.decisions.decisions), history(savedDecisions));
  // Cursor-linked pages reach the real builder and ledger, not just the pure merger.
  const pageFile = join(RAW, 'main-orders-page-001.json');
  fixturePaths.push(pageFile);
  const recentDay = todayISO();
  const pageOrder = { id: 'synthetic-page-order', symbol: 'AAA', side: 'buy', state: 'filled',
    cumulative_quantity: '2', average_price: '101', last_transaction_at: recentDay + 'T16:00:00Z' };
  const page = { requestCursor: null, createdAtGte: '2020-01-01', payload: { data: { orders: [pageOrder], next: null } } };
  writeFileSync(pageFile, JSON.stringify(page));
  execFileSync(process.execPath, [join(__dirname, 'build-data.mjs'), 'paged orders regression'],
    { env: { ...process.env, PF_PASSPHRASE: '' }, cwd: ROOT, encoding: 'utf8', stderr: 'pipe' });
  const paged = JSON.parse(readFileSync(DATA, 'utf8'));
  eq('complete replies remove the temporary holds without dropping independently verified losses',
    paged.agentic.recentLosses,out.agentic.recentLosses);
  eq('both histories recover after the incomplete run',paged.agentic.lossCoverage,{main:true,agentic:true});
  eq('paged broker order reaches the ledger', paged.main.decisions.decisions.some(d => d.date === recentDay && d.trades.some(t => t.sym === 'AAA' && t.shares === 2)), true);
  eq('page count reaches encrypted-snapshot metadata', paged.main.orderHistoryRefresh.pages, 1);
  page.requestCursor = 'missing-first-page';
  writeFileSync(pageFile, JSON.stringify(page));
  execFileSync(process.execPath, [join(__dirname, 'build-data.mjs'), 'invalid pages regression'],
    { env: { ...process.env, PF_PASSPHRASE: '' }, cwd: ROOT, encoding: 'utf8', stderr: 'pipe' });
  const protectedLog = JSON.parse(readFileSync(DATA, 'utf8'));
  eq('invalid page chain preserves the actual prior ledger', history(protectedLog.main.decisions.decisions), history(paged.main.decisions.decisions));
  eq('invalid page chain is explicitly carried forward', protectedLog.main.orderHistoryRefresh.status, 'carried-forward');
  const incFile=join(RAW,'main-orders-incremental.json');
  fixturePaths.push(incFile);
  writeFileSync(incFile, JSON.stringify({mode:'incremental',createdAtGte:recentDay,
    payload:{data:{orders:[{...pageOrder,created_at:recentDay+'T16:00:00Z',cumulative_quantity:'3'}]}}}));
  execFileSync(process.execPath,[join(__dirname,'build-data.mjs'),'incremental regression'],
    {env:{...process.env,PF_PASSPHRASE:''},cwd:ROOT,encoding:'utf8',stderr:'pipe'});
  const inc=JSON.parse(readFileSync(DATA,'utf8'));
  eq('incremental updates current shares',inc.main.decisions.decisions.find(d=>d.date===recentDay).trades.find(t=>t.sym==='AAA').shares,3);
  eq('incremental retains every older day',history(inc.main.decisions.decisions.filter(d=>d.date!==recentDay)),history(protectedLog.main.decisions.decisions.filter(d=>d.date!==recentDay)));
  eq('incremental status never claims full history',inc.main.orderHistoryRefresh.historicalCoverage,'retained-not-reconciled');
  eq('missing research inputs recorded in snapshot',inc.refreshInputs.status,'partial');

} catch (e) {
  fail++;
  console.error('✗ build-data run failed:', e.status != null ? `exit ${e.status}` : e.message);
  if (e.stdout) console.error(String(e.stdout).slice(-2000));
  if (e.stderr) console.error(String(e.stderr).slice(-2000));
} finally {
  // ALWAYS restore the real (encrypted) data.json and remove fixtures + test artifacts.
  if (hadData) { copyFileSync(BAK, DATA); unlinkSync(BAK); }
  // Restore the real committed ticket — it is NOT gitignored, so leaving the fixture behind would
  // stage a fake rebalance ticket into the repo.
  if (hadTicket) { copyFileSync(TBAK, TICKET); unlinkSync(TBAK); } else { try { unlinkSync(TICKET); } catch {} }
  // Same for the owner overlay — it is committed, so losing it would silently drop 13 recovered records.
  if (hadOverlay) { copyFileSync(OBAK, OVERLAY); unlinkSync(OBAK); }
  for (const p of [...fixturePaths, join(RAW, 'alerts.json'), join(FLOWDIR, 'AAA.json'), join(FLOWDIR, '_polflow.json'), join(EXTDIR, 'overview-AAA.json'), join(RAW, 'holdings-fund.json')]) { try { unlinkSync(p); } catch {} }
}

console.log(fail ? `\n${fail} FAILED (${pass} passed)` : `all ${pass} checks passed ✅`);
process.exit(fail ? 1 : 0);
