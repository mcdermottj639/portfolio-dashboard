// Offline unit checks for realizedpnl.mjs — no network, no I/O. Run: node producer/realizedpnl.test.mjs
import { sumRealized, accountRealized, buildRealized, lossesFromTrades, unwrapPnl, mergeEventTrades, isDerivativeTrade } from './realizedpnl.mjs';

let pass = 0, fail = 0;
const ok = (label, cond) => { if (cond) pass++; else { fail++; console.error(`✗ ${label}`); } };

// Shape mirrors a real get_realized_pnl response: weekly buckets, transfer-only buckets nulled out.
const pnl = (points, total) => ({ data: { account_number: '…0741', window: '2026-01-01..2026-08-11', data_points: points, total_returns: total } });
const bkt = (gain, n) => ({ start_time: '2026-01-07T05:00:00Z', end_time: '2026-01-14T04:59:59Z', realized_gain: gain, number_of_trades: n });

// ── sumRealized ───────────────────────────────────────────────────────────────────────────────────
const basic = sumRealized(pnl([bkt('20.64', 6), bkt('-16.54', 2), bkt(null, 0)], '4.10'));
ok('sums the endpoint total_returns', basic.total === 4.10);
ok('counts trades across priced buckets', basic.trades === 8);
ok('null (transfer-only) buckets are skipped, not zeroed', basic.buckets === 2);
ok('carries the window label', basic.window === '2026-01-01..2026-08-11');

// Without total_returns it must fall back to the bucket sum rather than reporting 0.
const noTotal = sumRealized({ data: { data_points: [bkt('100.50', 1), bkt('-0.50', 1)] } });
ok('falls back to the bucket sum when total_returns is absent', noTotal.total === 100);

// A window with no closing trades is a valid result, not an error.
const empty = sumRealized(pnl([bkt(null, 0)], '0'));
ok('an all-null window totals 0 with 0 trades', empty.total === 0 && empty.trades === 0);

// ── envelope tolerance ────────────────────────────────────────────────────────────────────────────
ok('unwraps {data:…}', unwrapPnl({ data: { data_points: [] } }).data_points.length === 0);
ok('unwraps a nested {result:"<json>"} write', Array.isArray(unwrapPnl({ result: JSON.stringify({ data: { trades: [] } }) }).trades));
ok('unwraps an already-bare payload', unwrapPnl({ trades: [{ symbol: 'X' }] }).trades.length === 1);
ok('a junk payload degrades to {} instead of throwing', JSON.stringify(unwrapPnl(null)) === '{}');

// ── accountRealized ───────────────────────────────────────────────────────────────────────────────
const main = accountRealized({
  equity: pnl([bkt('5218.40', 512)], '5218.40'),
  options: pnl([bkt('700', 3)], '700'),
  label: 'Individual margin', mask: '••••0741',
});
ok('splits equity vs options realized', main.equity === 5218.40 && main.options === 700);
ok('totals the asset classes', main.total === 5918.40);
ok('sums trade counts across asset classes', main.trades === 515);
ok('carries the account label + mask', main.label === 'Individual margin' && main.mask === '••••0741');

// An account with no options level supplies no options payload — that is null (unknown), not 0.
const cash = accountRealized({ equity: pnl([bkt('233.18', 5)], '233.18'), label: 'Agentic', mask: '••••3900' });
ok('a missing asset class stays null rather than 0', cash.options === null);
ok('total ignores the missing class', cash.total === 233.18);

// ── buildRealized ─────────────────────────────────────────────────────────────────────────────────
const built = buildRealized({ accounts: { main, agentic: cash }, year: '2026 YTD', asOf: '2026-08-11T13:00:00Z' });
ok('top-level equity is the ALL-ACCOUNT sum', built.equity === 5451.58);
ok('top-level options sums only the accounts that trade them', built.options === 700);
ok('top-level total covers both accounts', built.total === 6151.58);
ok('keeps the per-account split for the card', built.accounts.main.total === 5918.40 && built.accounts.agentic.total === 233.18);
ok('broker-sourced realized is NOT flagged approx', built.approx === false && built.source === 'robinhood');

// One account only (e.g. the agentic fetch failed) still produces a coherent block.
const solo = buildRealized({ accounts: { main }, year: '2026 YTD' });
ok('a single-account build totals just that account', solo.total === 5918.40 && Object.keys(solo.accounts).length === 1);

// ── lossesFromTrades (the wash-sale ledger) ───────────────────────────────────────────────────────
const hist = { data: { trades: [
  { timestamp: '2026-08-10T17:37:07Z', symbol: 'MSFT', side: 'sell', quantity: '0.9', price: '508.26', realized_gain: '112.07' },
  { timestamp: '2026-08-10T17:36:53Z', symbol: 'GE', side: 'sell', quantity: '1.1', price: '366.68', realized_gain: '-29.46' },
  { timestamp: '2026-08-10T17:30:00Z', symbol: 'GE', side: 'sell', quantity: '0.2', price: '366.10', realized_gain: '-4.10' },
  { timestamp: '2026-07-01T14:00:00Z', symbol: 'TSM', side: 'sell', quantity: '1', price: '402.72', realized_gain: '-41.22' },
] } };
const losses = lossesFromTrades(hist, { asOf: '2026-08-11T12:00:00Z', days: 31 });
ok('gains are excluded from the wash-sale ledger', !losses.some((l) => l.sym === 'MSFT'));
ok('losses inside the window are kept', losses.some((l) => l.sym === 'GE'));
ok('losses older than the window are dropped', !losses.some((l) => l.sym === 'TSM'));
ok('same symbol+day collapses to the largest loss', losses.filter((l) => l.sym === 'GE').length === 1 && losses.find((l) => l.sym === 'GE').realized === -29.46);
ok('carries the exit price for the card badge', losses[0].exitPx === 366.68);
ok('sorted most-recent-first', losses.every((l, i, a) => i === 0 || a[i - 1].date >= l.date));

// The whole point of this path: a REAL feed can only report trades that actually happened, so an
// account with no closing trades produces an EMPTY ledger — no phantom 30-day buy blocks.
ok('no closing trades → no wash-sale entries', lossesFromTrades({ data: { trades: [] } }, { asOf: '2026-08-11' }).length === 0);
ok('a missing payload degrades to an empty ledger', lossesFromTrades(null, { asOf: '2026-08-11' }).length === 0);

// v105 cross-account: the merged ledger needs to know WHICH taxable account booked each loss, so the
// caller can tag its portion. Untagged calls stay byte-identical to the v98 shape.
const tagged = lossesFromTrades(hist, { asOf: '2026-08-11T12:00:00Z', days: 31, account: 'main' });
ok('account tag stamped on every entry when requested', tagged.length > 0 && tagged.every((l) => l.account === 'main'));
ok('no account requested → no account field (v98 shape preserved)', losses.every((l) => !('account' in l)));

// ── Prediction markets (event contracts) ──────────────────────────────────────────────────────────
// get_realized_pnl is per asset class and never reports these, so a settled bet appears in no
// realized figure anywhere. get_pnl_trade_history does, identified ONLY by a blank symbol/side.
const SET = (ts, qty, g) => ({ timestamp: ts, symbol: '', side: '', quantity: String(qty), price: '1', realized_gain: String(g) });
const evRaw = { data: { trades: [
  SET('2026-08-30T22:31:15Z', 1680, '1334.65'),
  { timestamp: '2026-08-25T12:50:52Z', symbol: 'CIFR', side: 'sell', quantity: '120', price: '15.56', realized_gain: '-394.81' },
] } };
const ev1 = mergeEventTrades(null, evRaw, { asOf: '2026-08-31T13:00:00Z' });
ok('a settlement is picked up, equity trades are not', ev1.ytd === 1334.65 && ev1.count === 1 && ev1.trades.length === 1);
ok('the year label matches the realized tile', ev1.year === '2026 YTD');

// The feed re-delivers the same settlement on every run for three months. Counted once per run it
// would turn a $1,335 win into five figures by November.
let ev2 = mergeEventTrades(null, evRaw, { asOf: '2026-08-31T13:00:00Z' });
for (let i = 0; i < 12; i++) ev2 = mergeEventTrades(ev2, evRaw, { asOf: '2026-08-31T14:00:00Z' });
ok('re-delivery is de-duped — 13 runs still sum to one settlement', ev2.ytd === 1334.65 && ev2.count === 1);

const ev3 = mergeEventTrades(ev1, { data: { trades: [SET('2026-09-14T20:00:00Z', 100, '-40')] } }, { asOf: '2026-09-14T21:00:00Z' });
ok('a later settlement accumulates onto the carried ledger', ev3.count === 2);
ok('a LOSING bet nets the year down rather than vanishing', ev3.ytd === 1294.65);

ok('an absent/malformed payload leaves the ledger untouched (never zeroes the year)',
  [null, {}, { data: { trades: 'nope' } }].every((bad) =>
    mergeEventTrades(ev1, bad, { asOf: '2026-09-01T13:00:00Z' }).ytd === 1334.65));

const evYr = mergeEventTrades({ trades: [{ t: '2025-11-02T18:00:00Z', qty: 10, realized: 500 }] }, evRaw, { asOf: '2026-08-31T13:00:00Z' });
ok('ytd counts only this calendar year, prior years kept for context',
  evYr.ytd === 1334.65 && evYr.count === 1 && evYr.trades.length === 2);
const evOld = mergeEventTrades({ trades: [{ t: '2019-01-02T18:00:00Z', qty: 10, realized: 500 }] }, evRaw, { asOf: '2026-08-31T13:00:00Z' });
ok('retention drops trades past the window', evOld.trades.length === 1);

ok('isDerivativeTrade keys on a blank symbol (shared with equityseries)',
  isDerivativeTrade({ symbol: '', side: '' }) === true
  && isDerivativeTrade({ symbol: '   ' }) === true
  && isDerivativeTrade({ symbol: 'NVDA', side: 'sell' }) === false
  && isDerivativeTrade(null) === false);

// ── mergeEventTrades: sub-cent precision must not fork the dedupe key (2026-09-10) ────────────────
// Robinhood returned realized_gain "168.362" on the live 2026-06-26 settlement. The key used to be
// built from the RAW value while the ROUNDED value was stored, so run 2 re-added the stored 168.36
// under a different key and the win was counted twice — YTD read $294.46 against a true $126.10.
const subcent = { data: { trades: [{ timestamp: '2026-06-26T22:07:15Z', symbol: '', side: '',
  quantity: '230', price: '1', realized_gain: '168.362' }] } };
let sc1 = mergeEventTrades(null, subcent, { asOf: '2026-06-26T23:00:00Z' });
for (let i = 0; i < 4; i++) sc1 = mergeEventTrades(sc1, subcent, { asOf: '2026-06-30T00:00:00Z' });
ok('a sub-cent settlement re-delivered 5 times stays ONE row', sc1.trades.length === 1);
ok('and is counted once in YTD', sc1.ytd === 168.36);
// The fix RETIRES the damage rather than needing a migration: an already-duplicated ledger
// collapses on the next run, because both stored rows now hash to the same key.
const dupLedger = { trades: [ { t: '2026-06-26T22:07:15Z', qty: 230, realized: 168.36 },
                              { t: '2026-06-26T22:07:15Z', qty: 230, realized: 168.36 } ] };
const healed = mergeEventTrades(dupLedger, subcent, { asOf: '2026-09-10T00:00:00Z' });
ok('an already-duplicated ledger self-heals to one row', healed.trades.length === 1);
ok('and its YTD drops back to the true figure', healed.ytd === 168.36);
// Rounding must not COLLAPSE genuinely distinct settlements that merely round alike.
const twoSame = { data: { trades: [
  { timestamp: '2026-07-01T10:00:00Z', symbol: '', side: '', quantity: '10', realized_gain: '50.00' },
  { timestamp: '2026-07-02T10:00:00Z', symbol: '', side: '', quantity: '10', realized_gain: '50.00' } ] } };
ok('two distinct settlements with equal amounts both survive',
  mergeEventTrades(null, twoSame, { asOf: '2026-07-03T00:00:00Z' }).trades.length === 2);
ok('and both count toward YTD',
  mergeEventTrades(null, twoSame, { asOf: '2026-07-03T00:00:00Z' }).ytd === 100);

console.log(`\nrealizedpnl.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
