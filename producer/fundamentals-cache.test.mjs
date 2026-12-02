import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { needsRefresh, planFill, evidenceFromCache, mergeQuarter, parseAlphaVantage, parseFmp, markFmpDenied, isFmpDenied, validateQuarter, daysBetween } from './fundamentals-cache.mjs';
import { ingest } from './fundamentals-fill.mjs';
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const AS = '2026-12-02';
const q = (periodEnd, extra = {}) => ({ periodEnd, revenue: 1e9, netIncome: 1e8, source: 'mcp:Alpha-Vantage-INCOME_STATEMENT/X', fetchedAt: '2026-12-01', ...extra });

test('needsRefresh: nothing known, stale, fresh, and post-report trigger', () => {
  assert.equal(needsRefresh('AAA', {}, { asOf: AS }), true);
  assert.equal(needsRefresh('AAA', { AAA: { quarters: [q('2026-07-26')] } }, { asOf: AS }), true); // 129d
  assert.equal(needsRefresh('AAA', { AAA: { quarters: [q('2026-09-30')] } }, { asOf: AS }), false); // 63d
  assert.equal(needsRefresh('AAA', {}, { asOf: AS, rhNewestQuarter: '2026-09-30' }), false);
  // Q ended 2026-08-31 (92d, still in the 100d window) but the company reported 2026-11-30 for a LATER quarter
  assert.equal(needsRefresh('AAA', { AAA: { quarters: [q('2026-08-31')] } }, { asOf: AS, lastReported: '2026-11-30' }), true);
  // normal report of the cached quarter (48d after period end) does not trigger
  assert.equal(needsRefresh('AAA', { AAA: { quarters: [q('2026-09-30')] } }, { asOf: AS, lastReported: '2026-11-17' }), false);
  assert.equal(needsRefresh('AAA', { AAA: { quarters: [q('2026-09-30')] } }, { asOf: AS, lastReported: '2026-12-20' }), false); // future report ignored
});
test('planFill: FMP first (held/prior then oldest, <=200 calls), AV only for FMP-denied names (budget 18), SEC overflow', () => {
  const cache = { OLD: { quarters: [q('2026-01-31')] }, OLDER: { quarters: [q('2025-12-31')] }, HELD: { quarters: [q('2026-03-31')] }, FRESH: { quarters: [q('2026-10-31')] } };
  const r = planFill(['OLD', 'OLDER', 'HELD', 'FRESH', 'NEW', 'old'], cache, {}, { asOf: AS, held: ['HELD'], prior: ['NEW'], fmpBudget: 200 });
  assert.deepEqual(r.fmp.map((p) => p.ticker), ['NEW', 'HELD', 'OLDER', 'OLD']);
  assert.deepEqual(r.fmp[0].endpoints, ['income-statement', 'cashflow-statement', 'balance-sheet-statement']);
  assert.equal(r.fmpCallsPlanned, 12); assert.deepEqual(r.plan, []); assert.equal(r.callsPlanned, 0);
  const cap = planFill(['A', 'B', 'C', 'D'], {}, {}, { asOf: AS, held: ['C'], fmpBudget: 5 });   // income for all (4) then cash flow for the top name
  assert.equal(cap.fmpCallsPlanned, 5); assert.deepEqual(cap.fmp.find((p) => p.ticker === 'C').endpoints, ['income-statement', 'cashflow-statement']); assert.equal(cap.fmp[0].ticker, 'C');
  // FMP-denied names (within 30 days) go to Alpha Vantage, not FMP; denial expires after 30 days
  let dc = markFmpDenied({}, 'avgo', '2026-12-01'); dc = markFmpDenied(dc, 'ETN', '2026-10-01');
  assert.equal(isFmpDenied('AVGO', dc, AS), true); assert.equal(isFmpDenied('ETN', dc, AS), false);
  const d = planFill(['AVGO', 'ETN', 'NVDA'], dc, {}, { asOf: AS, held: ['AVGO'] });
  assert.deepEqual(d.fmp.map((p) => p.ticker).sort(), ['ETN', 'NVDA']);
  assert.deepEqual(d.plan.map((p) => p.ticker), ['AVGO']); assert.deepEqual(d.plan[0].functions, ['INCOME_STATEMENT', 'BALANCE_SHEET', 'CASH_FLOW']);
  const tight = planFill(['A', 'B', 'C', 'D'], Object.fromEntries(['A', 'B', 'C', 'D'].map((t) => [t, { quarters: [], fmpDenied: '2026-12-01' }])), {}, { asOf: AS, held: ['C'], budget: 2 });
  assert.deepEqual(tight.plan.map((p) => p.ticker), ['C', 'A']); assert.deepEqual(tight.overflow, ['B', 'D']); assert.equal(tight.callsPlanned, 2);
  assert.equal(planFill(['A'], {}, {}, { asOf: AS }).budget, 18); assert.equal(planFill(['A'], {}, {}, { asOf: AS }).fmpBudget, 200);
});
test('evidenceFromCache: 120-day boundary, future periodEnd, missing', () => {
  const at = (d) => ({ X: { quarters: [q(d)] } });
  assert.equal(daysBetween('2026-08-04', AS), 120);
  assert.equal(evidenceFromCache('X', at('2026-08-04'), AS).asOf, '2026-08-04'); // exactly 120d: in
  assert.equal(evidenceFromCache('X', at('2026-08-03'), AS), null);              // 121d: out
  assert.equal(evidenceFromCache('X', at('2026-12-03'), AS), null);              // future
  assert.equal(evidenceFromCache('Y', at('2026-10-31'), AS), null);
  const e = evidenceFromCache('x', { X: { quarters: [q('2026-09-30', { operatingCashFlow: 5e8 }), q('2026-06-30')] } }, AS);
  assert.match(e.claim, /quarter ended 2026-09-30: revenue 1\.00B.*operating cash flow 500\.0M/); assert.match(e.source, /^mcp:/);
});
test('mergeQuarter: same period combines, newest first, keeps 5', () => {
  let c = mergeQuarter({}, 'aa', q('2026-06-30'));
  c = mergeQuarter(c, 'AA', { periodEnd: '2026-06-30', totalDebt: 5, source: 's', fetchedAt: '2026-12-02' });
  assert.equal(c.AA.quarters.length, 1); assert.equal(c.AA.quarters[0].totalDebt, 5); assert.equal(c.AA.quarters[0].revenue, 1e9);
  for (const d of ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31']) c = mergeQuarter(c, 'AA', q(d));
  assert.equal(c.AA.quarters.length, 5); assert.equal(c.AA.quarters[0].periodEnd, '2026-06-30'); assert.equal(c.AA.quarters[4].periodEnd, '2025-06-30');
});
const AV_INCOME = { symbol: 'NVDA', quarterlyReports: [{ fiscalDateEnding: '2026-10-26', totalRevenue: '57006000000', grossProfit: '41849000000', netIncome: '31910000000' }, { fiscalDateEnding: '2026-07-27', totalRevenue: 'None', netIncome: '26422000000' }] };
const AV_BAL = { quarterlyReports: [{ fiscalDateEnding: '2026-10-26', shortLongTermDebtTotal: 'None', longTermDebt: '7469000000', totalShareholderEquity: '118897000000' }] };
const AV_CF = { quarterlyReports: [{ fiscalDateEnding: '2026-10-26', operatingCashflow: '23750000000', capitalExpenditures: '1895000000' }] };
test('parseAlphaVantage: income, balance (debt fallback), cash flow', () => {
  const i = parseAlphaVantage('nvda', AV_INCOME)[0];
  assert.deepEqual([i.periodEnd, i.revenue, i.grossProfit, i.netIncome, i.source], ['2026-10-26', 57006000000, 41849000000, 31910000000, 'mcp:Alpha-Vantage-INCOME_STATEMENT/NVDA']);
  assert.equal(parseAlphaVantage('nvda', AV_INCOME)[1].revenue, undefined); // 'None' is unknown, never 0
  const b = parseAlphaVantage('NVDA', AV_BAL)[0]; assert.equal(b.totalDebt, 7469000000); assert.equal(b.totalEquity, 118897000000);
  const c = parseAlphaVantage('NVDA', AV_CF)[0]; assert.equal(c.operatingCashFlow, 23750000000); assert.equal(c.capex, 1895000000);
});
test('validateQuarter rejects future dates, NaN, bad ISO, missing source', () => {
  assert.equal(validateQuarter(q('2026-12-03'), AS), 'future periodEnd');
  assert.match(validateQuarter(q('2026-09-30', { revenue: NaN }), AS), /not finite/);
  assert.match(validateQuarter(q('2026-09-30', { capex: Infinity }), AS), /capex not finite/);
  assert.equal(validateQuarter(q('09/30/2026'), AS), 'bad periodEnd');
  assert.equal(validateQuarter({ ...q('2026-09-30'), source: '' }, AS), 'missing source');
  assert.equal(validateQuarter(q('2026-09-30'), AS), null);
});
test('ingest: AV income+balance+cash merge, SEC row, rejects future/NaN, ignores rate-limit notes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fund-'));
  try {
    const w = (f, o) => writeFileSync(join(dir, f), JSON.stringify(o));
    w('NVDA.BALANCE_SHEET.json', AV_BAL); w('NVDA.INCOME_STATEMENT.json', AV_INCOME); w('NVDA.CASH_FLOW.json', AV_CF);
    w('JPM.sec.json', { periodEnd: '2026-09-30', revenue: 4.6e10, netIncome: 1.4e10, source: 'mcp:Robinhood-get_sec_filing/abc123' });
    w('BAD.sec.json', [{ periodEnd: '2027-01-31', revenue: 1, netIncome: 1, source: 's' }, { periodEnd: '2026-09-30', revenue: 'x', netIncome: 1, source: 's' }]);
    w('LIM.INCOME_STATEMENT.json', { Information: 'Thank you ... 25 requests per day' });
    const r = ingest(dir, {}, AS);
    assert.equal(r.cache.NVDA.quarters[0].totalEquity, 118897000000); assert.equal(r.cache.NVDA.quarters[0].capex, 1895000000); assert.equal(r.cache.NVDA.quarters[0].revenue, 57006000000);
    assert.equal(r.cache.JPM.quarters[0].source, 'mcp:Robinhood-get_sec_filing/abc123');
    assert.ok(!r.cache.BAD && !r.cache.LIM);
    assert.equal(r.rejected.length, 3); // future, NaN, and the 'None' revenue quarter of NVDA
    assert.ok(r.rejected.some((x) => /future/.test(x)) && r.rejected.some((x) => /not finite/.test(x)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
const FMP_INC = [{ date: '2026-10-25', filingDate: '2026-11-17', revenue: 57006000000, grossProfit: 41849000000, netIncome: 31910000000 }, { date: '2026-07-27', revenue: 46743000000, netIncome: 26422000000 }];
const FMP_CF = [{ date: '2026-10-25', operatingCashFlow: 23750000000, capitalExpenditure: -1895000000, freeCashFlow: 21855000000 }];
const FMP_BS = [{ date: '2026-10-25', totalDebt: 8468000000, totalStockholdersEquity: 118897000000 }];
test('parseFmp: income, cash flow (capex abs), balance sheet; source cites the endpoint', () => {
  const i = parseFmp('nvda', FMP_INC, 'income-statement'); assert.equal(i.length, 2);
  assert.deepEqual([i[0].periodEnd, i[0].revenue, i[0].netIncome, i[0].filingDate, i[0].source], ['2026-10-25', 57006000000, 31910000000, '2026-11-17', 'mcp:FMP-statements/income-statement/NVDA']);
  const c = parseFmp('NVDA', FMP_CF, 'cashflow-statement')[0]; assert.equal(c.capex, 1895000000); assert.equal(c.operatingCashFlow, 23750000000);
  const b = parseFmp('NVDA', FMP_BS, 'balance-sheet-statement')[0]; assert.equal(b.totalDebt, 8468000000); assert.equal(b.totalEquity, 118897000000);
  assert.deepEqual(parseFmp('NVDA', 'ACCESS DENIED', 'income-statement'), []);
});
test('ingest FMP: merges three endpoints keeping the income source, records fmpDenied, skips orphans, rejects future', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fund-'));
  try {
    const w = (f, o) => writeFileSync(join(dir, f), typeof o === 'string' ? o : JSON.stringify(o));
    w('NVDA.fmp-balance-sheet-statement.json', FMP_BS); w('NVDA.fmp-income-statement.json', FMP_INC); w('NVDA.fmp-cashflow-statement.json', FMP_CF);
    w('AVGO.fmp-income-statement.json', 'ACCESS DENIED: this endpoint requires a higher plan');
    w('ETN.fmp-income-statement.json', { error: 'x' });
    w('FUT.fmp-income-statement.json', [{ date: '2027-02-01', revenue: 1, netIncome: 1 }]);
    const r = ingest(dir, {}, AS);
    const nq = r.cache.NVDA.quarters; assert.equal(nq.length, 2);
    assert.equal(nq[0].source, 'mcp:FMP-statements/income-statement/NVDA'); assert.equal(nq[0].totalEquity, 118897000000); assert.equal(nq[0].capex, 1895000000);
    assert.equal(r.cache.AVGO.fmpDenied, AS); assert.deepEqual(r.cache.AVGO.quarters, []); assert.equal(r.fmpDenied, 1);
    assert.ok(!r.cache.FUT); assert.ok(r.rejected.some((x) => /FUT.*future/.test(x)) && r.rejected.some((x) => /ETN.*unreadable/.test(x)));
    assert.equal(evidenceFromCache('NVDA', r.cache, AS).source, 'mcp:FMP-statements/income-statement/NVDA');
    assert.equal(needsRefresh('AVGO', r.cache, { asOf: AS }), true); // denied != covered
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
console.log(`${n} fundamentals-cache tests passed`);
