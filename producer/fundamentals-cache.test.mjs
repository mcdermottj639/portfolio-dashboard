import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { needsRefresh, planFill, evidenceFromCache, mergeQuarter, validateQuarter, daysBetween, quarterStillCurrent, reportDatesNeeded } from './fundamentals-cache.mjs';
import { ingest } from './fundamentals-fill.mjs';
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const AS = '2026-12-02';
const q = (periodEnd, extra = {}) => ({ periodEnd, revenue: 1e9, netIncome: 1e8, source: 'mcp:Robinhood-get_sec_filing/x', fetchedAt: '2026-12-01', ...extra });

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
test('planFill: SEC-only list (held/prior first, then oldest), funds excluded, no fmp/AV plan', () => {
  const cache = { OLD: { quarters: [q('2026-01-31')] }, OLDER: { quarters: [q('2025-12-31')] }, HELD: { quarters: [q('2026-03-31')] }, FRESH: { quarters: [q('2026-10-31')] } };
  const r = planFill(['OLD', 'OLDER', 'HELD', 'FRESH', 'NEW', 'old', 'SPY', 'VTI', 'VOO', 'IVV', 'SCHD', 'GLDM', 'QQQ', 'DIA', 'iwm'], cache, {}, { asOf: AS, held: ['HELD'], prior: ['NEW'] });
  assert.deepEqual(r.sec.map((p) => p.ticker), ['NEW', 'HELD', 'OLDER', 'OLD']);
  assert.deepEqual(r.sec.map((p) => p.reason), ['prior-target', 'held', 'stale', 'stale']);
  assert.equal(r.sec[0].newest, null); assert.equal(r.sec[1].newest, '2026-03-31');
  assert.equal(r.fmp, undefined); assert.equal(r.plan, undefined); assert.equal(r.fmpBudget, undefined); assert.equal(r.budget, undefined);
  assert.equal(planFill(['SPY', 'GLDM'], {}, {}, { asOf: AS }).sec.length, 0);
  // a leftover fmpDenied flag on an old cache row does not change planning
  assert.deepEqual(planFill(['AVGO'], { AVGO: { quarters: [], fmpDenied: '2026-12-01' } }, {}, { asOf: AS }).sec.map((p) => p.ticker), ['AVGO']);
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
test('validateQuarter rejects future dates, NaN, bad ISO, missing source', () => {
  assert.equal(validateQuarter(q('2026-12-03'), AS), 'future periodEnd');
  assert.match(validateQuarter(q('2026-09-30', { revenue: NaN }), AS), /not finite/);
  assert.match(validateQuarter(q('2026-09-30', { capex: Infinity }), AS), /capex not finite/);
  assert.equal(validateQuarter(q('09/30/2026'), AS), 'bad periodEnd');
  assert.equal(validateQuarter({ ...q('2026-09-30'), source: '' }, AS), 'missing source');
  assert.equal(validateQuarter(q('2026-09-30'), AS), null);
});
test('ingest: SEC rows merge; rejects future/NaN; rejects new FMP and Alpha Vantage raw files and removed-provider sources', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fund-'));
  try {
    const w = (f, o) => writeFileSync(join(dir, f), typeof o === 'string' ? o : JSON.stringify(o));
    w('JPM.sec.json', { periodEnd: '2026-09-30', revenue: 4.6e10, netIncome: 1.4e10, operatingCashFlow: 1e10, source: 'mcp:Robinhood-get_sec_filing/abc123' });
    w('BAD.sec.json', [{ periodEnd: '2027-01-31', revenue: 1, netIncome: 1, source: 's' }, { periodEnd: '2026-09-30', revenue: 'x', netIncome: 1, source: 's' }]);
    w('NVDA.fmp-income-statement.json', [{ date: '2026-10-25', revenue: 57006000000, netIncome: 31910000000 }]);
    w('NVDA.INCOME_STATEMENT.json', { quarterlyReports: [{ fiscalDateEnding: '2026-10-26', totalRevenue: '57006000000', netIncome: '31910000000' }] });
    w('AVGO.fmp-income-statement.json', 'ACCESS DENIED: this endpoint requires a higher plan');
    w('LAUN.sec.json', { periodEnd: '2026-09-30', revenue: 1, netIncome: 1, source: 'mcp:Alpha-Vantage-INCOME_STATEMENT/LAUN' });
    const r = ingest(dir, {}, AS);
    assert.equal(r.merged, 1); assert.equal(r.cache.JPM.quarters[0].source, 'mcp:Robinhood-get_sec_filing/abc123');
    assert.ok(!r.cache.NVDA && !r.cache.AVGO && !r.cache.BAD && !r.cache.LAUN);
    assert.equal(r.rejected.filter((x) => /not a SEC raw file/.test(x)).length, 3);
    assert.ok(r.rejected.some((x) => /BAD.*future/.test(x)) && r.rejected.some((x) => /BAD.*not finite/.test(x)) && r.rejected.some((x) => /LAUN.*removed provider/.test(x)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('existing FMP/AV rows are kept in the cache (nothing deleted) but never offered as evidence', () => {
  const old = { NVDA: { quarters: [{ periodEnd: '2026-10-25', revenue: 5.7e10, netIncome: 3.2e10, source: 'mcp:FMP-statements/income-statement/NVDA', fetchedAt: '2026-12-02' }], fmpDenied: '2026-12-02' } };
  assert.equal(evidenceFromCache('NVDA', old, AS), null); assert.equal(old.NVDA.quarters.length, 1);
  assert.equal(mergeQuarter(old, 'NVDA', q('2026-07-27')).NVDA.fmpDenied, '2026-12-02');
});
test('research ignores FMP/AV-sourced quarters: falls back to older SEC quarter, else uncached', () => {
  const fmp = q('2026-10-25', { source: 'mcp:FMP-statements/income-statement/NVDA' });
  const av = q('2026-10-26', { source: 'mcp:Alpha-Vantage-INCOME_STATEMENT/NVDA' });
  const sec = q('2026-09-30', { source: 'mcp:Robinhood-get_sec_filing/abc' });
  const mixed = { NVDA: { quarters: [fmp, av, sec] } };
  assert.equal(evidenceFromCache('NVDA', mixed, AS).asOf, '2026-09-30');
  assert.match(evidenceFromCache('NVDA', mixed, AS).source, /^mcp:Robinhood/);
  const only = { NVDA: { quarters: [fmp, av] } };
  assert.equal(evidenceFromCache('NVDA', only, AS), null);
  assert.equal(needsRefresh('NVDA', only, { asOf: AS }), true); // treated as uncached
  assert.equal(planFill(['NVDA'], only, {}, { asOf: AS }).sec[0].newest, null);
});
test('mergeQuarter: an SEC row replaces a removed-provider row for the same quarter (no FMP fields carried over)', () => {
  const fmp = { periodEnd: '2026-09-30', revenue: 7e10, netIncome: 1e10, capex: 5, totalDebt: 9, source: 'mcp:FMP-statements/income-statement/JPM' };
  const sec = { periodEnd: '2026-09-30', revenue: 5e10, netIncome: 1.5e10, source: 'sec:companyfacts/CIK0000019617/0001628280-26-069523' };
  const out = mergeQuarter({ JPM: { quarters: [fmp] } }, 'JPM', sec).JPM.quarters[0];
  assert.deepEqual(out, sec);
  // SEC-on-SEC still combines fields
  const a = mergeQuarter({ X: { quarters: [q('2026-09-30', { capex: 7 })] } }, 'X', q('2026-09-30', { revenue: 2e9 })).X.quarters[0];
  assert.equal(a.capex, 7); assert.equal(a.revenue, 2e9);
});

// REPORT-DATE RULE (Jack, 2026-12-24). Dates below are the real Robinhood ones read on Dec 31 2026.
const LLY = { reported: ['2026-04-30', '2026-08-05', '2026-10-29'], next: '2027-02-03' };
const NVDA = { reported: ['2026-05-20', '2026-08-26', '2026-11-17'], next: '2027-02-24' };
test('report-date rule: Lilly counts on Feb 3 (one report since Sep 30, the next one due that day)', () => {
  assert.equal(daysBetween('2026-09-30', '2027-02-03'), 126);
  assert.equal(quarterStillCurrent('2026-09-30', LLY, '2027-02-03'), true);
  const cache = { LLY: { quarters: [q('2026-09-30')] } };
  assert.equal(evidenceFromCache('LLY', cache, '2027-02-03'), null);                              // today's rule
  assert.equal(evidenceFromCache('lly', cache, '2027-02-03', { LLY }).asOf, '2026-09-30');        // with the dates
});
test('report-date rule: NVIDIA on Dec 1 stays out of date (a future date alone is not enough)', () => {
  assert.equal(quarterStillCurrent('2026-07-26', NVDA, '2026-12-01'), false);                     // reported twice since
  assert.equal(evidenceFromCache('NVDA', { NVDA: { quarters: [q('2026-07-26')] } }, '2026-12-01', { NVDA }), null);
});
test('report-date rule: once the company has reported, the 120 days decide again', () => {
  const after = { reported: [...LLY.reported, '2027-02-03'], next: '2027-04-29' };
  assert.equal(quarterStillCurrent('2026-09-30', after, '2027-02-03'), false);                    // reported that morning
  assert.equal(quarterStillCurrent('2026-09-30', after, '2027-02-10'), false);
  assert.equal(quarterStillCurrent('2026-09-30', LLY, '2027-02-04'), false);                      // date passed, no result shown yet
});
test('report-date rule: 160 days is the ceiling', () => {
  const late = { ...LLY, next: '2027-03-31' };
  assert.equal(daysBetween('2026-09-30', '2027-03-09'), 160);
  assert.equal(quarterStillCurrent('2026-09-30', late, '2027-03-09'), true);
  assert.equal(quarterStillCurrent('2026-09-30', late, '2027-03-10'), false);
});
test('report-date rule: no dates, a failed lookup or anything unclear behaves like today', () => {
  const D = '2027-02-03', cache = { LLY: { quarters: [q('2026-09-30')] } };
  const bad = [undefined, null, {}, [], 'x', { reported: [], next: D }, { reported: LLY.reported }, { reported: LLY.reported, next: null },
    { reported: LLY.reported, next: 'Feb 3' }, { reported: '2026-10-29', next: D }, { reported: [...LLY.reported, null], next: D },
    { reported: [...LLY.reported, '2027-05-01'], next: '2027-05-02' },  // a "reported" date after the run date
    { reported: ['2026-10-29'], next: D },                             // list too short to show nothing is missing
    { reported: ['2026-08-05'], next: D },                             // no report since the quarter ended
    { reported: LLY.reported, next: '2027-02-02' }];                   // next date already past
  for (const d of bad) {
    assert.equal(quarterStillCurrent('2026-09-30', d, D), false, JSON.stringify(d));
    assert.equal(evidenceFromCache('LLY', cache, D, { LLY: d }), null);
    // inside 120 days the dates are never consulted
    assert.deepEqual(evidenceFromCache('LLY', cache, '2027-01-28', { LLY: d }), evidenceFromCache('LLY', cache, '2027-01-28'));
  }
  assert.equal(quarterStillCurrent('2026-09-30', { ...LLY, reported: [...LLY.reported, '2026-10-29'] }, D), true); // same date listed twice is one report
  for (const rd of [undefined, null, {}, 'x']) assert.equal(evidenceFromCache('LLY', cache, D, rd), null);
});
test('reportDatesNeeded: only stocks with no cached quarter inside 120 days, never a fund', () => {
  const cache = { OLD: { quarters: [q('2026-09-30')] }, NEW: { quarters: [q('2026-12-31')] }, AVONLY: { quarters: [q('2026-12-31', { source: 'mcp:FMP-x/AVONLY' })] } };
  assert.deepEqual(reportDatesNeeded(['old', 'NEW', 'AVONLY', 'NONE', 'SPY', 'GLDM', 'OLD', ''], cache, '2027-02-03'), ['OLD', 'AVONLY', 'NONE']);
  assert.deepEqual(reportDatesNeeded(['OLD', 'NEW'], cache, '2027-01-20'), []);
  assert.deepEqual(reportDatesNeeded(null, cache, '2027-02-03'), []);
});

console.log(`${n} fundamentals-cache tests passed`);
