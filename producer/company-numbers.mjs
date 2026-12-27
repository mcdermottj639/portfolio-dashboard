#!/usr/bin/env node
// producer/company-numbers.mjs — the company numbers behind Analyze: data/company-numbers.json.
//
// WHY (Jack, Dec 25 2026): Business quality said "Unknown" because the snapshot never carried an operating margin or a
// return on equity. The Analyze lab had both since Dec 2 (lab item F-1); they were never offered for the real app.
//
// SEC FILINGS ONLY. This file is public, so it may hold filing facts and nothing else (docs/data-sources.md). It reads
// saved replies of get_sec_filing_facts and get_sec_filing_index. Never add Robinhood statements, prices or P/E here.
//
//   node producer/company-numbers.mjs build --raw <dir> --asof YYYY-MM-DD [--universe A,B,C]   merge into the file
//   node producer/company-numbers.mjs plan  --asof YYYY-MM-DD [--universe A,B,C] [--max N]     which names are due
//   node producer/company-numbers.mjs check                                                    recompute every ratio
//
// Every row keeps the reported dollars beside the ratio, so anyone can redo the division. A missing figure is null with
// a reason. Nothing is estimated and no default is ever filled in. Freshness is judged by the page on the day it is read.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '../data/company-numbers.json');
export const SOURCE = 'SEC filings (10-K, 10-Q)';
// Revenue tags in order of preference for the same period: the total first, then narrower or older names for it.
const REVENUE = ['Revenues', 'RevenuesNetOfInterestExpense', 'RegulatedAndUnregulatedOperatingRevenue', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax'];
export const CONCEPTS = [...REVENUE, 'NetIncomeLoss', 'ProfitLoss', 'OperatingIncomeLoss',
  'StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'InterestIncomeExpenseNet', 'NoninterestExpense', 'RealEstateInvestmentPropertyNet'];
const DUE_DAYS = 100; // a quarter end older than this should have a newer filing by now
const RECHECK_DAYS = 7, NO_REPORT_DAYS = 30; // a name looked at this recently is not asked for again; a fund or foreign filer waits a month
const NO_REPORT = 'our filing source lists no annual or quarterly report for it (a fund, or a company that files abroad)';
const RATIOS = ['pm', 'om', 'roe', 'rg', 'eg'], filled = (t) => RATIOS.filter((k) => t[k] != null).length;
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
const day = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / 864e5);
const span = (r) => day(r.e) - day(r.s);
const isYear = (r) => span(r) >= 350 && span(r) <= 380;
const isQuarter = (r) => span(r) >= 77 && span(r) <= 119;
const r6 = (v) => v == null ? null : +v.toFixed(6);

// Company-wide facts only: a row with an axis is one segment or one equity component.
export function index(facts) {
  const d = {}, inst = {};
  for (const f of facts || []) {
    if ((f.axises || []).length || (f.unit && f.unit !== 'iso4217:USD')) continue;
    const v = num(f.value); if (v == null || !f.end_date) continue;
    if (f.start_date) (d[f.concept] ||= []).push({ s: f.start_date, e: f.end_date, v, id: f.filing_id });
    else (inst[f.concept] ||= []).push({ e: f.end_date, v, id: f.filing_id });
  }
  return { d, inst };
}
const newestEnd = (list) => (list || []).map((r) => r.e).sort().pop() || null;
const same = (list, s, e) => list.find((r) => Math.abs(day(r.s) - s) <= 8 && Math.abs(day(r.e) - e) <= 8);

// Last twelve months to the newest reported period: the fiscal year, or fiscal year + year to date − the same months a year before.
export function ttm(list) {
  const E = newestEnd(list); if (!E) return null;
  const at = list.filter((r) => r.e === E), fy = at.find(isYear);
  if (fy) return { v: fy.v, end: E, id: fy.id, how: 'fiscal year' };
  const ytd = at.slice().sort((a, b) => span(b) - span(a))[0];
  const year = list.find((r) => isYear(r) && Math.abs(day(ytd.s) - 1 - day(r.e)) <= 7);
  const prior = same(list, day(ytd.s) - 365, day(ytd.e) - 365);
  return year && prior ? { v: year.v + ytd.v - prior.v, end: E, id: ytd.id, how: 'fiscal year + year to date − prior year to date' } : null;
}
// One quarter: as reported, or for a fiscal fourth quarter the year minus its first nine months.
export function quarter(list, end) {
  const at = (list || []).filter((r) => Math.abs(day(r.e) - day(end)) <= 7), q = at.find(isQuarter); if (q) return q.v;
  const fy = at.find(isYear); if (!fy) return null;
  const nine = list.find((r) => Math.abs(day(r.s) - day(fy.s)) <= 8 && span(r) >= 240 && span(r) <= 290);
  return nine ? fy.v - nine.v : null;
}
const newestInst = (list) => (list || []).slice().sort((a, b) => (a.e < b.e ? 1 : -1))[0] || null;

// One company. `why` explains each null.
export function company(facts) {
  const { d, inst } = index(facts), why = {}, notes = [];
  // The tag that reaches the latest period wins; on a tie, the order above decides.
  const tags = REVENUE.filter((k) => d[k]).map((k) => ({ k, t: ttm(d[k]), end: newestEnd(d[k]) }));
  const best = tags.slice().sort((x, y) => (x.end < y.end ? 1 : x.end > y.end ? -1 : !!y.t - !!x.t || REVENUE.indexOf(x.k) - REVENUE.indexOf(y.k)))[0];
  const rev = best?.t || null, revList = best ? d[best.k] : null;
  const all = ttm(d.ProfitLoss), oi = ttm(d.OperatingIncomeLoss);
  const eq = newestInst(inst.StockholdersEquity), eqAll = newestInst(inst.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest);
  // Some 10-Ks give only profit including minority holders. It stands in for shareholders' profit when the two agree within
  // 3% on every period that reports both, or when the company reports no separate shareholders' figure at all.
  let ni = ttm(d.NetIncomeLoss), niList = d.NetIncomeLoss;
  if (all && (!ni || ni.end < all.end)) {
    const both = (d.NetIncomeLoss || []).map((r) => [r.v, d.ProfitLoss.find((x) => x.s === r.s && x.e === r.e)?.v]).filter(([, b]) => b != null);
    if (both.length ? both.every(([a, b]) => Math.abs(a - b) <= 0.03 * Math.abs(b)) : !d.NetIncomeLoss) {
      ni = all; if (!niList) niList = d.ProfitLoss; notes.push('profit includes minority holders' + (both.length ? ' (within 3% of the shareholders\u2019 figure)' : '')); } }
  const cls = d.InterestIncomeExpenseNet && d.NoninterestExpense ? 'bank' : inst.RealEstateInvestmentPropertyNet ? 'reit' : 'general';
  const end = rev?.end || ni?.end || all?.end || newestEnd(revList) || newestEnd(niList);
  if (!end) return null;
  const t = { cls, end, rev: rev?.v ?? null, ni: ni?.v ?? null, oi: oi && rev && oi.end === rev.end ? oi.v : null, how: rev?.how || null };
  const noYear = 'the filings read do not cover a full 12 months';
  t.pm = rev && ni && rev.v > 0 && rev.end === ni.end ? r6(ni.v / rev.v) : null; if (t.pm == null) why.pm = noYear;
  t.om = cls === 'bank' ? null : t.oi != null && rev.v > 0 ? r6(t.oi / rev.v) : null;
  if (t.om == null) why.om = cls === 'bank' ? 'na:a bank has no meaningful operating margin' : !d.OperatingIncomeLoss ? 'the filing does not report operating income as one line' : noYear;
  // Shareholders' profit over shareholders' equity. When only total equity is reported, both sides include minority holders.
  let top = ni, bottom = eq;
  if (!eq && eqAll && all) { top = all; bottom = eqAll; notes.push('return on equity includes minority holders on both sides'); }
  else if (!eq && eqAll && !d.ProfitLoss) bottom = eqAll; // no minority profit is reported, so total equity is the shareholders' own
  t.eq = bottom?.v ?? null; t.roe = null;
  if (!bottom) why.roe = 'the filings read do not show equity'; else if (bottom.v <= 0) why.roe = 'na:equity is zero or negative, so the ratio has no meaning';
  else if (!top) why.roe = noYear; else if (top.end !== bottom.e) why.roe = 'the equity date and the 12 months do not match'; else { t.roe = r6(top.v / bottom.v); if (top === all) t.niAll = all.v; }
  const ago = new Date((day(end) - 365) * 864e5).toISOString().slice(0, 10);
  t.q = { rev: quarter(revList, end), revAgo: quarter(revList, ago), ni: quarter(niList, end), niAgo: quarter(niList, ago) };
  t.rg = t.q.rev != null && t.q.revAgo > 0 ? r6(t.q.rev / t.q.revAgo - 1) : null; if (t.rg == null) why.rg = 'the quarter or its year-ago quarter is not in the filings read';
  t.eg = t.q.ni != null && t.q.niAgo > 0 ? r6(t.q.ni / t.q.niAgo - 1) : null; if (t.eg == null) why.eg = t.q.niAgo != null && t.q.niAgo <= 0 ? 'na:the year-ago quarter was a loss' : 'the quarter or its year-ago quarter is not in the filings read';
  if (Object.keys(why).length) t.why = why; if (notes.length) t.notes = notes;
  t.id = Object.values(d).flat().find((r) => r.e === end)?.id || null; // the filing that reports the newest period
  return t;
}
// Two of the three quality inputs. The page rates on the same count.
export const ratable = (t) => !!t && t.cls !== 'reit' && ['pm', 'om', 'roe'].filter((k) => t[k] != null).length >= 2;

const unwrap = (j) => { if (Array.isArray(j) && j[0] && typeof j[0].text === 'string') j = JSON.parse(j[0].text); if (j && j.content && Array.isArray(j.content) && j.content[0]?.text) j = JSON.parse(j.content[0].text); return j && j.data ? j.data : j; };
function walk(dir) { return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : []; }); }

export function build(dir, asOf, prior, universe, cautions = {}) {
  const facts = {}, filing = {}, seen = new Set(), asked = new Set();
  for (const p of walk(dir)) {
    let j; try { j = unwrap(JSON.parse(readFileSync(p, 'utf8'))); } catch { continue; }
    if (!j || typeof j !== 'object') continue;
    if (Array.isArray(j.facts)) for (const f of j.facts) { const k = [f.filing_id, f.concept, f.period, (f.axises || []).join('|')].join('~'); if (!seen.has(k)) { seen.add(k); (facts[f.filing_id] ||= []).push(f); } }
    else if (Array.isArray(j.filings) && j.symbol) { asked.add(String(j.symbol).toUpperCase()); for (const x of j.filings) { if (!/^10-[KQ]/.test(x.form_type || '')) continue; const m = (filing[x.filing_id] ||= { syms: new Set(), form: x.form_type, filed: x.date_filed, acc: x.accession_number, cik: x.cik }); m.syms.add(String(j.symbol).toUpperCase()); } }
  }
  const by = {}; for (const [id, rows] of Object.entries(facts)) for (const s of filing[id]?.syms || []) (by[s] ||= []).push(...rows);
  const out = { schema: 1, source: SOURCE, builtAt: asOf, tickers: { ...(prior?.tickers || {}) } };
  const listed = new Set([...Object.values(filing)].flatMap((m) => [...m.syms]));
  const names = new Set([...Object.keys(by), ...listed, ...asked]);
  for (const s of names) {
    if (universe && !universe.has(s)) continue;
    const t = by[s] ? company(by[s]) : null, old = out.tickers[s];
    if (!t) { out.tickers[s] = old && old.end ? { ...old, checked: asOf } : !listed.has(s) ? { none: NO_REPORT, checked: asOf } : { none: 'our filing source lists the report but returns no numbers for it', checked: asOf }; continue; }
    const m = filing[t.id]; delete t.id;
    if (m) t.filing = { form: m.form, filed: m.filed, acc: m.acc, cik: m.cik };
    if (cautions[s]?.[t.end]) t.caution = cautions[s][t.end];
    // Never replace a later period with an earlier one, or a fuller row with a thinner one for the same period
    // (the filing feed sometimes returns less than it did before).
    if (old && old.end && (old.end > t.end || (old.end === t.end && filled(old) > filled(t)))) { out.tickers[s] = { ...old, checked: asOf }; continue; }
    out.tickers[s] = { ...t, checked: asOf };
  }
  out.tickers = Object.fromEntries(Object.entries(out.tickers).sort(([a], [b]) => (a < b ? -1 : 1)));
  return out;
}
// Redo every division from the saved dollars. Returns the problems found.
export function check(file) {
  const bad = [], near = (a, b) => Math.abs(a - b) <= 1.5e-6;
  if (file.schema !== 1 || file.source !== SOURCE || !/^\d{4}-\d{2}-\d{2}$/.test(file.builtAt || '')) bad.push('header');
  for (const [s, t] of Object.entries(file.tickers || {})) {
    if (t.checked != null && !(/^\d{4}-\d{2}-\d{2}$/.test(t.checked) && t.checked <= file.builtAt)) bad.push(s + ' checked date');
    if (t.none) { if (Object.keys(t).some((k) => k !== 'none' && k !== 'checked')) bad.push(s + ' mixes a reason with numbers'); continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.end || '') || t.end > file.builtAt) bad.push(s + ' period end');
    if (!/^\d{10}-\d{2}-\d{6}$/.test(t.filing?.acc || '')) bad.push(s + ' has no filing number');
    const want = { pm: [t.ni, t.rev], om: [t.oi, t.rev], roe: [t.niAll ?? t.ni, t.eq] };
    for (const [k, [a, b]] of Object.entries(want)) if (t[k] != null && !(a != null && b > 0 && near(t[k], a / b))) bad.push(`${s} ${k}`);
    for (const [k, a, b] of [['rg', t.q?.rev, t.q?.revAgo], ['eg', t.q?.ni, t.q?.niAgo]]) if (t[k] != null && !(a != null && b > 0 && near(t[k], a / b - 1))) bad.push(`${s} ${k}`);
    for (const k of ['pm', 'om', 'roe', 'rg', 'eg']) if ((t[k] == null) !== !!t.why?.[k]) bad.push(`${s} ${k}: a gap needs a reason, a number must not have one`);
  }
  return bad;
}
// The names worth asking the filing source about tonight: new ones first, then the longest unchecked. A name is due when it
// has no numbers, its quarter is old, or it has a gap a filing could fill. One looked at in the last week waits.
export function plan(file, asOf, universe, max = Infinity) {
  const names = [...new Set([...Object.keys(file.tickers), ...(universe || [])])];
  const due = names.filter((s) => { const t = file.tickers[s]; if (!t) return true;
    if (t.checked && day(asOf) - day(t.checked) < (t.none === NO_REPORT ? NO_REPORT_DAYS : RECHECK_DAYS)) return false;
    return !!t.none || day(asOf) - day(t.end) > DUE_DAYS || ['pm', 'om', 'roe', 'rg'].some((k) => t[k] == null && !/^na:|does not report/.test(t.why?.[k] || '')); });
  const at = (s) => file.tickers[s]?.checked || (file.tickers[s] ? '0001' : '0000');
  return due.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a < b ? -1 : 1)).slice(0, max);
}
// What changed between two files, in counts a person can read.
export function summary(before, after) {
  const B = before?.tickers || {}, A = after.tickers, rows = Object.entries(A);
  return { companies: rows.length, ratable: rows.filter(([, t]) => ratable(t)).length, none: rows.filter(([, t]) => t.none).length,
    newPeriod: rows.filter(([s, t]) => t.end && B[s]?.end && t.end > B[s].end).map(([s]) => s), firstNumbers: rows.filter(([s, t]) => t.end && !B[s]?.end).map(([s]) => s),
    changed: rows.filter(([s, t]) => { const { checked: _a, ...x } = t, { checked: _b, ...y } = B[s] || {}; return JSON.stringify(x) !== JSON.stringify(y); }).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2), arg = (n) => { const i = rest.indexOf('--' + n); return i < 0 ? null : rest[i + 1]; };
  const prior = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;
  const universe = arg('universe') ? new Set(arg('universe').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)) : null, asOf = arg('asof');
  if (cmd !== 'check' && !/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) { console.error('--asof YYYY-MM-DD is required'); process.exit(2); }
  if (cmd === 'build') {
    // A warning already recorded for that quarter in the fundamentals cache stays with the numbers.
    const cache = JSON.parse(readFileSync(resolve(dirname(FILE), '../producer/fundamentals-cache.json'), 'utf8')), cautions = {};
    for (const [s, c] of Object.entries(cache)) for (const q of c.quarters || []) if (q.filingCaution) (cautions[s] ||= {})[q.periodEnd] = q.filingCaution;
    const out = build(arg('raw'), asOf, prior, universe, cautions), bad = check(out);
    if (bad.length) { console.error('not written: ' + bad.join('; ')); process.exit(1); }
    writeFileSync(FILE, JSON.stringify(out, null, 0).replace(/("tickers":\{)/, '$1\n').replace(/\},("[A-Z][A-Z0-9.-]*":\{)/g, '},\n$1') + '\n');
    console.log(JSON.stringify(summary(prior, out)));
  } else if (cmd === 'plan') console.log(plan(prior || { tickers: {} }, asOf, universe, arg('max') ? +arg('max') : Infinity).join(','));
  else if (cmd === 'check') { const bad = check(prior); console.log(bad.length ? bad.join('\n') : 'ok'); process.exit(bad.length ? 1 : 0); }
  else { console.error('build | plan | check'); process.exit(2); }
}
