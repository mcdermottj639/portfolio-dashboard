// Synthetic only: no account records. Checks the widget file matches the dashboard's own math,
// stays percent-only, and refuses anything money-like.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildPerfPublic, accountReturns, benchReturns, chainReturns, validatePerfPublic, windowStarts, commonBases, PERIODS } from './perf-public.mjs';

// ── The real dashboard functions, lifted out of index.html ──
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function acctPerfStats(AG, spySeries){');
const end = html.indexOf('window.acctYTDStats=acctYTDStats;');
assert(start > 0 && end > start, 'acctPerfStats / acctYTDStats not found in index.html');
const NOW = Date.parse('2026-12-16T12:00:00Z');
class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }
const dash = runInNewContext(html.slice(start, end) + '\n({acctPerfStats, acctYTDStats})', { window: {}, Date: FixedDate });

// Synthetic history: a daily point from Jan 2, a tagged $500 deposit, one untagged legacy jump.
function history(from = '2026-01-02', to = '2026-12-16') {
  const out = []; let eq = 10000, flow = 0, i = 0;
  for (let d = new Date(from + 'T21:00:00Z'); d <= new Date(to + 'T21:00:00Z'); d.setUTCDate(d.getUTCDate() + 1), i++) {
    eq *= 1 + Math.sin(i / 7) * 0.006;
    if (i === 120) { eq += 500; flow += 500; }
    out.push({ t: d.toISOString(), equity: Math.round(eq * 100) / 100, cumFlow: flow });
  }
  return out;
}
const EH = history();

// 1. Chaining is the dashboard's: same multiplier end to end.
{
  const mine = chainReturns(EH), theirs = dash.acctPerfStats({ equityHistory: EH }, null);
  assert.ok(Math.abs((mine.mult.at(-1) - 1) * 100 - theirs.ret) < 1e-9, 'full-window return must match acctPerfStats');
}
// 2. YTD equals the dashboard's YTD tile.
{
  const r = accountReturns({ equityHistory: EH }, '2026-12-16');
  const y = dash.acctYTDStats({ equityHistory: EH });
  assert.equal(r.ret.YTD, Math.round(y.ret * 100) / 100);
  assert.equal(r.from.YTD, '2026-01-02');
}
// 3. The deposit never reads as return: a flat book with one deposit is 0%, not +5%.
{
  const flat = [{ t: '2026-12-01T21:00:00Z', equity: 10000, cumFlow: 0 }, { t: '2026-12-08T21:00:00Z', equity: 10500, cumFlow: 500 },
    { t: '2026-12-15T21:00:00Z', equity: 10500, cumFlow: 500 }];
  const r = accountReturns({ equityHistory: flat }, '2026-12-16');
  assert.equal(r.ret['1W'], 0);
}
// 4. Missing, short, stale and too-late history is null — never 0.
{
  for (const acct of [null, {}, { equityHistory: [] }, { equityHistory: EH.slice(0, 1) }]) {
    const r = accountReturns(acct, '2026-12-16');
    for (const p of PERIODS) { assert.equal(r.ret[p], null); assert.equal(r.from[p], null); }
  }
  const stale = accountReturns({ equityHistory: history('2026-06-01', '2026-12-01') }, '2026-12-16');
  for (const p of PERIODS) assert.equal(stale.ret[p], null, 'a reading 15 days old is stale');
  const late = accountReturns({ equityHistory: history('2026-11-20') }, '2026-12-16');
  assert.equal(late.ret['12M'], null, '12M needs a reading near the window start');
  assert.equal(late.ret['1M'], null, 'recording began Nov 20, after the Nov 16 1M start');
  assert.notEqual(late.ret['1W'], null);
  assert.equal(late.from.YTD, '2026-11-20', 'YTD is a partial year from the first reading, like the dashboard tile');
}
// 5. Windows.
assert.deepEqual(windowStarts('2026-12-16'), { '1W': '2026-12-09', '1M': '2026-11-16', 'YTD': '2026-01-01', '12M': '2025-12-16' });
// 6. Benchmarks: close to close, interpolated/live bars ignored, null when absent.
{
  const bars = [{ begins_at: '2026-01-02T00:00:00Z', close_price: '100' }, { begins_at: '2026-12-09T00:00:00Z', close_price: '110' },
    { begins_at: '2026-12-15T00:00:00Z', close_price: '121' }, { begins_at: '2026-12-16T00:00:00Z', close_price: '999', live: true }];
  const b = benchReturns(bars, '2026-12-16');
  assert.equal(b.ret.YTD, 21); assert.equal(b.ret['1W'], 10); assert.equal(b.ret['1M'], null); assert.equal(b.ret['12M'], null);
  assert.deepEqual(benchReturns(undefined, '2026-12-16').ret, { '1W': null, '1M': null, 'YTD': null, '12M': null });
}
// 7. The whole document: exact shape, percent only, and nothing private gets through.
{
  const secret = { main: { equityHistory: EH, equity: 123456.78, cash: 4321, positions: [{ symbol: 'IREN', qty: 300 }], buyingPower: 999 },
    agentic: { equityHistory: EH.slice(-40), equity: 5432.1 }, ira: { equity: 77777 }, generatedAt: '2026-12-16T12:00:00-05:00',
    hist: { day: { SPY: [{ begins_at: '2026-01-02', close_price: 100 }, { begins_at: '2026-12-15', close_price: 120 }] } } };
  const doc = buildPerfPublic(secret);
  const text = JSON.stringify(doc);
  for (const leak of ['123456', '4321', 'IREN', '300', '999', '77777', '5432', 'equity', 'cash', 'positions', 'ira']) assert(!text.includes(leak), 'leaked ' + leak);
  assert.deepEqual(Object.keys(doc.accounts), ['apex', 'agentic']);
  assert.equal(doc.accounts.apex.label, 'Apex ••0741');
  assert.equal(doc.bench.SPY.ret.YTD, 20);
  assert.equal(doc.bench.QQQ.ret.YTD, null);
  assert.ok(text.length < 2000);
  for (const [path, bad] of [['balance', 1], ['equity', 1], ['$', 1], ['value', 1], ['qty', 1], ['cash', 1], ['marketValue', 1]]) {
    const d = structuredClone(doc); d.accounts.apex[path] = bad;
    assert.throws(() => validatePerfPublic(d), /money-like|keys/, path);
  }
  const d2 = structuredClone(doc); d2.accounts.apex.label = 'Apex 123450741';
  assert.throws(() => validatePerfPublic(d2));
  const d3 = structuredClone(doc); d3.accounts.apex.ret.YTD = 0; d3.accounts.apex.from.YTD = null;
  assert.throws(() => validatePerfPublic(d3), /both/);
  const d4 = structuredClone(doc); d4.bench.DIA = d4.bench.SPY;
  assert.throws(() => validatePerfPublic(d4));
}
// 8. One start day for everyone (Dec 30 2026). Two days with no account reading used to leave the
// accounts starting Dec 18 and SPY Dec 22 for the same "1W".
{
  const bar = (d, c) => ({ begins_at: d + 'T00:00:00Z', close_price: String(c) });
  const spy = [bar('2026-11-25', 100), bar('2026-11-27', 101), bar('2026-12-18', 104), bar('2026-12-21', 105), bar('2026-12-22', 106), bar('2026-12-23', 107), bar('2026-12-28', 108), bar('2026-12-29', 110)];
  const pt = (d, e) => ({ t: d + 'T21:40:00Z', equity: e, cumFlow: 0 });
  // No account reading on Nov 27 or on Dec 21 and 22.
  const acct = { equityHistory: [pt('2026-11-25', 1000), pt('2026-12-18', 1010), pt('2026-12-23', 1020), pt('2026-12-28', 1030), pt('2026-12-29', 1040)] };
  const doc = buildPerfPublic({ main: acct, agentic: acct, generatedAt: '2026-12-29T16:40:00-05:00', hist: { day: { SPY: spy, QQQ: spy } } });
  for (const p of ['1W', '1M']) {
    const froms = [doc.accounts.apex.from[p], doc.accounts.agentic.from[p], doc.bench.SPY.from[p], doc.bench.QQQ.from[p]];
    assert.equal(new Set(froms).size, 1, p + ' starts on one day for all four: ' + froms.join(' '));
  }
  assert.equal(doc.bench.SPY.from['1W'], '2026-12-18'); assert.equal(doc.bench.SPY.ret['1W'], round(110 / 104));
  assert.equal(doc.accounts.apex.ret['1W'], round(1040 / 1010));
  assert.equal(doc.bench.SPY.from['1M'], '2026-11-25'); assert.equal(doc.bench.SPY.ret['1M'], 10);
  assert.equal(doc.bench.SPY.from.YTD, '2026-11-25', 'YTD keeps each series\' own first reading');
  // A series with no reading at all for a period does not blank the others, and does not join them.
  const lone = buildPerfPublic({ main: acct, agentic: null, generatedAt: '2026-12-29T16:40:00-05:00', hist: { day: { SPY: spy } } });
  assert.equal(lone.accounts.agentic.ret['1W'], null); assert.equal(lone.bench.QQQ.ret['1W'], null);
  assert.equal(lone.accounts.apex.from['1W'], lone.bench.SPY.from['1W']);
  // No day in common inside the allowed gap: blank for all, never mixed.
  assert.deepEqual(commonBases([['2026-12-17', '2026-12-29'], ['2026-12-10', '2026-12-22', '2026-12-29']], '2026-12-29'), { '1W': null });
  // A series too thin for a period takes no part in it.
  assert.deepEqual(commonBases([['2026-12-01', '2026-12-29'], ['2026-12-20', '2026-12-22', '2026-12-29']], '2026-12-29'), { '1W': '2026-12-22' });
  assert.deepEqual(commonBases([['2026-12-18', '2026-12-29'], ['2026-12-18', '2026-12-22', '2026-12-29']], '2026-12-29')['1W'], '2026-12-18');
  function round(x) { return Math.round((x - 1) * 10000) / 100; }
}
// 9. The year turns over (Jan 1 2027). YTD starts from the last reading of the old year, so the first
// session counts, and the widget agrees with the dashboard's own function on every date.
{
  const at = iso => { const now = Date.parse(iso); class D extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
    return runInNewContext(html.slice(start, end) + '\n({acctYTDStats})', { window: {}, Date: D }).acctYTDStats; };
  const pt = (t, equity, cumFlow = 0) => ({ t, equity, cumFlow });
  const both = (EH, day) => { const r = accountReturns({ equityHistory: EH }, day), y = at(day + 'T22:00:00Z')({ equityHistory: EH });
    assert.equal(r.ret.YTD, y ? Math.round(y.ret * 100) / 100 : null, day + ': widget and dashboard agree'); return { r, y }; };
  const old = [pt('2026-12-29', 900), pt('2026-12-30', 950), pt('2026-12-31', 1000)];
  // No reading in the new year yet: unknown, never 0 and never last year's figure.
  for (const day of ['2027-01-01', '2027-01-03']) { const { r, y } = both(old, day); assert.equal(y, null); assert.equal(r.from.YTD, null); }
  // One reading is enough, and the first session is in it.
  let x = both([...old, pt('2027-01-04', 1050)], '2027-01-04');
  assert.equal(x.r.ret.YTD, 5); assert.equal(x.r.from.YTD, '2026-12-31'); assert.equal(x.y.pnl, 50); assert.equal(x.y.partial, false);
  // A deposit in the first session is not a gain.
  x = both([...old, pt('2027-01-04', 1550, 500), pt('2027-01-05', 1550, 500)], '2027-01-05');
  assert.equal(x.r.ret.YTD, 5); assert.equal(Math.round(x.y.pnl), 50);
  // An old reading too far back is not the year-end: start at the first reading and say so.
  x = both([pt('2026-12-10', 800), pt('2026-12-11', 800), pt('2027-01-04', 1000), pt('2027-01-05', 1100)], '2027-01-05');
  assert.equal(x.r.ret.YTD, 10); assert.equal(x.r.from.YTD, '2027-01-04'); assert.equal(x.y.partial, true);
  // SPY uses the same start, so both lines cover the same span.
  const b = benchReturns([{ begins_at: '2026-12-31T00:00:00Z', close_price: '100' }, { begins_at: '2027-01-04T00:00:00Z', close_price: '102' }], '2027-01-04');
  assert.equal(b.ret.YTD, 2); assert.equal(b.from.YTD, '2026-12-31');
}
console.log('perf-public: ok');
