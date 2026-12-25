// producer/public-data-guard.test.mjs — keeps restricted provider data out of PUBLIC files (2026-12-03).
//
// This repo and its GitHub Pages site are public. Owner decision Dec 2 2026: FMP and Alpha Vantage are
// removed as data sources (licensing terms), and their figures must not be published. This test fails when
// a plaintext JSON file in the repo carries a row whose source names one of them.
//
// Three files held such rows before the decision (counts as of Dec 3 2026 below). Until the SEC
// replacement is verified and those rows are rebuilt, a legacy file going ABOVE its count prints a loud
// warning but does not fail (a research run reading the old cache must not block unrelated work).
// Every other file is a hard failure at one row. At the switch: set LEGACY_HARD = true, then lower each
// count as rows are replaced and delete the entry at zero. docs/data-sources.md has the full registry.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { RESTRICTED_SOURCE } from './edgar.mjs';
import { encryptEnvelope, snapshotForm } from './emit.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LEGACY_CAPS = {
  'producer/fundamentals-cache.json': 44,   // FMP statement rows written Dec 2 2026
  'producer/agentic-target.json': 18,       // evidence rows citing FMP / Alpha Vantage in the Dec 1 target
  'data/business.json': 12,                 // reference closes cited from Alpha Vantage
};
export const LEGACY_HARD = false;
const SOURCE_KEY = /^(source|sources|src|provider)$/i;
const SKIP_DIR = new Set(['.git', 'node_modules', 'mockups', 'icons']);

export function restrictedRows(v) {
  let n = 0;
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    for (const [k, val] of Object.entries(x)) {
      if (SOURCE_KEY.test(k)) {
        const list = Array.isArray(val) ? val : [val];
        for (const s of list) if (typeof s === 'string' && RESTRICTED_SOURCE.test(s)) n++;
      }
      walk(val);
    }
  };
  walk(v);
  return n;
}

// The account snapshot is public only as the encrypted file, in either of its two forms.
export const readableSnapshot = (rel, j) => rel === 'data.json' && !snapshotForm(j);

function jsonFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) jsonFiles(p, out);
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

// unit checks on the counter itself
assert.equal(restrictedRows({ a: [{ source: 'mcp:FMP-statements/income-statement/X' }, { source: 'sec:companyfacts/CIK1/A' }] }), 1);
assert.equal(restrictedRows({ refClose: { source: 'Alpha Vantage TIME_SERIES_DAILY' }, sources: ['Robinhood scanner', 'alphavantage.co'] }), 2);
assert.equal(restrictedRows({ fmpDenied: '2026-12-02', note: 'FMP was removed' }), 0, 'a flag or prose mention is not a data row');

for (const zip of [false, true]) assert.equal(readableSnapshot('data.json', await encryptEnvelope('{"made":"up"}', 'synthetic', { zip })), false);
for (const j of [{ generatedAt: 'made up', main: {} }, {}, [], { enc: 1, v: 3, iter: 150000, ct: 'AAAA' }]) assert.equal(readableSnapshot('data.json', j), true);

const problems = [];
const seen = {};
for (const p of jsonFiles(ROOT)) {
  const rel = relative(ROOT, p).split('\\').join('/');
  let j;
  try { j = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
  if (readableSnapshot(rel, j)) problems.push('data.json: a readable snapshot must never be published');
  if (snapshotForm(j)) continue;   // encrypted payload (data.json): not readable publicly
  const n = restrictedRows(j);
  seen[rel] = n;
  const legacy = rel in LEGACY_CAPS;
  const cap = legacy ? LEGACY_CAPS[rel] : 0;
  if (n <= cap) continue;
  const msg = `${rel}: ${n} row(s) sourced from FMP/Alpha Vantage (allowed: ${cap})`;
  if (legacy && !LEGACY_HARD) console.warn('WARNING (legacy file above its Dec 3 2026 count): ' + msg);
  else problems.push(msg);
}
for (const f of ['producer/edgar-cache.json', 'producer/edgar-coverage.json']) {
  if (seen[f]) problems.push(`${f}: must contain SEC data only`);
}
assert.deepEqual(problems, [], 'restricted provider data in public files:\n' + problems.join('\n'));
console.log('public-data-guard.test.mjs ok', JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([, n]) => n))));
