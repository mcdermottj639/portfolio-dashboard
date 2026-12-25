// Run just before the build: names any saved broker reply the Apex account check cannot use, while
// it can still be fetched again. Read only. It never blocks a build, writes a file, approves a
// name or contacts anyone, and it prints file names and fixed reasons only.
//
//   node producer/apex-precheck.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, gapLines } from './apex-evidence.mjs';
import { liveQuoteSymbols } from './apex-quotes.cjs';
import { isMarketOpen } from './market.mjs';

// The build maps the regular trade fields the same way. Prices are only checked for presence.
function quotesIn(raw, at) {
  const quotes = {};
  let x;
  try { x = JSON.parse(readFileSync(join(raw, 'quotes.json'), 'utf8')); } catch { return quotes; }
  for (let i = 0; i < 8 && x && typeof x === 'object'; i++) {
    const rows = Array.isArray(x.results) ? x.results : Array.isArray(x) && x[0]?.type !== 'text' ? x : null;
    if (rows) {
      for (const row of rows) {
        const q = row?.quote ?? row, symbol = q?.symbol ?? q?.ticker;
        if (symbol) quotes[symbol] = { ...q, last_trade_at: q.venue_last_trade_time ?? q.last_trade_at, _fetchedAt: at };
      }
      return quotes;
    }
    const text = (Array.isArray(x) ? x : x.content)?.[0]?.text;
    try { x = x.structuredContent ?? x.data ?? x.result ?? x.payload ?? (typeof text === 'string' ? JSON.parse(text) : null); } catch { return quotes; }
  }
  return quotes;
}

export function precheck(raw, names, now = Date.now()) {
  const generatedAt = new Date(now).toISOString();
  return gapLines(collect(raw, names, now, { codeOnly: true, data: { generatedAt, quotes: quotesIn(raw, generatedAt) } }).gaps);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const now = new Date(), names = liveQuoteSymbols(now.getTime());
  if (!isMarketOpen(now)) console.log('[apex-precheck] The market is closed. Nothing to check. Build now.');
  else if (!names?.length) console.log('[apex-precheck] No current picks to check. Build now.');
  else {
    const gaps = precheck(join(dirname(fileURLToPath(import.meta.url)), 'raw'), names, now.getTime());
    console.log(gaps.length ? '[apex-precheck] Fetch each of these again once, then build at once whatever the result: ' + gaps.join(' · ')
      : '[apex-precheck] Every file the check needs is here. Build now.');
  }
}
