// Daily Picks step 1 (2026-11-30): prints the ONE read-only Robinhood preview_scan call that screens the
// bounded 68-name universe (market cap > $10B, daily regular-hours RSI(14) < 45). The whole reply goes
// to producer/raw/scan.json (PRODUCER.md step 1). Then run picks-select.mjs.
//   node producer/picks-scan.mjs
import { picksScanArgs } from './picks.mjs';
console.log('Call Robinhood · preview_scan with exactly these arguments (read-only; nothing is saved at the broker):');
console.log(JSON.stringify({ ...picksScanArgs(), _save_result_to_file: true }));
console.log('Save the whole reply as producer/raw/scan.json (PRODUCER.md step 1), then: node producer/picks-select.mjs');
console.log('If preview_scan errors, fall back to: node producer/picks-local.mjs --plan (compact batch files).');
