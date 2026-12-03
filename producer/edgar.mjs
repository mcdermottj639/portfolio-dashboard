// producer/edgar.mjs — pure helpers that turn SEC EDGAR "companyfacts" JSON into quarterly rows (2026-12-03).
//
// WHY: owner decision Dec 2 2026 — FMP and Alpha Vantage are removed as data sources (licensing terms).
// Reported company financials now come from the SEC's own XBRL API (data.sec.gov/api/xbrl/companyfacts),
// whose filing content the SEC states is free to access and reuse. See docs/data-sources.md.
//
// SHAPE: rows match producer/fundamentals-cache.json quarters, so the same validators and evidence
// helpers read them:  { periodEnd, revenue, grossProfit?, netIncome, operatingCashFlow?, capex?,
// totalDebt?, totalEquity?, source, filingDate, form, derived? }.
//
// RULES (never loosen): a field is written only when the filing data supports it. Nothing is estimated,
// defaulted or carried forward. A quarter needs BOTH revenue and net income or it is not emitted.
// Fourth quarters and cash-flow quarters are not reported as 3-month facts in XBRL; they are derived as
// (longer period) minus (the period ending one quarter earlier, same start) and flagged `derived`.

const DAY = 86400000;
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const isQ = (d) => d >= 80 && d <= 100;

export const TAGS = {
  revenue: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet',
    'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense'],
  netIncome: ['NetIncomeLoss', 'ProfitLoss'],
  grossProfit: ['GrossProfit'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities',
    'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  totalEquity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
};

const usd = (facts, tag) => {
  const g = facts && facts.facts && facts.facts['us-gaap'];
  const u = g && g[tag] && g[tag].units && g[tag].units.USD;
  return Array.isArray(u) ? u : [];
};

// One row per (start,end): the most recently filed value wins (a later filing restates an earlier one).
function dedupe(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!r || !r.end || !Number.isFinite(r.val)) continue;
    const k = (r.start || '') + '|' + r.end;
    const cur = m.get(k);
    if (!cur || String(r.filed || '') > String(cur.filed || '')) m.set(k, r);
  }
  return [...m.values()];
}

// 3-month value of a duration concept for the quarter ending `end`: reported directly, or derived.
export function quarterValue(rows, end) {
  const at = rows.filter((r) => r.end === end && r.start);
  const direct = at.find((r) => isQ(days(r.start, r.end)));
  if (direct) return { val: direct.val, accn: direct.accn, filed: direct.filed, form: direct.form, derived: false };
  const longer = at.filter((r) => days(r.start, r.end) > 100).sort((a, b) => days(a.start, a.end) - days(b.start, b.end));
  for (const a of longer) {
    const b = rows.find((r) => r.start === a.start && r.end < end && isQ(days(r.end, end)));
    if (b) return { val: a.val - b.val, accn: a.accn, filed: a.filed, form: a.form, derived: true };
  }
  return null;
}

function firstQuarter(facts, tags, end) {
  for (const t of tags) {
    const q = quarterValue(dedupe(usd(facts, t)), end);
    if (q) return { ...q, tag: t };
  }
  return null;
}
function instant(facts, tags, end) {
  for (const t of tags) {
    const r = dedupe(usd(facts, t)).find((x) => x.end === end && !x.start);
    if (r) return { val: r.val, tag: t };
  }
  return null;
}
// Total debt only where the filing gives a combined figure, or both long-term pieces. Otherwise omitted.
function totalDebt(facts, end) {
  const comb = instant(facts, ['DebtLongtermAndShorttermCombinedAmount'], end);
  if (comb) return { val: comb.val, basis: comb.tag };
  const nc = instant(facts, ['LongTermDebtNoncurrent'], end), cur = instant(facts, ['LongTermDebtCurrent'], end);
  if (nc && cur) {
    const st = instant(facts, ['ShortTermBorrowings'], end);
    return { val: nc.val + cur.val + (st ? st.val : 0), basis: 'LongTermDebtNoncurrent+LongTermDebtCurrent' + (st ? '+ShortTermBorrowings' : '') };
  }
  return null;
}

export const cik10 = (cik) => String(cik).replace(/\D/g, '').padStart(10, '0');

// Newest `keep` quarters that have both revenue and net income. `asOf` (YYYY-MM-DD) drops future ends.
export function quartersFromFacts(facts, { keep = 5, asOf = null, fetchedAt = null } = {}) {
  if (!facts || !facts.facts || !facts.facts['us-gaap']) return [];
  const cik = cik10(facts.cik);
  const ends = new Set();
  for (const t of TAGS.revenue) for (const r of usd(facts, t)) if (r.end && r.start) ends.add(r.end);
  const out = [];
  for (const end of [...ends].sort().reverse()) {
    if (asOf && end > asOf) continue;
    const rev = firstQuarter(facts, TAGS.revenue, end);
    const ni = firstQuarter(facts, TAGS.netIncome, end);
    if (!rev || !ni) continue;
    const q = {
      periodEnd: end, revenue: rev.val, netIncome: ni.val,
      source: `sec:companyfacts/CIK${cik}/${rev.accn}`, filingDate: rev.filed, form: rev.form,
    };
    if (fetchedAt) q.fetchedAt = fetchedAt;
    const derived = [];
    if (rev.derived) derived.push('revenue');
    if (ni.derived) derived.push('netIncome');
    for (const k of ['grossProfit', 'operatingCashFlow', 'capex']) {
      const v = firstQuarter(facts, TAGS[k], end);
      if (v) { q[k] = k === 'capex' ? Math.abs(v.val) : v.val; if (v.derived) derived.push(k); }
    }
    const eq = instant(facts, TAGS.totalEquity, end);
    if (eq) q.totalEquity = eq.val;
    const debt = totalDebt(facts, end);
    if (debt) { q.totalDebt = debt.val; q.debtBasis = debt.basis; }
    if (derived.length) q.derived = derived;
    out.push(q);
    if (out.length >= keep) break;
  }
  return out;
}

export const FIELDS = ['revenue', 'grossProfit', 'netIncome', 'operatingCashFlow', 'capex', 'totalDebt', 'totalEquity'];
export const fieldCount = (q) => (q ? FIELDS.filter((k) => Number.isFinite(q[k])).length : 0);

// Any provider string that must never appear in a public file again.
export const RESTRICTED_SOURCE = /fmp|financialmodelingprep|alpha[-_ ]?vantage|alphavantage/i;
