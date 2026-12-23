// Prints the finalist tickers for the Daily Picks deep-dive, read from the saved
// scan result (producer/raw/scan.json). Run AFTER run_scan(SCAN_ID) is saved.
//   node producer/picks-select.mjs
// Then fetch get_equity_fundamentals for these, up to ten per batch.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { selectFinalists, scanRows, scanReportedCount, N_FINALISTS } from './picks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const scanFile = join(__dirname, 'raw', 'scan.json');
if (!existsSync(scanFile)) { console.error('Missing producer/raw/scan.json — run the scan first (node producer/picks-scan.mjs prints the preview_scan call).'); process.exit(1); }

const raw = JSON.parse(readFileSync(scanFile, 'utf8'));
const finalists = selectFinalists(raw, N_FINALISTS);
const total = scanRows(raw).length;

if (!total && scanReportedCount(raw) > 0) {
  console.error(`PICKS_SCAN_UNREADABLE: the scanner returned ${scanReportedCount(raw)} rows but none could be parsed from producer/raw/scan.json — save the run_scan payload, then re-run. Picks are NOT rebuilt from an unreadable scan.`);
  process.exit(2);
}
console.log(`Scan matched ${total} oversold large-caps. Top ${finalists.length} most-oversold finalists:\n`);
console.log('  ' + finalists.join(' '));
console.log('\nNext:');
console.log('  1. get_equity_fundamentals { symbols: [the list above], _save_result_to_file: true }  → producer/raw/picks-fund-1.json, -2.json, etc. (whole replies)');
console.log('  2. node producer/picks-build.mjs   → producer/raw/picks.json');
