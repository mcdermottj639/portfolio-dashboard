#!/usr/bin/env node
// producer/fundamentals-fill.mjs — CLI for producer/fundamentals-cache.json (public company financials only).
// SEC-ONLY (owner 2026-12-02: Alpha Vantage and FMP removed as data sources for licensing reasons).
//   --plan --universe A,B,C --asof YYYY-MM-DD [--held csv] [--prior csv] [--info file]   -> {sec:[{ticker,reason,newest}]} (funds excluded)
//   --report-dates --universe A,B,C --asof YYYY-MM-DD   -> {asOf,needed:[...]}: stocks with no cached quarter inside 120 days, the
//     only ones whose Robinhood report dates the research has to look up (report-date rule, fundamentals-cache.mjs)
//   --ingest <raw dir> [--asof YYYY-MM-DD]   raw files: <TICKER>.sec.json only (row or array: periodEnd, revenue, netIncome, source, ...).
//     Any other raw file (<TICKER>.fmp-*.json, <TICKER>.<AV FUNCTION>.json, ...) is REJECTED and never merged.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFill, mergeQuarter, validateQuarter, isIso, reportDatesNeeded } from './fundamentals-cache.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CACHE_PATH = join(HERE, 'fundamentals-cache.json');
const csv = (s) => (s ? String(s).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : []);
const readCache = () => (existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf8')) : {});

// Parse one raw SEC file into partial quarters. SEC row: {ticker?, periodEnd, revenue, netIncome, source, operatingCashFlow?...} or an array.
// Returns null for anything that is not a <TICKER>.sec.json (rejected by ingest).
export function parseRaw(name, json) {
  const [ticker, kind] = name.replace(/\.json$/, '').split('.');
  if (kind !== 'sec') return null;
  return (Array.isArray(json) ? json : [json]).map((r) => ({ ticker: String(r.ticker || ticker).toUpperCase(), q: { ...r, ticker: undefined, fetchedAt: r.fetchedAt || new Date().toISOString().slice(0, 10) } }));
}
// A SEC row must not itself cite a removed source.
const REMOVED_SOURCE = /alpha[-\s_]?vantage|\bFMP\b|financialmodelingprep/i;

export function ingest(dir, cache, asOf) {
  const rejected = []; let merged = 0; let out = cache;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    if (!/^[^.]+\.sec\.json$/.test(f)) { rejected.push(`${f}: not a SEC raw file (Alpha Vantage / FMP removed 2026-12-02)`); continue; }
    let json;
    try { json = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { rejected.push(`${f}: unreadable`); continue; }
    for (const { ticker, q } of parseRaw(f, json)) {
      if (REMOVED_SOURCE.test(String(q.source || ''))) { rejected.push(`${f} ${ticker} ${q.periodEnd}: source is a removed provider`); continue; }
      const err = validateQuarter(q, asOf);
      if (err) { rejected.push(`${f} ${ticker} ${q.periodEnd}: ${err}`); continue; }
      out = mergeQuarter(out, ticker, q); merged++;
    }
  }
  return { cache: out, merged, rejected };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2); const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const asOf = get('--asof') || new Date().toISOString().slice(0, 10);
  if (!isIso(asOf)) { console.error('--asof must be YYYY-MM-DD'); process.exit(2); }
  if (a.includes('--plan')) {
    const info = get('--info') ? JSON.parse(readFileSync(get('--info'), 'utf8')) : {};
    const res = planFill(csv(get('--universe')), readCache(), info, { asOf, held: csv(get('--held')), prior: csv(get('--prior')) });
    console.log(JSON.stringify(res, null, 2));
  } else if (a.includes('--report-dates')) {
    if (!csv(get('--universe')).length) { console.error('--report-dates needs --universe A,B,C'); process.exit(2); }
    console.log(JSON.stringify({ asOf, needed: reportDatesNeeded(csv(get('--universe')), readCache(), asOf) }));
  } else if (get('--ingest')) {
    const r = ingest(get('--ingest'), readCache(), asOf);
    const sorted = Object.fromEntries(Object.keys(r.cache).sort().map((k) => [k, r.cache[k]]));
    writeFileSync(CACHE_PATH, JSON.stringify(sorted, null, 1) + '\n');
    console.log(JSON.stringify({ merged: r.merged, rejected: r.rejected, tickers: Object.keys(sorted).length }));
    if (r.rejected.length) process.exitCode = 0;
  } else { console.error('usage: --plan ... | --report-dates ... | --ingest <dir>'); process.exit(2); }
}
