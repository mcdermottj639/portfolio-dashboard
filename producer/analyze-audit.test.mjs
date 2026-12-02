/* Regression checks for the 2026-12-01 Analyze audit fixes (v281). Run: node producer/analyze-audit.test.mjs
   Same extraction pattern as analyze-core.test.mjs: functions are pulled from index.html by name, never copied.
   1. Beta/correlation pair returns by TRADING DATE, not array position.
   2. The stop is the WIDER of 2×ATR / swing low (as the code comment documents), still clamped 3–10%.
   3. A target with no resistance above is labelled 'assumed'.
   4. Stale bars and screen candidates never become a Buy (source-level guards). */
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (label, cond) => { if (cond) pass++; else { fail++; console.error(`✗ ${label}`); } };
const SRC = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function grabFn(name) {
  const i = SRC.indexOf(`function ${name}(`);
  if (i < 0) throw new Error(`index.html no longer defines ${name}()`);
  let depth = 0, j = SRC.indexOf('{', i);
  for (; j < SRC.length; j++) { if (SRC[j] === '{') depth++; else if (SRC[j] === '}') { depth--; if (depth === 0) { j++; break; } } }
  return SRC.slice(i, j);
}
const NAMES = ['calcRSI', '_smaN', '_stdevN', '_azAlign', '_betaSeries', '_azNum', '_azStateScore', 'azCore'];
const clamp = SRC.match(/const _cl=\(v,lo,hi\)=>[^\n]*;/)[0];
const API = new Function([clamp, ...NAMES.map(grabFn)].join('\n') + '\nreturn {' + NAMES.join(',') + '};')();
const { _azAlign, _betaSeries, azCore } = API;

// --- 1. date alignment ------------------------------------------------------------------------------
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const r = rng(7), days = [], spy = [], stk = [];
let ps = 100, pk = 50;
for (let i = 0; i < 90; i++) {
  const m = (r() - 0.5) * 0.02;                       // market move
  ps *= 1 + m; pk *= 1 + 1.5 * m + (r() - 0.5) * 0.002; // stock = beta 1.5 + small noise
  days.push(`2026-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, '0')}`);
  spy.push({ t: days[i], c: ps }); stk.push({ t: days[i], c: pk });
}
// The stock series is missing five sessions in the middle (e.g. dropped gap-fill bars).
const gappy = stk.filter((_, i) => !(i >= 55 && i < 60));
const naive = _betaSeries(gappy.map((b) => b.c), spy.map((b) => b.c), 60);
const al = _azAlign(gappy, spy);
const fixed = _betaSeries(al.x, al.y, 60);
ok(`aligned beta recovers ~1.5 (got ${fixed?.toFixed(2)})`, fixed != null && Math.abs(fixed - 1.5) < 0.15);
ok(`index-paired beta is the bug being fixed (got ${naive?.toFixed(2)})`, naive == null || Math.abs(naive - 1.5) > Math.abs(fixed - 1.5));
ok('alignment keeps only shared dates', al.x.length === gappy.length && al.y.length === gappy.length);

// --- 2/3. stop is the wider one; assumed target is labelled ------------------------------------------
const closes = [], highs = [], lows = [];
for (let i = 0; i < 60; i++) { const c = 100 + i * 0.3; closes.push(c); highs.push(c * 1.004); lows.push(c * 0.996); }
const price = closes.at(-1);
const a = azCore(closes, highs, lows, price, null, {});
const atrStop = price - 2 * a.atr, swingStop = a.recLo * 0.99;
const want = Math.min(Math.max(Math.min(atrStop, swingStop), price * 0.90), price * 0.97);
ok(`stop is the wider of ATR/swing, clamped (stop ${a.stop}, want ≈${want.toFixed(2)})`, Math.abs(a.stop - want) <= 0.02);
ok(`steady new high has no resistance above → tp1Basis 'assumed' (got ${a.tp1Basis})`, a.tp1Basis === 'assumed');

// --- 4. source guards -------------------------------------------------------------------------------
ok('no default "Recommended Buy" label remains', !SRC.includes("'Recommended Buy'"));
ok('a pick only relabels when data is not stale and it is a final pick', SRC.includes('if(!hasTA&&!stale&&pk.isFinal&&pk.signal)'));
ok('the card checks stale data before the pick branch', SRC.indexOf("action='AWAIT FRESH DATA'") > 0 && SRC.indexOf("action='AWAIT FRESH DATA'") < SRC.indexOf("const s=(pk.signal||'BUY').toUpperCase();"));
ok('the card shows the adjusted Analyze conviction, not the raw pick confidence', SRC.includes("const conf=a.conf; if(conf!=null&&!a.stale)"));

console.log(`analyze-audit.test: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
