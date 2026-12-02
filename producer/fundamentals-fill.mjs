#!/usr/bin/env node
// producer/fundamentals-fill.mjs — CLI for producer/fundamentals-cache.json (public company financials only).
//   --plan --universe A,B,C --asof YYYY-MM-DD [--held csv] [--prior csv] [--info file] [--budget n]
//   --ingest <raw dir> [--asof YYYY-MM-DD]   raw files: <TICKER>.<FUNCTION>.json (AV JSON) or <TICKER>.sec.json
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFill, mergeQuarter, parseAlphaVantage, validateQuarter, isIso } from './fundamentals-cache.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CACHE_PATH = join(HERE, 'fundamentals-cache.json');
const csv = (s) => (s ? String(s).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : []);
const readCache = () => (existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf8')) : {});

// Parse one raw file into partial quarters. SEC row: {ticker?, periodEnd, revenue, netIncome, source, operatingCashFlow?...} or an array.
export function parseRaw(name, json) {
  const [ticker, kind] = name.replace(/\.json$/, '').split('.');
  if (kind === 'sec') return (Array.isArray(json) ? json : [json]).map((r) => ({ ticker: String(r.ticker || ticker).toUpperCase(), q: { ...r, ticker: undefined, fetchedAt: r.fetchedAt || new Date().toISOString().slice(0, 10) } }));
  if (json && (json.Note || json.Information || /rate limit|25 requests/i.test(JSON.stringify(json).slice(0, 400)))) return [];
  return parseAlphaVantage(ticker, json, kind && kind.toUpperCase()).map((q) => ({ ticker: ticker.toUpperCase(), q }));
}

export function ingest(dir, cache, asOf) {
  const rejected = []; let merged = 0; let out = cache;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort((x, y) => (/BALANCE|CASH/i.test(x) - /BALANCE|CASH/i.test(y)) || x.localeCompare(y))) {  // statements first, balance/cash attach after
    let json; try { json = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { rejected.push(`${f}: unreadable`); continue; }
    for (const { ticker, q } of parseRaw(f, json)) {
      // AV partial rows (balance/cash) carry no revenue; they only attach to an existing quarter.
      const partial = !Number.isFinite(q.revenue) && out[ticker] && out[ticker].quarters.some((x) => x.periodEnd === q.periodEnd);
      const probe = partial ? { ...q, revenue: 0, netIncome: 0 } : q;
      const err = validateQuarter(probe, asOf);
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
    const res = planFill(csv(get('--universe')), readCache(), info, { asOf, held: csv(get('--held')), prior: csv(get('--prior')), budget: get('--budget') ? Number(get('--budget')) : undefined });
    console.log(JSON.stringify(res, null, 2));
  } else if (get('--ingest')) {
    const r = ingest(get('--ingest'), readCache(), asOf);
    const sorted = Object.fromEntries(Object.keys(r.cache).sort().map((k) => [k, r.cache[k]]));
    writeFileSync(CACHE_PATH, JSON.stringify(sorted, null, 1) + '\n');
    console.log(JSON.stringify({ merged: r.merged, rejected: r.rejected, tickers: Object.keys(sorted).length }));
    if (r.rejected.length) process.exitCode = 0;
  } else { console.error('usage: --plan ... | --ingest <dir>'); process.exit(2); }
}
