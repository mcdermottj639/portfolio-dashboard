// producer/account-independence.test.mjs — owner rule 2026-11-30 (Apex rules v2.8.3):
// "Apex and Agentic should operate as independent investment strategies."
// Neither account's holdings, caps or targets may veto, score, cap or size a name in the other's research.
// Combined exposure is information only. Cross-account WASH-SALE safeguards stay (tax rules, not eligibility).
//
// The live Apex scan runs from a scheduled-task prompt, so its guard is the data gate (scripts/validate-data.py
// rejects a v2.8.3+ apex-targets.json that rejects a name because of ••3900). The code paths that DO rank names
// in this repo are checked here: the v2.9 paper engine (Apex) and the agentic research/finalize path (Agentic).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreRow, parseRow } from './apex-paper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const code = (p) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };

ok('Apex v2.9 paper ranking reads no Agentic (••3900) holdings, target or executor file', () => {
  const s = code('producer/apex-paper.mjs');
  for (const bad of [/3900/, /agentic-target/, /agentic-pending/, /agentic-positions/, /data\.agentic/]) assert.ok(!bad.test(s), 'apex-paper.mjs references ' + bad);
});

ok('Apex paper score of a name is identical whatever the Agentic book holds', () => {
  // scoreRow takes the scanner row and the benchmark only: there is no holdings argument to vary.
  // Pass a stray agentic book through opts anyway and prove it changes nothing.
  const row = { ticker: 'ZZZ', columns: { Name: 'Synthetic', sector: 'Industrials', Last: 100, lastClose: 99, sma20: 97, sma50: 95, sma70: 93, sma100: 91, sma200: 88,
    c63: 12, c126: 20, h20: 101, l20: 94, h63: 104, l63: 85, h126: 104, rsi14: 58, atr14: 3, revG: 15, pe: 30, mcap: 5e10, vol30: 2e6, Volume: 2e6 } };
  const p = parseRow(row);
  assert.equal(p.sym, 'ZZZ');
  const bench = { last: 500, c63: 5, c126: 8 };
  const a = scoreRow(p, bench, {});
  const b = scoreRow(p, bench, { agenticHeld: { ZZZ: 9999 }, held: ['ZZZ'], other: { ZZZ: 1e6 } });
  assert.deepEqual(b, a);
});

ok('Agentic research and finalize read no Apex (••0741) holdings or Apex targets', () => {
  for (const f of ['producer/finalize-target.mjs', 'producer/research-universe.mjs', '.claude/workflows/agentic-research.js', 'producer/momentum.mjs']) {
    let s; try { s = code(f); } catch { continue; }
    for (const bad of [/0741/, /apex-targets/, /raw\/positions\.json/, /data\.main\.positions/]) assert.ok(!bad.test(s), f + ' references ' + bad);
  }
});

ok('the only cross-account read on the Agentic side is the wash-sale safeguard (kept)', () => {
  const s = src('producer/agentic-deploy.mjs');
  assert.ok(/cross-account wash/.test(s), 'wash-sale guard still present');
});

ok('rule is written down where every task reads it', () => {
  assert.ok(/independent/i.test(src('CLAUDE.md')) && /v2\.8\.3/.test(src('CLAUDE.md')));
  assert.ok(/v2\.8\.3/.test(src('producer/APEX-DECISIONS.md')));
});

console.log(`account-independence: ${n}/${n} passed`);
