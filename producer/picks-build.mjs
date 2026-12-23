// Assembles producer/raw/picks.json from the saved Daily Picks raw inputs, using
// the scoring engine in picks.mjs. build-data.mjs then embeds it as data.picks.
//
// Reads:
//   producer/raw/scan.json                 run_scan(SCAN_ID) result (finalist prices/RSI/mcap)
//   producer/raw/picks-fund.json           get_equity_fundamentals for the finalists
//
// Usage: node producer/picks-build.mjs
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scanRows, scanReportedCount, scanIsValid, scanProvenance, unwrapMcp, selectFinalists, buildPicks, recentStopCooldown, N_FINALISTS } from './picks.mjs';
import { decryptEnvelope } from './emit.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAW = join(__dirname, 'raw');
const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
function unwrap(r) {
  if (Array.isArray(r) || typeof r === 'string') return unwrapMcp(r);
  if (r == null) return r;
  if (r.structuredContent) return r.structuredContent;
  if (r.content && r.content[0] && typeof r.content[0].text === 'string') {
    try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; }
  }
  return r;
}

const scanFile = join(RAW, 'scan.json');
if (!existsSync(scanFile)) { console.error('Missing producer/raw/scan.json'); process.exit(1); }
const scanRaw = readJSON(scanFile);
if (!scanIsValid(scanRaw)) {
  console.error('PICKS_SCAN_UNREADABLE: scan.json is an error or has no results list — picks not rebuilt.');
  process.exit(2);
}

// finalist rows (with price/rsi/name/mcap) in the same order picks-select printed
const rowsByTicker = Object.fromEntries(scanRows(scanRaw).map((r) => [r.ticker, r]));
const finalists = selectFinalists(scanRaw, N_FINALISTS).map((t) => rowsByTicker[t]).filter(Boolean);
// An unreadable scan must FAIL, not publish an empty picks set: an empty set replaces the day's picks
// and gives the Track Record nothing to archive tomorrow. run.mjs treats this as non-fatal, so the
// snapshot still ships with the prior picks carried forward and the failure is in the build log.
if (!finalists.length && scanReportedCount(scanRaw) > 0) {
  console.error(`PICKS_SCAN_UNREADABLE: scanner returned ${scanReportedCount(scanRaw)} rows, 0 parsed — picks not rebuilt.`);
  process.exit(2);
}

// RH fundamentals by symbol
const fundBySym = {};
for (const file of readdirSync(RAW).filter(f=>/^picks-fund(?:-\d+)?\.json$/.test(f)).sort()) {
  const d = unwrap(readJSON(join(RAW, file)));
  for (const r of (Array.isArray(d) ? d : (d.data?.results ?? d.results ?? []))) if (r && r.symbol) fundBySym[r.symbol] = r;
}

// Use the engine's existing missing-input treatment. No outside provider
// queries, stale third-party sidecars or adjustments to scoring weights.
const ovBySym = {}, socialMap = {};

// Recent stop-out cooldown (research picks screen): read the prior COMMITTED snapshot's graded pick history
// so the engine benches any name it just stopped out on (~10 trading days) instead of re-emitting a fresh
// loser daily — the ORCL failure mode. Best-effort and fully self-contained: no passphrase / no prior file /
// plaintext dev snapshot / decrypt failure all degrade to an empty cooldown (i.e. the old behavior).
let cooldown = {};
try {
  const dataFile = join(__dirname, '..', 'data.json');
  const pass = process.env.PF_PASSPHRASE;
  if (pass && existsSync(dataFile)) {
    const env = readJSON(dataFile);
    const prior = env && env.enc ? await decryptEnvelope(env, pass) : null;   // only real (encrypted) snapshots carry history
    const history = prior?.picks?.history || [];
    const day = (prior?.hist && (prior.hist.day || prior.hist.daily)) || {};
    const barsBySym = {};
    for (const [sym, arr] of Object.entries(day)) barsBySym[sym] = (arr || []).map((b) => ({ t: String(b.begins_at || b.t || '').slice(0, 10), c: b.close_price ?? b.c }));
    const asOf = new Date().toISOString().slice(0, 10);
    const priceBySym = Object.fromEntries(finalists.map((f) => [f.ticker, f.price]));   // today's scan price → averaging-down backstop
    cooldown = recentStopCooldown(history, barsBySym, { asOf, priceBySym });
  }
} catch { cooldown = {}; }
const cooldownList = Object.keys(cooldown);

const picks = buildPicks(finalists, fundBySym, ovBySym, socialMap, cooldown);
{ const prov = scanProvenance(scanRaw); if (prov) picks.screen = prov; }
writeFileSync(join(RAW, 'picks.json'), JSON.stringify(picks, null, 2));

console.log('Daily Picks assembled from Robinhood. External growth and sentiment inputs unavailable.');
// Fresh quotes for the NEW list (2026-12-01): the every-run quotes call ran before this rebuild, so it
// covered the previous candidates, and preview_scan saves no quotes. Without this one call a name new
// to the list showed an old carried-forward quote as its "Live price" (Dec 1: MS, GS, CRM, ADBE, PM).
const quoteSyms = [...new Set([...picks.candidates.map((c) => c.ticker), ...picks.picks.map((p) => p.ticker)])];
if (quoteSyms.length) console.log(`QUOTES (required, one call): Robinhood · get_equity_quotes ${JSON.stringify({ symbols: quoteSyms, _save_result_to_file: true })} → save the whole reply as producer/raw/quotes-picks.json, then run.mjs.`);
console.log('Robinhood fundamentals coverage:',Object.keys(fundBySym).length,'of',finalists.length);
