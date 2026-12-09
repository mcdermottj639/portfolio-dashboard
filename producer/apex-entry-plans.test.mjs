// Synthetic only. Held-name entry plans persist across weekly selection changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { carryEntryPlans } from './apex-entry-plans.mjs';
import { selection, legacyPlans } from './apex-alert-fixture.mjs';
import ApexLive from '../ui/apex-live.js';
import ApexHeld from '../ui/apex-held.js';

const at = '2026-12-08T15:00:00Z';
const run = o => carryEntryPlans({ prior: null, manifest: selection(), legacy: legacyPlans(), held: ['IREN', 'X', 'Y'],
  priorHeld: ['IREN', 'X', 'Y'], at, ...o });

test('a held name bought from the selection, with no weekly plan, gets its selection levels once', () => {
  const r = run();
  assert.deepEqual(r.added, ['Y']);
  assert.deepEqual(r.plans.Y, { limit: 100, stop: 90, tp1: 120, scan: '2026-12-07T13:00:00Z', recordedAt: at,
    source: 'v2.9 selection', atr: 5, trigger: 100, name: 'Example' });
  assert.equal(r.plans.X, undefined, 'X keeps its weekly plan only');
});

test('the original plan survives the next week, a new selection and a weekly plan for the same name', () => {
  const first = run();
  const nextWeek = selection('2026-12-14T13:00:00Z', 50);
  const legacy = { ...legacyPlans(), heldLevels: [{ sym: 'Y', stop: 70, tp1: 140 }] };
  const r = carryEntryPlans({ prior: { asOf: at, plans: first.plans }, manifest: nextWeek, legacy, held: ['Y'], priorHeld: ['Y'],
    at: '2026-12-15T15:00:00Z' });
  assert.deepEqual(r.plans.Y, first.plans.Y, 'never overwritten');
  // Expired selection: nothing new is added, nothing is lost.
  const late = carryEntryPlans({ prior: { asOf: at, plans: first.plans }, manifest: selection(), legacy: null, held: ['Y'],
    priorHeld: ['Y'], at: '2026-12-30T15:00:00Z' });
  assert.deepEqual(late.plans, first.plans);
});

test('positions not read keep every plan; a sold name drops its plan', () => {
  const first = run();
  assert.deepEqual(carryEntryPlans({ prior: { asOf: at, plans: first.plans }, manifest: null, held: null, at }).plans, first.plans);
  const sold = carryEntryPlans({ prior: { asOf: at, plans: first.plans }, manifest: null, held: ['X'], at });
  assert.deepEqual(sold.plans, {}); assert.deepEqual(sold.dropped, ['Y']);
});

test('IREN never gets a plan; unheld and malformed names are ignored', () => {
  const m = selection(); m.top5[0].sym = 'IREN'; m.targets = { IREN: 20 };
  assert.deepEqual(run({ manifest: m }).plans, {});
  assert.deepEqual(run({ held: ['X'] }).plans, {});
  const bad = selection(); bad.top5[0].tp1 = 80;
  assert.deepEqual(run({ manifest: bad }).plans, {});
  assert.deepEqual(carryEntryPlans({ prior: { plans: { IREN: { stop: 1, tp1: 2, scan: at, recordedAt: at }, Z: { stop: 5, tp1: 4 } } },
    manifest: null, held: ['IREN', 'Z'], at }).plans, {});
});

test('a name held before the selection that already has a weekly plan is not given selection levels', () => {
  const legacy = { ...legacyPlans(), heldLevels: [{ sym: 'Y', stop: 70, tp1: 140 }] };
  assert.deepEqual(run({ legacy }).plans, {});
  // Newly bought this week: recorded even though a weekly plan exists (it is the buy plan).
  assert.deepEqual(run({ legacy, priorHeld: ['IREN', 'X'] }).added, ['Y']);
});

test('app and private review merge: entry plan fills a missing held plan, a weekly plan keeps precedence', () => {
  const plans = run().plans;
  const out = ApexHeld.withEntryPlans(ApexLive.build(legacyPlans(), selection(), Date.parse(at)), { asOf: at, plans });
  const y = out.heldLevels.find(r => r.sym === 'Y');
  assert.equal(y.stop, 90); assert.equal(y.tp1, 120); assert.equal(y.limit, 100); assert.equal(y.levelsSetAt, '2026-12-07T13:00:00Z');
  assert.deepEqual(out.heldLevels.find(r => r.sym === 'X').stop, 80);
  const weekly = { ...legacyPlans(), heldLevels: [{ sym: 'Y', stop: 70, tp1: 140 }] };
  const w = ApexHeld.withEntryPlans(ApexLive.build(weekly, selection(), Date.parse(at)), { plans }).heldLevels.find(r => r.sym === 'Y');
  assert.equal(w.stop, 70); assert.deepEqual(w.entryPlan, { limit: 100, stop: 90, tp1: 120, scan: '2026-12-07T13:00:00Z' });
  // IREN, malformed plans and a missing book change nothing.
  const base = ApexLive.build(legacyPlans(), selection(), Date.parse(at));
  assert.deepEqual(ApexHeld.withEntryPlans(base, { plans: { IREN: { stop: 1, tp1: 2, scan: at }, Z: { stop: 5, tp1: 4, scan: at } } }).heldLevels, base.heldLevels);
  assert.deepEqual(ApexHeld.withEntryPlans(base, undefined).heldLevels, base.heldLevels);
  assert.equal(ApexHeld.withEntryPlans(null, { plans }), null);
});
