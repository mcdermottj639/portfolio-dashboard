const {test} = require('node:test');
const assert = require('node:assert/strict');
const {dte, rank, covered, scenario} = require('../ui/options-math.js');

const example = {spot:100, basis:95, strike:105, premium:7, days:30, ivPct:55};
const near = (actual, expected) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 0.00001,
  `${actual} differs from ${expected}`);

test('ET calendar DTE is stable all day, through both DST transitions and on expiration', () => {
  for (const asOf of ['2026-12-17T05:00:00Z', '2026-12-17T14:41:00Z', '2026-12-18T04:59:59Z'])
    assert.equal(dte('2027-01-15', asOf), 29);
  assert.equal(dte('2026-03-09', new Date('2026-03-07T23:59:00-05:00')), 2);
  assert.equal(dte('2026-11-02', Date.parse('2026-10-31T00:01:00-04:00')), 2);
  assert.equal(dte('2024-03-01', '2024-02-28'), 2);
  assert.equal(dte('2026-04-22', '2026-04-22T15:59:00-04:00'), 0);
  assert.equal(dte('2026-04-22', '2026-04-23'), 0);
  for (const invalid of [undefined, null, '', '2026-02-29', '2026-02-29T09:41:00Z',
    '2026-12-17T09:41:00', new Date(NaN), Infinity]) assert.equal(dte('2027-01-15', invalid), null);
  assert.equal(dte('2026-02-31', '2026-02-28'), null);
});

test('IV rank requires 60 unique valid days, a nonflat range and the latest day by date', () => {
  const series = Array.from({length:59}, (_, n) =>
    ({d:new Date(Date.UTC(2025, 0, n+1)).toISOString().slice(0,10), v:10+n}));
  assert.deepEqual(rank(null), {value:null, count:0});
  assert.deepEqual(rank([...series, ...series, {d:'2026-02-31', v:105},
    {d:'2025-04-01', v:null}, {d:'2025-04-02', v:0}, null]), {value:null, count:59});
  series.unshift({d:'2025-03-01', v:39});
  assert.deepEqual(rank(series), {value:50, count:60});
  assert.deepEqual(rank([...series, {d:'2025-03-01', v:9}]), {value:0, count:60});
  assert.deepEqual(rank(series.map(r => ({...r,v:11}))), {value:null, count:60});
});

test('only the trailing 260 valid dates contribute to rank and the input is preserved', () => {
  const rows = Object.freeze(Array.from({length:261}, (_, n) => Object.freeze({
    d:new Date(Date.UTC(2025, 0, n+1)).toISOString().slice(0,10), v:n===0 ? 999 : n
  })));
  assert.deepEqual(rank(rows), {value:100, count:260});
});

test('basis, mark-to-expiration and stock-only comparison answer distinct questions', () => {
  const result = covered(example);
  assert.equal(result.breakEven, 88);
  assert.equal(result.fromSpot, 93);
  assert.equal(result.crossover, 112);
  assert.equal(result.maxGain, 17);
  assert.equal(result.maxLoss, 88);
  near(result.periodPct, 7);
  near(result.annualPct, 85.166666667);
  assert.equal(result.ivPct, 55);
  // Independent standard normal reference values, zero yield and rates.
  near(result.itmPct, 34.890995066);
  near(result.profitPct, 76.787706741);
  near(result.fromSpotPct, 64.854676039);
  for (const [terminal,hold,pnl,difference] of [
    [0,-95,-88,7], [88,-7,0,7], [95,0,7,7], [100,5,12,7],
    [105,10,17,7], [112,17,17,0], [160,65,17,-48]
  ]) assert.deepEqual(scenario({...example,terminal}), {hold,covered:pnl,difference});
});

test('capped losses, a flat cap and premium exceeding historic basis are distinct', () => {
  const loss = covered({...example,basis:120});
  assert.equal(loss.maxGain, -8);
  assert.equal(loss.breakEven, null);
  assert.equal(loss.profitPct, 0);
  const flat = covered({...example,basis:112});
  assert.equal(flat.breakEven, 105);
  assert.equal(flat.profitPct, 0);
  // Binary floating-point addition cannot decide whether a capped exit breaks even.
  for (const [strike, premium, basis] of [[15.1, 0.2, 15.3], [0.1, 0.2, 0.3]]) {
    const data = {...example, strike, premium, basis};
    assert.equal(covered(data).maxGain, 0);
    assert.equal(covered(data).profitPct, 0);
    assert.equal(covered(data).breakEven, strike);
    assert.equal(scenario({...data,terminal:basis}).difference, 0);
    assert.equal(scenario({...data,terminal:basis}).covered, 0);
  }
  const cushion = covered({...example,basis:5});
  assert.equal(cushion.breakEven, null);
  assert.equal(cushion.maxLoss, 0);
  assert.equal(cushion.profitPct, 100);
});

test('missing inputs do not silently become zero, substitute stock basis or create odds', () => {
  for (const missing of [null, '', '  ', 'nan', true, [],  -1, Infinity]) {
    const quote = covered({...example,basis:missing});
    for (const key of ['breakEven','maxGain','maxLoss','profitPct']) assert.equal(quote[key], null);
    assert.equal(quote.fromSpot, 93);
    near(quote.fromSpotPct, 64.854676039);
    assert.deepEqual(scenario({...example,basis:missing,terminal:120}), {hold:null,covered:null,difference:-8});
    const unknown = covered({...example,premium:missing});
    for (const key of ['breakEven','fromSpot','crossover','profitPct','annualPct']) assert.equal(unknown[key], null);
    assert.equal(scenario({...example,terminal:missing}).covered, null);
  }
  const noVol = covered({...example,ivPct:null});
  const today = covered({...example,days:0});
  const noSpot = covered({...example,spot:null});
  for (const result of [noVol,today,noSpot]) {
    assert.equal(result.breakEven, 88);
    for (const key of ['itmPct','profitPct','fromSpotPct']) assert.equal(result[key], null);
  }
  assert.equal(noVol.ivPct, null);
  assert.equal(noSpot.periodPct, null);
  assert.equal(today.annualPct, null);
  assert.equal(covered({...example,premium:0}).annualPct, 0);
});
