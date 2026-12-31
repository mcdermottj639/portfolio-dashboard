// Evidence checks validate traceability/coverage, not the truth of an LLM's claim.
import { quarterStillCurrent, REPORT_RULE_MAX_DAYS } from './fundamentals-cache.mjs';
export const RESEARCH_VERSION = 'evidence-v1';
export const RESEARCH_SLEEVES = ['momentum', 'quality', 'growth', 'catalyst'];
const age = (day, asOf) => (Date.parse(asOf) - Date.parse(day)) / 86400000;
export function validEvidence(rows, asOf, maxAge = 120) {
  return Array.isArray(rows) && rows.some(e => e && typeof e.source === 'string'
    && /^(https:\/\/|mcp:)/.test(e.source) && typeof e.claim === 'string' && e.claim.trim().length >= 8
    && /^\d{4}-\d{2}-\d{2}$/.test(e.asOf) && age(e.asOf, asOf) >= 0 && age(e.asOf, asOf) <= maxAge);
}
const STALE_RE = /stale feed|outside (the )?(120-day )?window|older than 120 days|days old|no in-window/i;
export const staleFeed = x => !!x && x.status !== 'observed' && STALE_RE.test(x.note || '');
export function assessResearch(raw, asOf) {
  const rankings = raw.ranking || [], evidence = raw.research?.evidence || {};
  // REPORT-DATE RULE (quarterStillCurrent, fundamentals-cache.mjs): quality and growth only, judged by the dates the
  // workflow was given and returned. reportDateRule records each name that needed it; no dates, no difference.
  const dates = raw.reportDates || {}, reportDateRule = {};
  const rows = rankings.map(r => {
    const ticker = r.t || r.ticker, reasons = [], supported = [];
    for (const sleeve of RESEARCH_SLEEVES) {
      const x = evidence[ticker]?.[sleeve], tight = sleeve === 'momentum' || sleeve === 'catalyst';
      if (x?.status !== 'observed' || !Number.isFinite(x.score) || x.score < 0 || x.score > 10) continue;
      if (validEvidence(x.evidence, asOf, tight ? 14 : 120)) { supported.push(sleeve); continue; }
      if (tight || !Array.isArray(x.evidence)) continue;
      const own = dates[String(ticker).toUpperCase()];
      const kept = x.evidence.find(e => validEvidence([e], asOf, REPORT_RULE_MAX_DAYS) && quarterStillCurrent(e.asOf, own, asOf));
      if (kept) { supported.push(sleeve); reportDateRule[ticker] = { quarterEnd: kept.asOf, nextReport: own.next }; }
    }
    if (supported.length < 3 || !supported.includes('quality')) {
      reasons.push('need quality and at least three supported sleeves');
      // Say so loudly when the gap is a lagging financials feed rather than a research judgment (2026-12-01, NVDA).
      const lag = ['quality', 'growth'].filter(k => staleFeed(evidence[ticker]?.[k]));
      if (lag.length) reasons.push(`STALE FEED: ${lag.join(' + ')} financials older than 120 days — excluded by data lag, not research`);
    }
    if (!(r.px > 0 && r.hi >= r.px && r.lo > 0 && r.hi > r.lo)
        || !validEvidence(r.evidence, asOf, 5)) reasons.push('fresh, sourced price/range inputs missing');
    return { ticker, supported, eligible: !reasons.length, reasons };
  });
  const selected = (raw.allocation?.picks || raw.picks || []).filter(p => !['SPY', 'VTI', 'VOO', 'IVV'].includes(p.ticker));
  const errors = [];
  if (raw.researchVersion !== RESEARCH_VERSION) errors.push('full evidence-v1 workflow output required');
  for (const p of selected) {
    const row = rows.find(r => r.ticker === p.ticker), v = (raw.verdicts || []).find(v => v.t === p.ticker);
    if (!row?.eligible) errors.push(`${p.ticker}: ${row?.reasons.join('; ') || 'no research row'}`);
    if (!v || v.businessOk !== true || v.rec === 'avoid' || !validEvidence(v.evidence, asOf, 30)) errors.push(`${p.ticker}: supported adversarial verification required`);
  }
  return { version: RESEARCH_VERSION, status: errors.length ? 'incomplete' : 'verified-coverage',
    coverage: rows.length ? rows.filter(r => r.eligible).length / rows.length : 0,
    eligible: rows.filter(r => r.eligible).length, universe: rows.length, rows, errors,
    staleFeed: rows.filter(r => r.reasons.some(x => x.startsWith('STALE FEED'))).map(r => r.ticker),
    ...(Object.keys(reportDateRule).length ? { reportDateRule } : {}),
    evidence, note: 'Traceable sources and coverage; not independent fact verification.' };
}

// FIX A (2026-12-01, owner-approved): hold gap-ridden research. A lagging financials feed can exclude many
// names at once (NVDA/AVGO/JPM/XOM/T on Dec 1); promoting a target built on that silently drops good
// names. When the stale-feed names cover more than STALE_FEED_MAX_PCT of the non-fund universe, or any
// currently held / prior-target name is among them, the target is NOT promoted (the committed one stays).
export const STALE_FEED_MAX_PCT = 15;
export const FUND_TICKERS = new Set(['SPY', 'VTI', 'VOO', 'IVV', 'QQQ', 'SCHD', 'GLDM', 'GLD', 'IAU', 'VIG', 'NOBL', 'USMV', 'SPLV', 'DVY', 'SPHD']);
// ONE-TIME OWNER OVERRIDE (Jack, 2026-12-03 "One-time run past the hold"): ownerOverride=true waives ONLY the
// ">maxPct of universe" clause. A held or prior-target name that is STALE FEED still blocks. Never a default.
// waiveNames (Jack, 2026-12-07 "Yes, run it now"): named PRIOR-TARGET names the owner lets through as STALE FEED
// (excluded, not ranked). Only with ownerOverride; a HELD name is never waived.
export function staleFeedGate(research, { held = null, prior = null, maxPct = STALE_FEED_MAX_PCT, ownerOverride = false, waiveNames = [] } = {}) {
  const up = (s) => String(s).toUpperCase();
  const universe = (research?.rows || []).map((r) => up(r.ticker)).filter((t) => !FUND_TICKERS.has(t));
  const stale = [...new Set((research?.staleFeed || []).map(up))].filter((t) => !FUND_TICKERS.has(t));
  const pct = universe.length ? (stale.length / universe.length) * 100 : 0;
  const keep = new Set([...(held || []).map(up), ...((prior?.names || []).map((n) => up(n.ticker)))]);
  const heldSet = new Set((held || []).map(up));
  const waive = ownerOverride ? new Set((waiveNames || []).map(up).filter((t) => !heldSet.has(t))) : new Set();
  const protectedHit = stale.filter((t) => keep.has(t) && !waive.has(t));
  const waived = stale.filter((t) => keep.has(t) && waive.has(t));
  const overShare = pct > maxPct;
  const blocked = stale.length > 0 && ((overShare && !ownerOverride) || protectedHit.length > 0);
  const pctTxt = pct.toFixed(1);
  return { blocked, stale, protectedHit, waived, pct: Number(pctTxt), universe: universe.length,
    overridden: Boolean(ownerOverride && (overShare || waived.length) && stale.length > 0 && !blocked),
    message: blocked ? `RESEARCH_INCOMPLETE: stale feed for ${stale.join(', ')} (${pctTxt}% of universe) — target not promoted` : null };
}
