// producer/fundamentals-cache.mjs — pure helpers for the public fundamentals cache (2026-12-02).
// WHY: Robinhood get_financials lags weeks behind earnings, so the Agentic research kept losing names to
// STALE FEED. A daily fill task banks each company's newest quarterly figures from SEC filings (Robinhood SEC
// tools) in producer/fundamentals-cache.json (company financials only — never account data); the research
// workflow reads the cache. OWNER DECISION 2026-12-02: Alpha Vantage and FMP are removed as data sources for
// licensing reasons — this module plans SEC-only and no longer produces or parses AV/FMP rows. Existing cached
// rows from those sources may remain (nothing is deleted here); they are not refreshed from those sources.
// Evidence is only offered inside the 120-day quality/growth window, or while quarterStillCurrent below says the
// company's next report is not out yet (needs report dates; without them the 120 days decide alone).
export const EVIDENCE_WINDOW_DAYS = 120;   // same window the evidence checker enforces
export const REPORT_RULE_MAX_DAYS = 160;   // ceiling for the report-date rule
export const REFRESH_WINDOW_DAYS = 100;    // refresh BEFORE the 120d window closes
export const SUPERSEDE_GAP_DAYS = 75;      // a report > 75d after a quarter's end covers a LATER quarter
export const KEEP_QUARTERS = 5;
// Funds have no company financials; never plan them (they were wrongly planned before 2026-12-03).
export const FUND_TICKERS = new Set(['SPY', 'VTI', 'VOO', 'IVV', 'SCHD', 'GLDM', 'QQQ', 'DIA', 'IWM']);
// SOURCE ORDER (owner 2026-12-02/03): Robinhood get_financials -> this cache (SEC-sourced) -> Robinhood SEC tools.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIso = (s) => typeof s === 'string' && ISO.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const up = (t) => String(t || '').toUpperCase();

// Rows sourced from the removed providers (owner 2026-12-02, licensing) stay in the file but are never used as research evidence.
export const isRemovedSource = (src) => /^mcp:(FMP|Alpha)|alpha[-\s_]?vantage|financialmodelingprep|^https?:\/\/[^/]*(alphavantage|financialmodelingprep)/i.test(String(src || ''));
export function newestQuarter(cache, ticker) {
  const all = cache && cache[up(ticker)] && cache[up(ticker)].quarters;
  const q = Array.isArray(all) ? all.filter((x) => x && !isRemovedSource(x.source)) : null;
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

// Ordered SEC fill plan. info = { TICKER: { rhNewestQuarter, lastReported } }.
// sec[] = tickers that need a newer quarter from SEC filings (held/prior first, then oldest newest-quarter first).
// Funds are excluded.
export function planFill(universe, cache, info = {}, { asOf, held = [], prior = [] } = {}) {
  const heldSet = new Set(held.map(up)), priorSet = new Set(prior.map(up));
  const seen = new Set();
  const cands = [];
  for (const raw of universe || []) {
    const t = up(raw); if (!t || seen.has(t) || FUND_TICKERS.has(t)) continue; seen.add(t);
    const i = info[t] || {};
    if (!needsRefresh(t, cache, { asOf, rhNewestQuarter: i.rhNewestQuarter, lastReported: i.lastReported })) continue;
    const c = newestQuarter(cache, t);
    const newest = [c && c.periodEnd, i.rhNewestQuarter].filter(isIso).sort().pop() || '0000-00-00';
    const top = heldSet.has(t) || priorSet.has(t);
    cands.push({ ticker: t, top, newest, reason: top ? (heldSet.has(t) ? 'held' : 'prior-target') : 'stale' });
  }
  cands.sort((a, b) => (b.top - a.top) || (a.newest < b.newest ? -1 : a.newest > b.newest ? 1 : a.ticker.localeCompare(b.ticker)));
  const sec = cands.map((c) => ({ ticker: c.ticker, reason: c.reason, newest: c.newest === '0000-00-00' ? null : c.newest }));
  return { asOf, source: 'sec', sec };
}

// REPORT-DATE RULE (Jack, 2026-12-24): a company's numbers count as current until its next report is due. Once it has
// reported, the 120-day limit applies again, so a late feed is still caught (NVDA, 2026-12-01: its July 26 quarter was
// on file, its next date was Feb 24, but it had reported twice since). A future date alone is therefore not enough.
//   dates = { reported: [every Robinhood report.date with an eps.actual], next: the earliest report.date without one }
// Anything missing, malformed or unclear is false, which leaves the 120-day limit in charge. The list must reach back to
// a report on or before the quarter's end: without one, "exactly one since" cannot be told from a list cut short.
export function quarterStillCurrent(periodEnd, dates, asOf) {
  const reported = Array.isArray(dates?.reported) ? dates.reported : [];
  if (![periodEnd, asOf, dates?.next, ...reported].every(isIso) || reported.some((d) => d > asOf)) return false;
  return dates.next >= asOf                                              // not due yet; due today still counts
    && new Set(reported.filter((d) => d > periodEnd)).size === 1         // only this quarter's own report is out
    && reported.some((d) => d <= periodEnd)
    && daysBetween(periodEnd, asOf) <= REPORT_RULE_MAX_DAYS;
}

// The only stocks whose report dates are worth looking up: no cached quarter inside the 120-day window.
export function reportDatesNeeded(universe, cache, asOf) {
  return [...new Set((universe || []).map(up))].filter((t) => t && !FUND_TICKERS.has(t) && !evidenceFromCache(t, cache, asOf));
}

const fmt = (n) => (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : String(n));
// Evidence row for the newest quarter inside the 120-day window (or still current by its report dates), else null.
export function evidenceFromCache(ticker, cache, asOf, reportDates = null) {
  const q = newestQuarter(cache, ticker);
  if (!q || !isIso(q.periodEnd) || q.periodEnd > asOf) return null;
  const age = daysBetween(q.periodEnd, asOf);
  if (age > EVIDENCE_WINDOW_DAYS && !quarterStillCurrent(q.periodEnd, reportDates?.[up(ticker)], asOf)) return null;
  // Translate only the collector's exact Company Facts identifier. Keep
  // the accession in the claim and the original stored quarter untouched.
  const match = /^sec:companyfacts\/CIK(\d{10})\/(\d{10}-\d{2}-\d{6})$/.exec(q.source);
  const source = match ? 'https://data.sec.gov/api/xbrl/companyfacts/CIK' + match[1] + '.json' : q.source;
  if (typeof source !== 'string' || !/^(https:\/\/|mcp:)/.test(source)) return null;
  if (q.filingDate && q.filingDate > asOf) return null;
  const bits = [`quarter ended ${q.periodEnd}: revenue ${fmt(q.revenue)}`];
  if (Number.isFinite(q.grossProfit)) bits.push(`gross profit ${fmt(q.grossProfit)}`);
  bits.push(`net income ${fmt(q.netIncome)}`);
  if (Number.isFinite(q.operatingCashFlow)) bits.push(`operating cash flow ${fmt(q.operatingCashFlow)}`);
  if (Number.isFinite(q.capex)) bits.push(`capex ${fmt(q.capex)}`);
  if (Number.isFinite(q.totalDebt)) bits.push(`total debt ${fmt(q.totalDebt)}`);
  if (Number.isFinite(q.totalEquity)) bits.push(`equity ${fmt(q.totalEquity)}`);
  if (match) bits.push('SEC accession ' + match[2]);
  if (q.fieldSources?.operatingCashFlow && Number.isFinite(q.operatingCashFlow))
    bits.push('Operating cash flow source ' + q.fieldSources.operatingCashFlow);
  if (q.filingCaution) bits.push(q.filingCaution);
  return { source, asOf: q.periodEnd, claim: bits.join(', ') };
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

// Merge a quarter into the cache (same periodEnd: fields combine, new non-null values win; a removed-provider row is replaced). Keeps newest 5.
export function mergeQuarter(cache, ticker, q, { lastReportDate } = {}) {
  const t = up(ticker); const out = { ...(cache || {}) };
  const cur = out[t] || { quarters: [] };
  const rest = cur.quarters.filter((x) => x.periodEnd !== q.periodEnd);
  const prev = cur.quarters.find((x) => x.periodEnd === q.periodEnd) || {};
  // A row from a removed provider (FMP / Alpha Vantage, owner 2026-12-02) is REPLACED, never blended:
  // merging would carry its leftover fields (capex, debt, ...) under the new SEC source label.
  const old = isRemovedSource(prev.source) && !isRemovedSource(q.source) ? {} : prev;
  const clean = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null));
  const merged = { ...old, ...clean };
  const quarters = [merged, ...rest].sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1)).slice(0, KEEP_QUARTERS);
  out[t] = { ...cur, quarters, ...(lastReportDate ? { lastReportDate } : {}) };
  return out;
}
