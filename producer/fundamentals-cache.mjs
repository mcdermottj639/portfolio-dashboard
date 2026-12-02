// producer/fundamentals-cache.mjs — pure helpers for the public fundamentals cache (2026-12-02).
// WHY: Alpha Vantage is on the FREE key (25 requests/day, 5/min) and Robinhood get_financials lags weeks
// behind earnings, so the Agentic research kept losing names to STALE FEED. A daily fill task banks each
// company's newest quarterly statements in producer/fundamentals-cache.json (company financials only —
// never account data); the research workflow reads the cache instead of spending AV calls again.
// Nothing here loosens a window: evidence is only offered inside the same 120-day quality/growth window.
export const EVIDENCE_WINDOW_DAYS = 120;   // same window the evidence checker enforces
export const REFRESH_WINDOW_DAYS = 100;    // refresh BEFORE the 120d window closes
export const SUPERSEDE_GAP_DAYS = 75;      // a report > 75d after a quarter's end covers a LATER quarter
export const DEFAULT_BUDGET = 18;          // of 25 AV calls/day; headroom for producer + Apex scan
export const KEEP_QUARTERS = 5;
export const FMP_BUDGET = 200;             // of the free plan's 250 calls/day
export const FMP_DENIED_RETRY_DAYS = 30;   // free plan: a denied symbol is not retried for 30 days
export const FMP_ENDPOINTS = ['income-statement', 'cashflow-statement', 'balance-sheet-statement'];
// SOURCE ORDER (owner 2026-12-02): cache -> FMP (free, <=200/day) -> Alpha Vantage (free, <=18/day) -> SEC 8-K.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIso = (s) => typeof s === 'string' && ISO.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const up = (t) => String(t || '').toUpperCase();

export function newestQuarter(cache, ticker) {
  const q = cache && cache[up(ticker)] && cache[up(ticker)].quarters;
  return Array.isArray(q) && q.length ? q.slice().sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1))[0] : null;
}

// True when this ticker still needs a fresh quarter fetched.
export function needsRefresh(ticker, cache, { asOf, rhNewestQuarter = null, lastReported = null } = {}) {
  const c = newestQuarter(cache, ticker);
  const newest = [c && c.periodEnd, rhNewestQuarter].filter(isIso).sort().pop() || null;
  if (!newest || daysBetween(newest, asOf) > REFRESH_WINDOW_DAYS) return true;
  // Reported after the newest quarter we hold, and that report is for a later quarter than ours.
  if (isIso(lastReported) && lastReported <= asOf && daysBetween(newest, lastReported) > SUPERSEDE_GAP_DAYS) return true;
  return false;
}

const FUNCS = ['INCOME_STATEMENT', 'BALANCE_SHEET', 'CASH_FLOW'];
export function isFmpDenied(ticker, cache, asOf) {
  const d = cache && cache[up(ticker)] && cache[up(ticker)].fmpDenied;
  return isIso(d) && asOf ? daysBetween(d, asOf) <= FMP_DENIED_RETRY_DAYS : false;
}
// Ordered fill plan. info = { TICKER: { rhNewestQuarter, lastReported } }.
// fmp[] = tickers to pull from FMP (not recently denied), <= fmpBudget calls (income first for all, then cash flow, then balance sheet).
// plan[] = Alpha Vantage calls, ONLY for names FMP denied (free plan), <= budget; overflow[] = SEC 8-K fallback candidates.
export function planFill(universe, cache, info = {}, { budget = DEFAULT_BUDGET, fmpBudget = FMP_BUDGET, asOf, held = [], prior = [] } = {}) {
  const heldSet = new Set(held.map(up)), priorSet = new Set(prior.map(up));
  const seen = new Set();
  const cands = [];
  for (const raw of universe || []) {
    const t = up(raw); if (!t || seen.has(t)) continue; seen.add(t);
    const i = info[t] || {};
    if (!needsRefresh(t, cache, { asOf, rhNewestQuarter: i.rhNewestQuarter, lastReported: i.lastReported })) continue;
    const c = newestQuarter(cache, t);
    const newest = [c && c.periodEnd, i.rhNewestQuarter].filter(isIso).sort().pop() || '0000-00-00';
    const top = heldSet.has(t) || priorSet.has(t);
    cands.push({ ticker: t, top, newest, denied: isFmpDenied(t, cache, asOf), reason: top ? (heldSet.has(t) ? 'held' : 'prior-target') : 'stale' });
  }
  cands.sort((a, b) => (b.top - a.top) || (a.newest < b.newest ? -1 : a.newest > b.newest ? 1 : a.ticker.localeCompare(b.ticker)));
  const nd = (x) => (x.newest === '0000-00-00' ? null : x.newest);
  // FMP phase
  const fmpC = cands.filter((c) => !c.denied);
  const fmp = []; let fused = 0;
  for (const ep of FMP_ENDPOINTS) for (const c of fmpC) {
    if (fused >= fmpBudget) break;
    let e = fmp.find((x) => x.ticker === c.ticker);
    if (!e) { if (ep !== FMP_ENDPOINTS[0]) continue; e = { ticker: c.ticker, reason: c.reason, newest: nd(c), endpoints: [] }; fmp.push(e); }
    e.endpoints.push(ep); fused++;
  }
  // Alpha Vantage phase: only FMP-denied names
  const avC = cands.filter((c) => c.denied);
  const plan = []; let used = 0; const overflow = [];
  for (const c of avC) {
    if (used < budget) { plan.push({ ticker: c.ticker, reason: c.reason, newest: nd(c), functions: [FUNCS[0]] }); used++; }
    else overflow.push(c.ticker);
  }
  // Leftover AV budget: BALANCE_SHEET then CASH_FLOW (quality leverage/FCF) for top-priority names only.
  for (const fn of FUNCS.slice(1)) for (const p of plan) {
    if (used >= budget) break;
    if (p.reason !== 'stale') { p.functions.push(fn); used++; }
  }
  return { asOf, fmpBudget, fmpCallsPlanned: fused, fmp, budget, callsPlanned: used, plan, overflow };
}

const fmt = (n) => (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : String(n));
// Evidence row for the newest quarter inside the 120-day window, else null.
export function evidenceFromCache(ticker, cache, asOf) {
  const q = newestQuarter(cache, ticker);
  if (!q || !isIso(q.periodEnd) || q.periodEnd > asOf) return null;
  const age = daysBetween(q.periodEnd, asOf);
  if (age > EVIDENCE_WINDOW_DAYS) return null;
  const bits = [`quarter ended ${q.periodEnd}: revenue ${fmt(q.revenue)}`];
  if (Number.isFinite(q.grossProfit)) bits.push(`gross profit ${fmt(q.grossProfit)}`);
  bits.push(`net income ${fmt(q.netIncome)}`);
  if (Number.isFinite(q.operatingCashFlow)) bits.push(`operating cash flow ${fmt(q.operatingCashFlow)}`);
  if (Number.isFinite(q.capex)) bits.push(`capex ${fmt(q.capex)}`);
  if (Number.isFinite(q.totalDebt)) bits.push(`total debt ${fmt(q.totalDebt)}`);
  if (Number.isFinite(q.totalEquity)) bits.push(`equity ${fmt(q.totalEquity)}`);
  return { source: q.source, asOf: q.periodEnd, claim: bits.join(', ') };
}

const NUM = ['revenue', 'grossProfit', 'netIncome', 'operatingCashFlow', 'capex', 'totalDebt', 'totalEquity'];
// Validate one quarter: ISO periodEnd not after asOf, finite numbers, revenue+netIncome required.
export function validateQuarter(q, asOf) {
  if (!q || !isIso(q.periodEnd)) return 'bad periodEnd';
  if (asOf && q.periodEnd > asOf) return 'future periodEnd';
  if (!Number.isFinite(q.revenue) || !Number.isFinite(q.netIncome)) return 'revenue/netIncome not finite';
  for (const k of NUM) if (q[k] !== undefined && q[k] !== null && !Number.isFinite(q[k])) return `${k} not finite`;
  if (!q.source || typeof q.source !== 'string') return 'missing source';
  return null;
}

// Merge a quarter into the cache (same periodEnd: fields combine, new non-null values win). Keeps newest 5.
export function mergeQuarter(cache, ticker, q, { lastReportDate } = {}) {
  const t = up(ticker); const out = { ...(cache || {}) };
  const cur = out[t] || { quarters: [] };
  const rest = cur.quarters.filter((x) => x.periodEnd !== q.periodEnd);
  const old = cur.quarters.find((x) => x.periodEnd === q.periodEnd) || {};
  const clean = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null));
  const merged = { ...old, ...clean };
  const quarters = [merged, ...rest].sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1)).slice(0, KEEP_QUARTERS);
  out[t] = { ...cur, quarters, ...(lastReportDate ? { lastReportDate } : {}) };
  return out;
}

const num = (v) => { if (v === undefined || v === null || v === 'None' || v === '') return undefined; const n = Number(v); return Number.isFinite(n) ? n : NaN; };
// Parse Alpha Vantage statement JSON (any of the three) into partial quarters keyed by periodEnd.
export function parseAlphaVantage(ticker, json, fn) {
  const t = up(ticker); const fetchedAt = new Date().toISOString().slice(0, 10);
  const rows = (json && json.quarterlyReports) || [];
  const f = fn || (rows[0] && rows[0].totalRevenue !== undefined ? 'INCOME_STATEMENT' : rows[0] && rows[0].totalShareholderEquity !== undefined ? 'BALANCE_SHEET' : 'CASH_FLOW');
  return rows.map((r) => {
    const q = { periodEnd: r.fiscalDateEnding, source: `mcp:Alpha-Vantage-${f}/${t}`, fetchedAt };
    if (f === 'INCOME_STATEMENT') Object.assign(q, { revenue: num(r.totalRevenue), grossProfit: num(r.grossProfit), netIncome: num(r.netIncome) });
    else if (f === 'BALANCE_SHEET') {
      const d = num(r.shortLongTermDebtTotal); Object.assign(q, { totalDebt: d !== undefined ? d : num(r.longTermDebt), totalEquity: num(r.totalShareholderEquity) });
    } else Object.assign(q, { operatingCashFlow: num(r.operatingCashflow), capex: num(r.capitalExpenditures) });
    return q;
  });
}

export function markFmpDenied(cache, ticker, date) {
  const t = up(ticker); const cur = (cache && cache[t]) || { quarters: [] };
  return { ...(cache || {}), [t]: { ...cur, quarters: cur.quarters || [], fmpDenied: date } };
}
export const isFmpDeniedText = (x) => /access denied|higher plan|upgrade your plan|not available (on|under) (this|your) (plan|subscription)/i.test(typeof x === 'string' ? x : JSON.stringify(x || '').slice(0, 600));
// Parse an FMP statements response (array of rows; income-statement / cashflow-statement / balance-sheet-statement).
export function parseFmp(ticker, rows, endpoint) {
  const t = up(ticker); const fetchedAt = new Date().toISOString().slice(0, 10);
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const q = { periodEnd: r.date, source: `mcp:FMP-statements/${endpoint}/${t}`, fetchedAt };
    if (r.filingDate) q.filingDate = r.filingDate;
    if (endpoint === 'income-statement') Object.assign(q, { revenue: num(r.revenue), grossProfit: num(r.grossProfit), netIncome: num(r.netIncome) });
    else if (endpoint === 'cashflow-statement') { const c = num(r.capitalExpenditure); Object.assign(q, { operatingCashFlow: num(r.operatingCashFlow), capex: Number.isFinite(c) ? Math.abs(c) : c }); }
    else Object.assign(q, { totalDebt: num(r.totalDebt), totalEquity: num(r.totalStockholdersEquity) });
    return q;
  });
}
