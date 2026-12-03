// producer/edgar.test.mjs — offline tests for the SEC EDGAR companyfacts parser (synthetic facts only).
import assert from 'node:assert/strict';
import { quartersFromFacts, quarterValue, fieldCount, cik10, RESTRICTED_SOURCE } from './edgar.mjs';
import { validateQuarter } from './fundamentals-cache.mjs';
import { coverageReport } from './edgar-fetch.mjs';

const f = (start, end, val, form, filed, accn) => ({ start, end, val, form, filed, accn });
const i = (end, val, form, filed, accn) => ({ end, val, form, filed, accn });
// Fiscal year = calendar year. Q1-Q3 reported as 3-month facts; FY reported in the 10-K; cash flow is year-to-date only.
const facts = {
  cik: 12345,
  facts: { 'us-gaap': {
    Revenues: { units: { USD: [
      f('2026-01-01', '2026-03-31', 100, '10-Q', '2026-05-01', 'A-1'),
      f('2026-04-01', '2026-06-30', 110, '10-Q', '2026-08-01', 'A-2'),
      f('2026-01-01', '2026-06-30', 210, '10-Q', '2026-08-01', 'A-2'),
      f('2026-07-01', '2026-09-30', 120, '10-Q', '2026-11-01', 'A-3'),
      f('2026-01-01', '2026-09-30', 330, '10-Q', '2026-11-01', 'A-3'),
      f('2025-01-01', '2025-12-31', 400, '10-K', '2026-02-10', 'A-0'),
      f('2025-01-01', '2025-09-30', 290, '10-Q', '2025-11-01', 'Z-3'),
      f('2025-07-01', '2025-09-30', 95, '10-Q', '2025-11-01', 'Z-3'),
      // a restatement of Q1 filed later must win
      f('2026-01-01', '2026-03-31', 101, '10-Q', '2026-08-01', 'A-2'),
    ] } },
    NetIncomeLoss: { units: { USD: [
      f('2026-01-01', '2026-03-31', 10, '10-Q', '2026-05-01', 'A-1'),
      f('2026-04-01', '2026-06-30', 11, '10-Q', '2026-08-01', 'A-2'),
      f('2026-07-01', '2026-09-30', 12, '10-Q', '2026-11-01', 'A-3'),
      f('2025-01-01', '2025-12-31', 40, '10-K', '2026-02-10', 'A-0'),
      f('2025-01-01', '2025-09-30', 29, '10-Q', '2025-11-01', 'Z-3'),
    ] } },
    NetCashProvidedByUsedInOperatingActivities: { units: { USD: [
      f('2026-01-01', '2026-03-31', 20, '10-Q', '2026-05-01', 'A-1'),
      f('2026-01-01', '2026-06-30', 45, '10-Q', '2026-08-01', 'A-2'),
      f('2026-01-01', '2026-09-30', 75, '10-Q', '2026-11-01', 'A-3'),
    ] } },
    PaymentsToAcquirePropertyPlantAndEquipment: { units: { USD: [
      f('2026-01-01', '2026-06-30', 9, '10-Q', '2026-08-01', 'A-2'),
      f('2026-01-01', '2026-09-30', 15, '10-Q', '2026-11-01', 'A-3'),
    ] } },
    StockholdersEquity: { units: { USD: [i('2026-09-30', 900, '10-Q', '2026-11-01', 'A-3')] } },
    LongTermDebtNoncurrent: { units: { USD: [i('2026-09-30', 300, '10-Q', '2026-11-01', 'A-3')] } },
    LongTermDebtCurrent: { units: { USD: [i('2026-09-30', 50, '10-Q', '2026-11-01', 'A-3')] } },
  } },
};

const qs = quartersFromFacts(facts, { asOf: '2026-12-03' });
const by = Object.fromEntries(qs.map((q) => [q.periodEnd, q]));
// newest quarter: every field present, cash flow derived from year-to-date, debt summed from both pieces
const q3 = by['2026-09-30'];
assert.equal(q3.revenue, 120); assert.equal(q3.netIncome, 12);
assert.equal(q3.operatingCashFlow, 30); assert.equal(q3.capex, 6);
assert.equal(q3.totalEquity, 900); assert.equal(q3.totalDebt, 350);
assert.deepEqual(q3.derived, ['operatingCashFlow', 'capex']);
assert.equal(q3.source, 'sec:companyfacts/CIK0000012345/A-3');
assert.equal(q3.filingDate, '2026-11-01');
assert.equal(validateQuarter(q3, '2026-12-03'), null, 'row passes the existing cache validator');
// Q4 of the prior year: derived as full year minus nine months, and flagged
const q4 = by['2025-12-31'];
assert.equal(q4.revenue, 110); assert.equal(q4.netIncome, 11);
assert.deepEqual(q4.derived, ['revenue', 'netIncome']);
// restated Q1 wins; Q1 capex was never reported, so it is ABSENT (not zero, not estimated)
assert.equal(by['2026-03-31'].revenue, 101);
assert.equal(by['2026-03-31'].operatingCashFlow, 20);
assert.equal('capex' in by['2026-03-31'], false);
assert.equal('totalDebt' in by['2026-03-31'], false);
assert.equal(fieldCount(by['2026-03-31']), 3);
// a quarter with revenue but no net income is not emitted
assert.equal('2025-09-30' in by, false);
// future period ends are dropped
assert.equal(quartersFromFacts(facts, { asOf: '2026-08-15' })[0].periodEnd, '2026-06-30');
// no us-gaap facts (IFRS filer / fund) -> nothing, never a placeholder
assert.deepEqual(quartersFromFacts({ cik: 1, facts: { 'ifrs-full': {} } }), []);
assert.equal(quarterValue([], '2026-09-30'), null);
assert.equal(cik10(320193), '0000320193');
assert.ok(RESTRICTED_SOURCE.test('mcp:FMP-statements/income-statement/AAPL'));
assert.ok(RESTRICTED_SOURCE.test('mcp:Alpha-Vantage-INCOME_STATEMENT/AVGO'));
assert.ok(!RESTRICTED_SOURCE.test(q3.source));
assert.ok(!RESTRICTED_SOURCE.test('mcp:Robinhood-get_sec_filing/abc'));

// coverage report: before/after counts, restricted-provider count, and names that would LOSE coverage are listed
const rep = coverageReport(['AAA', 'BBB', 'CCC'],
  { AAA: { quarters: [{ periodEnd: '2026-09-30', revenue: 1, netIncome: 1, source: 'mcp:FMP-statements/income-statement/AAA' }] },
    BBB: { quarters: [{ periodEnd: '2026-09-30', revenue: 1, netIncome: 1, source: 'mcp:Robinhood-get_sec_filing/x' }] } },
  { AAA: { quarters: [q3] } }, { BBB: 'retrieval failed: HTTP 503', CCC: 'no SEC CIK for this ticker (fund, index or foreign listing)' }, '2026-12-03');
assert.equal(rep.before.within120, 2); assert.equal(rep.before.fromRestrictedProvider, 1);
assert.equal(rep.after.within120, 1); assert.deepEqual(rep.lostCoverage, ['BBB']);
assert.equal(rep.after.fieldHistogram['6/7'], 1);
assert.equal(rep.notCovered.find((r) => r.ticker === 'CCC').note.startsWith('no SEC CIK'), true);
console.log('edgar.test.mjs ok');
