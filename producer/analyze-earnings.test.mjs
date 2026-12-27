// Earnings dates for the Analyze page: which names are asked, what the run is told to save, and
// when a saved calendar counts. Synthetic tickers and dates only. Run: node producer/analyze-earnings.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EARNINGS_MAX, EARNINGS_WINDOWS, addDays, earningsDirective, earningsFor, earningsSymbols, readEarnings } from './analyze-earnings.mjs';
import { ANALYZE_BENCH } from './analyze-universe.mjs';

let n = 0;
const check = (name, fn) => { fn(); n++; };
const TODAY = '2026-12-28', SYMS = ['AAA', 'BBB', 'CCC', 'DDD'];
const row = (symbol, date, extra = {}) => ({ symbol, year: 2026, quarter: 4,
  eps: { estimate: '1.250000', actual: null, ...extra.eps }, report: { date, timing: 'pm', verified: true, ...extra.report } });
const reply = (rows, extra = {}) => ({ data: { results: rows, ...extra }, guide: 'text for the reader' });
const dir = () => mkdtempSync(join(tmpdir(), 'earn-'));
const save = (d, i, rows, request = {}, wrap = x => x) => writeFileSync(join(d, EARNINGS_WINDOWS[i].file), JSON.stringify({
  request: { symbols: SYMS, start_date: addDays(TODAY, EARNINGS_WINDOWS[i].offset), days: EARNINGS_WINDOWS[i].days, ...request },
  payload: wrap(reply(rows)) }));
const temp = fn => { const d = dir(); try { fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };

check('the two windows run back to back and cover 45 days', () => {
  assert.equal(addDays('2026-12-28', 31), '2027-01-28');
  assert.equal(addDays('2027-02-27', 2), '2027-03-01');
  assert.deepEqual(EARNINGS_WINDOWS.map(w => [w.offset, w.days]), [[0, 31], [31, 14]]);
});

check('the asked names are the ones the page can open, as tickers only', () => {
  const prior = { main: { positions: [{ symbol: 'heldx', qty: 3, value: 99999 }, { symbol: 'GONE', qty: 0 }] },
    agentic: { positions: [{ symbol: 'HELDY', qty: 1 }] },
    picks: { picks: [{ ticker: 'PICKA' }], candidates: [{ ticker: 'CANDB' }, { ticker: 'not a ticker' }] },
    options: { positions: [{ underlying: 'OPTC' }], ideas: { ideas: [{ underlying: 'OPTD' }] } },
    quotes: { QUOTE: {}, 'bad name': {} }, hist: { day: { CHART: [] } } };
  const got = earningsSymbols(prior, { target: ['TGT1'], apex: ['APX1'] });
  for (const s of ['HELDX', 'HELDY', 'PICKA', 'CANDB', 'OPTC', 'OPTD', 'QUOTE', 'CHART', 'TGT1', 'APX1', ...ANALYZE_BENCH.slice(0, 5)])
    assert.ok(got.includes(s), s);
  for (const s of ['GONE', 'NOT A TICKER', 'BAD NAME']) assert.ok(!got.includes(s), s);
  assert.deepEqual(got, [...new Set(got)].sort());
  assert.doesNotMatch(JSON.stringify(got), /99999/);
  // No snapshot yet: the bench alone.
  assert.deepEqual(earningsSymbols(null, { target: [], apex: [] }), [...ANALYZE_BENCH].sort());
});

check('a very long list is cut by priority, holdings first', () => {
  const quotes = Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['Q' + String(i).padStart(3, '0'), {}]));
  const got = earningsSymbols({ main: { positions: [{ symbol: 'ZZHELD', qty: 1 }] }, quotes }, { target: [], apex: [] });
  assert.equal(got.length, EARNINGS_MAX);
  assert.ok(got.includes('ZZHELD') && ANALYZE_BENCH.every(s => got.includes(s)));
});

check('the printed line names both calls, both files and the exact request', () => {
  const line = earningsDirective(SYMS, TODAY);
  assert.match(line, /^PREFLIGHT ALSO: Analyze earnings dates/);
  assert.match(line, /start_date: "2026-12-28", days: 31 } → producer\/raw\/analyze-earnings-1\.json/);
  assert.match(line, /start_date: "2027-01-28", days: 14 } → producer\/raw\/analyze-earnings-2\.json/);
  assert.match(line, /never stops or delays the build/);
  assert.ok(line.endsWith('S = ["AAA","BBB","CCC","DDD"]'));
  assert.equal(earningsDirective([], TODAY), null);
  assert.equal(earningsDirective(SYMS, 'today'), null);
});

check('both windows give the next report per name and cover through day 45', () => temp(d => {
  save(d, 0, [row('AAA', '2027-01-14'), row('BBB', '2026-12-28', { eps: { actual: '1.1' } }), row('ZZZ', '2027-01-05')]);
  save(d, 1, [row('BBB', '2027-02-03', { report: { verified: false, timing: null } }), row('AAA', '2027-02-09', { eps: { estimate: null } })]);
  const got = readEarnings(d, TODAY, '2026-12-28T13:35:00.000Z');
  assert.deepEqual(got.earnings, {
    AAA: { date: '2027-01-14', when: 'pm', eps_est: 1.25, verified: true },   // the earlier of two rows
    BBB: { date: '2027-02-03', when: null, eps_est: 1.25, verified: false },   // today's report is already out
  });
  assert.deepEqual(got.earningsWindow, { asOf: '2026-12-28T13:35:00.000Z', from: '2026-12-28', through: '2027-02-10', symbols: SYMS });
}));

check('a reply inside the tool wrapper reads the same', () => temp(d => {
  save(d, 0, [row('CCC', '2027-01-20')], {}, x => ({ content: [{ type: 'text', text: JSON.stringify(x) }] }));
  assert.deepEqual(Object.keys(readEarnings(d, TODAY, 'now').earnings), ['CCC']);
}));

check('the second window only counts when it asked for the same names', () => temp(d => {
  save(d, 0, [row('AAA', '2027-01-14')]);
  assert.equal(readEarnings(d, TODAY, 'now').earningsWindow.through, '2027-01-27');
  save(d, 1, [row('BBB', '2027-02-03')], { symbols: ['AAA', 'BBB'] });
  const got = readEarnings(d, TODAY, 'now');
  assert.equal(got.earningsWindow.through, '2027-01-27');
  assert.deepEqual(Object.keys(got.earnings), ['AAA']);
}));

check('a calendar that is not exactly this run\'s request is not used', () => {
  const bad = [
    ['yesterday\'s start', d => save(d, 0, [], { start_date: '2026-12-27' })],
    ['another length', d => save(d, 0, [], { days: 14 })],
    ['an extra filter', d => save(d, 0, [], { filter: 'high_market_cap' })],
    ['no tickers', d => save(d, 0, [], { symbols: [] })],
    ['a repeated ticker', d => save(d, 0, [], { symbols: ['AAA', 'AAA'] })],
    ['swapped replies', d => save(d, 0, [row('AAA', '2027-02-03')])],
    ['an unreadable date', d => save(d, 0, [row('AAA', 'Jan 14')])],
    ['an error reply', d => writeFileSync(join(d, EARNINGS_WINDOWS[0].file), JSON.stringify({ request: { symbols: SYMS, start_date: TODAY, days: 31 }, payload: { isError: true } }))],
    ['a window cut short', d => writeFileSync(join(d, EARNINGS_WINDOWS[0].file), JSON.stringify({ request: { symbols: SYMS, start_date: TODAY, days: 31 }, payload: reply([], { next_start_date: '2027-01-20' }) }))],
    ['a file that is not JSON', d => writeFileSync(join(d, EARNINGS_WINDOWS[0].file), '{')],
    ['no file', () => {}],
  ];
  for (const [name, make] of bad) temp(d => { make(d); assert.equal(readEarnings(d, TODAY, 'now'), null, name); });
  temp(d => { save(d, 0, []); assert.equal(readEarnings(d, 'today', 'now'), null); });
});

check('a quiet calendar is a checked answer, not a missing one', () => temp(d => {
  save(d, 0, []); save(d, 1, []);
  assert.deepEqual(readEarnings(d, TODAY, 'now'), { earnings: {}, earningsWindow: { asOf: 'now', from: TODAY, through: '2027-02-10', symbols: SYMS } });
}));

check('a run without a usable calendar keeps the last good one', () => temp(d => {
  const prior = { earnings: { AAA: { date: '2027-01-14' } }, earningsWindow: { asOf: 'then', from: '2026-12-24', through: '2027-02-06', symbols: ['AAA'] } };
  assert.deepEqual(earningsFor(d, TODAY, 'now', prior), { earnings: prior.earnings, earningsWindow: prior.earningsWindow, state: 'kept' });
  assert.equal(earningsFor(d, TODAY, 'now', null), null);
  assert.equal(earningsFor(d, TODAY, 'now', { earnings: { AAA: { date: '2027-01-14' } } }), null, 'dates without their window prove nothing');
  save(d, 0, [row('BBB', '2027-01-05')]);
  const fresh = earningsFor(d, TODAY, 'now', prior);
  assert.equal(fresh.state, 'fresh');
  assert.deepEqual(Object.keys(fresh.earnings), ['BBB']);
}));

console.log(`analyze-earnings: ${n} checks passed`);
