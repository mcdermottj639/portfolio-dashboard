// Tests for the one-time 2026-12-08 ••••3900 equity gap fill.   node producer/equity-gapfill.test.mjs
import assert from 'node:assert/strict';
import { fillGap, applyGapFills, GAPFILLS } from './equity-gapfill.mjs';

const g = GAPFILLS[0];
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const base = () => [
  { t: '2026-11-30', equity: 9300, cumFlow: 100 },
  { t: '2026-12-07', equity: 9370.1, cumFlow: 120 },
  { t: '2026-12-09', equity: 9351.7, cumFlow: 120 },
];

// fills between the neighbours, carries cumFlow, stamps it, keeps order
let r = fillGap(base(), g);
ok(r.applied, 'applies');
ok(r.history.map((p) => p.t).join() === '2026-11-30,2026-12-07,2026-12-08,2026-12-09', 'sorted in place');
const p = r.history[2];
ok(p.equity === 9459.37 && p.cumFlow === 120 && p.reconstructed === true, 'point shape');

// self-disabling
ok(!fillGap(r.history, g).applied, 'no-op once present');
// guard: recorded Dec 7 far from rebuilt value → skip
const far = base(); far[1].equity = 9600;
ok(!fillGap(far, g).applied, 'skips when Dec 7 check fails');
// guard: missing neighbour
ok(!fillGap(base().filter((x) => x.t !== '2026-12-09'), g).applied, 'needs Dec 9');
ok(!fillGap(base().filter((x) => x.t !== '2026-12-07'), g).applied, 'needs Dec 7');
// guard: basis shift
const bs = base(); bs[2].basisShift = true;
ok(!fillGap(bs, g).applied, 'skips near a basis shift');
// applyGapFills mutates only the agentic block
const prior = { agentic: { equityHistory: base() }, main: { equityHistory: base() } };
const log = applyGapFills(prior);
ok(log[0].applied && prior.agentic.equityHistory.length === 4 && prior.main.equityHistory.length === 3, 'agentic only');

// end-to-end with the consumer's return math: Nov 30 → Dec 8 now has both end points
const rows = prior.agentic.equityHistory.filter((x) => x.t >= '2026-11-30' && x.t <= '2026-12-08');
ok(rows[0].t === '2026-11-30' && rows.at(-1).t === '2026-12-08', 'window covers both dates');

console.log(`\n✅ equity-gapfill: ${n} assertions passed`);
