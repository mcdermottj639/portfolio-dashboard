// Unit tests for the options money-unit normalizers + the covered-call share reservation.
// The original unit fixtures use the shapes from a live Robinhood payload (IREN, 3 × $50 call sold
// at $2.92/sh on 2026-08-14) — the units are the whole point, so inventing them would defeat it.
//   node producer/options.test.mjs
import assert from 'node:assert/strict';
import { analyzeLeg, buildIdeas, calendarDte, ideaTargets, sharesLockedByShortCalls, positionPremium, orderPremium } from './options.mjs';

let n = 0; const t = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

// ── Live fixtures ────────────────────────────────────────────────────────────────────────────────
const POS = { option_id: '56c4beea', chain_symbol: 'IREN', type: 'short', quantity: '3.0000',
  average_price: '-292.0000', expiration_date: '2026-09-11', trade_value_multiplier: '100.0000' };
const LEG = { option_id: '56c4beea', side: 'sell', position_effect: 'open', expiration_date: '2026-09-11',
  strike_price: '50.0000', option_type: 'call' };
const ORDER = { chain_symbol: 'IREN', state: 'filled', direction: 'credit', quantity: '3.00000',
  price: '2.92000000', premium: '292.00000000', processed_premium: '876', legs: [LEG] };

console.log('positionPremium — average_price is PER CONTRACT and signed');
t('3 contracts at -$292/contract = $876 total credit (not $87,600)', () => {
  assert.equal(positionPremium(POS), 876);
});
t('returns a magnitude, never the broker sign', () => {
  assert.ok(positionPremium(POS) > 0);
  assert.equal(positionPremium({ average_price: '292.0000', quantity: '3' }), 876);
});
t('missing average_price → null, not 0 (0 would read as a free trade)', () => {
  assert.equal(positionPremium({ quantity: '3' }), null);
});
t('quantity defaults to 1 contract', () => {
  assert.equal(positionPremium({ average_price: '-292' }), 292);
});

console.log('orderPremium — premium is PER CONTRACT, processed_premium is the whole order');
t('filled order prefers processed_premium (the real fills)', () => {
  assert.equal(orderPremium(ORDER), 876);
});
t('a partial fill uses processed_premium, not the requested total', () => {
  assert.equal(orderPremium({ ...ORDER, processed_premium: '292', processed_quantity: '1' }), 292);
});
t('pending order (no processed_premium) scales per-contract premium by quantity', () => {
  assert.equal(orderPremium({ ...ORDER, state: 'queued', processed_premium: '0' }), 876);
});
t('a fill worse than the limit is reported at the fill (AMC: asked $100, filled $62)', () => {
  assert.equal(orderPremium({ quantity: '1', premium: '100.00', processed_premium: '62' }), 62);
});

console.log('analyzeLeg — a signed premium must not invert the trade');
const a = analyzeLeg(LEG, 42.85, 350, { quantity: POS.quantity, premium: positionPremium(POS),
  direction: 'credit', chain_symbol: 'IREN', costBasis: 46.94 });
t('perShare is the $2.92 taken in', () => { assert.equal(+a.perShare.toFixed(2), 2.92); });
t('leg crossover and combined breakeven differ by design', () => {
  assert.equal(a.legBreakeven, 52.92);
  assert.ok(a.legBreakeven > a.strike);
  assert.equal(a.breakeven, 44.02);
});
t('maxProfit is premium + the capped stock gain, and is positive', () => {
  // 876 credit + (50 - 46.94) × 300 shares = 876 + 918
  assert.equal(a.maxProfit, 1794);
});
t('covered against 350 shares held', () => { assert.equal(a.covered, true); });
t('a signed premium reaching analyzeLeg is still normalized (defence in depth)', () => {
  const b = analyzeLeg(LEG, 42.85, 350, { quantity: '3', premium: -876, direction: 'credit', costBasis: 46.94 });
  assert.equal(b.legBreakeven, 52.92);
  assert.equal(b.breakeven, a.breakeven);
  assert.equal(b.perShare, a.perShare);
});
t('summary quotes the real credit', () => { assert.ok(a.summary.includes('$876')); });

t('covered calls never invent a basis, a fill or a breakeven above the cap', () => {
  const leg = (costBasis, premium = 200, shares = 100) =>
    analyzeLeg({...LEG, strike_price: '100'}, 95, shares, {costBasis, premium});
  assert.equal(leg(102).breakeven, 100);
  assert.equal(leg(103).breakeven, null);
  assert.equal(leg(103).maxProfit, -100);
  assert.equal(leg(1).breakeven, null);
  assert.equal(leg(0).breakeven, null);
  assert.equal(leg(undefined).maxProfit, null);
  assert.equal(leg(undefined).breakeven, null);
  assert.equal(leg(88, null).breakeven, null);
  assert.equal(leg(88, null).legBreakeven, null);
  assert.equal(leg(88, 200, 0).breakeven, 102);
});
t('Eastern calendar days are stable across the trading day, UTC midnight and DST', () => {
  const d = (iso, from) => calendarDte(iso, new Date(from));
  assert.equal(d('2027-01-15', '2026-12-17T14:41Z'), 29);
  assert.equal(d('2027-01-15', '2026-12-18T04:59Z'), 29);
  assert.equal(d('2027-01-15', '2026-12-18T05:00Z'), 28);
  assert.equal(d('2027-03-15', '2027-03-14T06:59Z'), 1);
  assert.equal(d('2027-11-08', '2027-11-07T05:59Z'), 1);
  assert.equal(d('2027-01-15', '2027-01-15T18:00Z'), 0);
  assert.equal(d('2027-02-30', '2027-01-15T18:00Z'), null);
});
t('actual quoted expiry, known basis and a single premium drive each idea', () => {
  const holdings = [{symbol:'TEST', shares:100, px:92, costBasis:87}];
  const picks = Array.from({length:4}, (_,n) => ({ticker:'P'+n, price:100, composite:6}));
  const quote = {mark:2, strike:100, expiration:'2000-01-21', popLong:0.2, bid:'1.9', ask:'2.1'};
  const {ideas} = buildIdeas(picks, holdings, {TEST:94}, {TEST:quote, P0:quote, P3:quote});
  const cc = ideas.find(i => i.strategy === 'Covered call');
  assert.equal(cc.underlyingPx, 94);
  assert.equal(cc.costBasis, 87);
  assert.equal(cc.dte, 0);
  assert.equal(cc.income, 200);
  assert.equal(cc.bid, 1.9);
  assert.equal(cc.ask, 2.1);
  assert.ok(ideas.every(i => i.confidence == null));
  assert.ok(ideas.filter(i => i.optSide === 'short').every(i => i.pop == null && i.annYield == null));
  assert.equal(ideas[0].pop, 20);
  const future = {...quote, expiration:'2099-06-19'};
  const [priced] = buildIdeas([], holdings, {}, {TEST:future}).ideas;
  assert.equal(priced.dte, calendarDte(future.expiration));
  assert.equal(priced.annYield, Math.round(2 / 92 * 365 / priced.dte * 100));
  for (const fields of [{strike:null},{strike:0},{mark:-1},{mark:'2bad'},{expiration:null},{expiration:'2026-11-31'}]) {
    const [bad]=buildIdeas([],holdings,{}, {TEST:{...future,...fields}}).ideas;
    assert.equal(bad.live,false);assert.equal(bad.quoteIncomplete,true);
    assert.equal(bad.strike,null);assert.equal(bad.premium,undefined);assert.equal(bad.annYield,undefined);
  }
  const [estimate] = buildIdeas([], [{...holdings[0], costBasis:0}]).ideas;
  assert.equal(estimate.costBasis, null);
  assert.equal(estimate.live, false);
  assert.doesNotMatch(estimate.thesis.join(' '), /defined-risk/i);
});

console.log('sharesLockedByShortCalls — collateral already pledged');
t('3 short calls lock 300 shares', () => {
  assert.deepEqual(sharesLockedByShortCalls([a]), { IREN: 300 });
});
t('reads a raw Robinhood position row too', () => {
  assert.deepEqual(sharesLockedByShortCalls([{ chain_symbol: 'IREN', type: 'short', quantity: '3',
    option_type: 'call' }]), { IREN: 300 });
});
t('long calls and short PUTS pledge no shares', () => {
  assert.deepEqual(sharesLockedByShortCalls([
    { underlying: 'X', side: 'long', type: 'call', contracts: 2 },
    { underlying: 'Y', side: 'short', type: 'put', contracts: 2 },
  ]), {});
});
t('multiple short calls on one name accumulate', () => {
  assert.deepEqual(sharesLockedByShortCalls([
    { underlying: 'IREN', side: 'short', type: 'call', contracts: 3 },
    { underlying: 'IREN', side: 'short', type: 'call', contracts: 1 },
  ]), { IREN: 400 });
});

console.log('ideaTargets — never write a call against pledged collateral');
t('350 shares with 300 pledged → NO covered-call idea (only 50 free)', () => {
  const got = ideaTargets([], [{ symbol: 'IREN', shares: 350, px: 42.85, freeShares: 50 }]);
  assert.equal(got.filter((x) => x.kind === 'covered_call').length, 0);
});
t('350 shares with 100 pledged → one idea, carrying the free count', () => {
  const got = ideaTargets([], [{ symbol: 'IREN', shares: 350, px: 42.85, freeShares: 250 }]);
  const cc = got.find((x) => x.kind === 'covered_call');
  assert.ok(cc); assert.equal(cc.freeShares, 250); assert.equal(cc.shares, 350);
});
t('no freeShares supplied → falls back to the raw count (old behavior)', () => {
  const got = ideaTargets([], [{ symbol: 'IREN', shares: 350, px: 42.85 }]);
  assert.equal(got.filter((x) => x.kind === 'covered_call').length, 1);
});

console.log(`\n✅ options: ${n} assertions passed`);
