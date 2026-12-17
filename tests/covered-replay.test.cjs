const {test} = require('node:test');
const assert = require('node:assert/strict');
const {replay} = require('./helpers/covered-replay.cjs');

// Invented prices and placeholder receipt hashes. No files or network access.
const cutoff = '2026-10-17T00:00:00.000Z';
function sample(last = 12000) {
  const entry = {source:'robinhood', verified:true, estimated:false, symbol:'DEMO', at:'2026-09-18T14:30:00.000Z'};
  return {
    stock:{...entry, kind:'stock', sha256:'a'.repeat(64), priceCents:10000},
    call:{...entry, kind:'call-bid', sha256:'b'.repeat(64), multiplier:100, standard:true,
      expiry:'2026-10-16', strikeCents:10500, bidCents:300},
    close:{...entry, kind:'close', sha256:'c'.repeat(64), at:'2026-10-16T20:00:00.000Z', priceCents:last},
    eventReview:'clear', extraCostsCents:65
  };
}
test('bid credit less incremental costs, upside forgone and no mutation', () => {
  const row = sample();
  const before = structuredClone(row);
  assert.deepEqual(replay([row], cutoff), {simulated:true, unit:'USD cents per 100 shares',
    results:[{hold:200000, covered:79935, difference:-120065}]});
  assert.deepEqual(row, before);
});
test('confirmed zero close and zero fees differ from unknown', () => {
  const row = sample(0);
  row.extraCostsCents = 0;
  assert.deepEqual(replay([row], cutoff).results, [{hold:-1000000, covered:-970000, difference:30000}]);
  assert.equal(replay([{...sample(10800), extraCostsCents:0}], cutoff).results[0].difference, 0);
});
test('estimates, marks, partial evidence and unsupported events fail the entire sample', () => {
  assert.throws(() => replay([], cutoff), /No evidence/);
  for (const alter of [
    r => delete r.call, r => delete r.stock.sha256, r => r.close.verified = false,
    r => r.call.source = 'model', r => r.call.estimated = true,
    r => r.call.kind = 'mark', r => r.call.bidCents = 0, r => r.stock.priceCents = NaN,
    r => r.close.priceCents = Number.MAX_SAFE_INTEGER,
    r => r.call.multiplier = 10, r => r.call.standard = false, r => r.close.symbol = 'OTHER',
    r => r.close.priceCents = null, r => r.close.priceCents = '0', r => r.call.strikeCents = 1.2,
    r => delete r.extraCostsCents, r => r.extraCostsCents = -1, r => delete r.eventReview,
    r => r.eventReview = 'early assignment', r => r.eventReview = 'split'
  ]) {
    const bad = sample();
    alter(bad);
    assert.throws(() => replay([bad], cutoff), RangeError, String(alter));
  }
  assert.throws(() => replay([sample(), null], cutoff), /Missing verified/);
});
test('mismatched timestamps, expiry, invalid calendars and lookahead rejected', () => {
  for (const alter of [
    r => r.stock.at = '2026-09-18T14:30:01.000Z', r => r.call.expiry = '2026-10-23',
    r => r.close.at = '2026-10-16T19:59:59.000Z', r => r.close.at = '2026-09-31T20:00:00.000Z',
    r => r.call.at = r.stock.at = '2026-09-19T14:30:00.000Z',
    r => r.call.at = r.stock.at = '2026-10-19T14:30:00.000Z'
  ]) {
    const bad = sample();
    alter(bad);
    assert.throws(() => replay([bad], cutoff), RangeError, String(alter));
  }
  assert.throws(() => replay([sample()], '2026-10-16T19:00:00.000Z'), /Unmatched dates/);
});
test('overlapping alternatives cannot count as independent positions', () => {
  assert.throws(() => replay([sample(), sample()], cutoff), /Duplicate/);
  const alt = sample();
  alt.call.strikeCents = 10800;
  alt.stock.at = alt.call.at = '2026-09-21T14:30:00.000Z';
  assert.throws(() => replay([alt, sample()], cutoff), /overlapping/);
});
test('sequential observations spanning a daylight-saving change use ET close', () => {
  const winter = sample(10000);
  winter.stock.at = winter.call.at = '2026-10-19T14:30:00.000Z';
  winter.call.expiry = '2026-11-20';
  winter.close.at = '2026-11-20T21:00:00.000Z';
  winter.stock.sha256 = 'd'.repeat(64);
  winter.call.sha256 = 'e'.repeat(64);
  winter.close.sha256 = 'f'.repeat(64);
  const result = replay([sample(), winter], '2026-11-21T00:00:00.000Z');
  assert.deepEqual(result.results.map(r => r.difference), [-120065, 29935]);
});
