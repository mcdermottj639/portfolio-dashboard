// Company numbers for Analyze: the arithmetic, the gaps, and the published file. Made-up filings except the last block.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { company, ttm, quarter, ratable, check, plan, build, summary, FILE, SOURCE } from './company-numbers.mjs';
let n = 0; const ok = (name, fn) => { fn(); n++; };
const f = (concept, start, end, m, axises = []) => ({ filing_id: 'q3', concept, start_date: start || undefined, end_date: end, period: `${start}/${end}`, axises, unit: 'iso4217:USD', value: String(m * 1e6) });
const flow = (c, fy, ytd, prior, q, qAgo) => [f(c, '2025-01-01', '2025-12-31', fy), f(c, '2026-01-01', '2026-09-30', ytd), f(c, '2025-01-01', '2025-09-30', prior), f(c, '2026-07-01', '2026-09-30', q), f(c, '2025-07-01', '2025-09-30', qAgo)];
const base = [...flow('Revenues', 1000, 900, 700, 320, 250), ...flow('NetIncomeLoss', 200, 210, 140, 80, 50), ...flow('OperatingIncomeLoss', 300, 290, 200, 110, 80), f('StockholdersEquity', null, '2026-09-30', 900)];
ok('twelve months = year + year to date − prior year to date', () => {
  const t = company(base);
  assert.deepEqual([t.rev, t.ni, t.oi, t.eq], [1200e6, 270e6, 390e6, 900e6]);
  assert.deepEqual([t.pm, t.om, t.roe, t.rg, t.eg], [0.225, 0.325, 0.3, 0.28, 0.6]);
  assert.equal(t.end, '2026-09-30'); assert.ok(ratable(t)); assert.equal(t.why, undefined);
});
ok('a segment is never read as the company', () => assert.equal(company([...base, f('OperatingIncomeLoss', '2026-01-01', '2026-09-30', 9999, ['Segment: Cloud'])]).oi, 390e6));
ok('no annual report: no 12-month figure, a reason, and no rating', () => {
  const t = company(base.filter((x) => x.end_date !== '2025-12-31'));
  assert.deepEqual([t.pm, t.om, t.roe], [null, null, null]); assert.match(t.why.pm, /full 12 months/); assert.equal(ratable(t), false); assert.equal(t.rg, 0.28);
});
ok('negative equity is not applicable, never a big ratio', () => { const t = company([...base.slice(0, -1), f('StockholdersEquity', null, '2026-09-30', -50)]); assert.equal(t.roe, null); assert.match(t.why.roe, /^na:/); });
ok('a loss a year ago gives no profit growth', () => { const t = company(base.map((x) => x.concept === 'NetIncomeLoss' && x.start_date === '2025-07-01' ? { ...x, value: '-1' } : x)); assert.equal(t.eg, null); assert.match(t.why.eg, /^na:/); });
ok('a bank has no operating margin', () => { const t = company([...base, f('InterestIncomeExpenseNet', '2026-07-01', '2026-09-30', 5), f('NoninterestExpense', '2026-07-01', '2026-09-30', 5)]); assert.equal(t.cls, 'bank'); assert.equal(t.om, null); assert.ok(ratable(t)); });
ok('the total revenue tag wins over contract revenue for the same period', () => assert.equal(company([...base, ...flow('RevenueFromContractWithCustomerExcludingAssessedTax', 500, 450, 350, 160, 125)]).rev, 1200e6));
ok('profit including minority holders stands in only when the two agree within 3%', () => {
  const noYear = base.filter((x) => !(x.concept === 'NetIncomeLoss' && x.end_date === '2025-12-31'));
  assert.equal(company([...noYear, ...flow('ProfitLoss', 202, 212, 141, 81, 50.5)]).ni, 273e6);
  assert.equal(company([...noYear, ...flow('ProfitLoss', 400, 420, 280, 160, 100)]).pm, null, 'a large minority share is not passed off as shareholders\' profit');
});
ok('a fiscal fourth quarter = the year minus nine months', () => { const l = [{ s: '2025-10-01', e: '2026-09-30', v: 100 }, { s: '2025-10-01', e: '2026-06-30', v: 70 }]; assert.equal(quarter(l, '2026-09-30'), 30); assert.equal(ttm(l).v, 100); });
ok('due names: new first, then longest unchecked; a name checked this week waits', () => {
  const row = company(base), file = { tickers: { FULL: row, OLD: { ...row, end: '2026-06-30', checked: '2026-12-01' }, NONE: { none: 'x', checked: '2026-12-10' }, WAIT: { none: 'x', checked: '2026-12-20' }, GAP: { ...row, pm: null, why: { pm: 'the filings read do not cover a full 12 months' } } } };
  assert.deepEqual(plan(file, '2026-12-25', ['NEW', 'FULL']), ['NEW', 'GAP', 'OLD', 'NONE']);
  assert.deepEqual(plan(file, '2026-12-25', ['NEW'], 2), ['NEW', 'GAP']);
});
ok('a rebuild never thins a row, never goes back a period, and dates what it looked at', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cn-')), put = (n, o) => writeFileSync(join(dir, n), JSON.stringify({ data: o }));
  const filing = { filing_id: 'q3', form_type: '10-Q', date_filed: '2026-10-30', accession_number: '0000000001-26-000001', cik: '1' };
  for (const s of ['AAA', 'BBB', 'CCC']) put('idx-' + s + '.json', { symbol: s, filings: [{ ...filing, filing_id: s === 'CCC' ? 'empty' : 'q3' }] });
  put('idx-FUND.json', { symbol: 'FUND', filings: [] });
  put('facts.json', { facts: base.filter((x) => x.end_date !== '2025-12-31') });           // tonight the feed has no annual report
  const full = { ...company(base), filing: { form: '10-Q', filed: '2026-10-30', acc: filing.accession_number, cik: '1' } };
  const prior = { tickers: { AAA: full, BBB: { ...full, end: '2026-06-30' }, KEEP: full } }, out = build(dir, '2026-12-25', prior);
  assert.equal(out.tickers.AAA.pm, 0.225, 'same quarter, fewer ratios: the fuller row stays'); assert.equal(out.tickers.AAA.checked, '2026-12-25');
  assert.equal(out.tickers.BBB.end, '2026-09-30', 'a newer quarter replaces an older one, gaps and all'); assert.equal(out.tickers.BBB.pm, null);
  assert.deepEqual(out.tickers.CCC, { none: out.tickers.CCC.none, checked: '2026-12-25' }); assert.equal(out.tickers.KEEP.checked, undefined, 'a name not looked at is untouched');
  assert.match(out.tickers.FUND.none, /a fund/); assert.deepEqual(plan(out, '2027-01-02'), ['BBB', 'CCC'], 'eight days on: the gaps are due again, the fund waits a month');
  assert.ok(plan(out, '2027-01-26').includes('FUND'));
  assert.deepEqual(check({ schema: 1, source: SOURCE, ...out }), []);
  const sum = summary(prior, out); assert.deepEqual([sum.newPeriod, sum.firstNumbers, sum.changed], [['BBB'], [], 3]);
});
const file = JSON.parse(readFileSync(FILE, 'utf8'));
ok('published file: every ratio redone from its dollars, every gap explained', () => assert.deepEqual(check(file), []));
ok('published file: a wrong ratio, a missing reason or a missing filing number is caught', () => {
  const t = file.tickers.META; for (const bad of [{ ...t, om: t.om + 0.01 }, { ...t, roe: null }, { ...t, filing: null }]) assert.equal(check({ ...file, tickers: { META: bad } }).length, 1);
});
ok('published file: SEC filings only, no price data', () => {
  const s = JSON.stringify(file); assert.equal(file.source, SOURCE); assert.doesNotMatch(s, /robinhood|"pe"|price|alpha|fmp|finnhub/i);
});
ok('published file: Meta, Jack\'s Dec 25 screenshot, has all three', () => { const t = file.tickers.META; assert.ok(t.end >= '2026-09-30' && ratable(t) && t.om != null && t.roe != null && t.pm != null); });
console.log(`company-numbers: ${n} checks passed`);
