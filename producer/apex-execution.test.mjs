import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scoreExecution as score } from './apex-execution.mjs';

const time = (day, hour = 15) => '2026-' + day + 'T' + hour + ':00:00.000Z';
const event = (id, type, at, fields = {}) =>
  ({ id, type, at, knownAt: at, mode: 'broker', source: 'private-marker', ...fields });
const rec = event('r', 'recommend', time('11-25'), { rules: 'test', method: 'test' });
const submit = event('s', 'submit', time('11-25', 22), { recommendation: 'r', units: 4 });
const fill = event('f', 'fill', time('11-27', 18), { order: 's', units: 1 });
const cancel = event('c', 'cancelled', time('12-01'), { order: 's', reconciled: true });
const days = Array.from({length: 27}, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 25 + i)), date = d.toISOString().slice(0, 10);
  const closed = [0, 6].includes(d.getUTCDay()) || date === '2026-11-26';
  return { date, close: closed ? null : time(date.slice(5), date === '2026-11-27' ? 18 : 21) };
});
const ledger = (...events) => ({
  schema: 1, book: 'Apex', mode: 'broker', asOf: time('12-15'), calendar: { source: 'fixture', days }, events
});

test('recommendations with no verified submission stay outside order rates', () => {
  const s = score(ledger(rec));
  assert.equal(s.withoutDocumentedSubmission, 1);
  assert.equal(s.horizons[0].anyRate, null);
});
test('after-close submission, holiday, early close inclusive, partial survives cancellation', () => {
  const s = score(ledger(rec, submit, fill, cancel));
  assert.equal(s.states.cancelled, 1);
  assert.equal(s.partialToDate, 1);
  for (const h of s.horizons) assert.deepEqual([h.observed, h.anyRate, h.fullRate], [1, 1, 0]);
});
test('later fill cannot improve earlier close and each order counts once', () => {
  const s = score(ledger(rec, submit, fill, { ...fill, id: 'f2', units: 3, at: cancel.at, knownAt: cancel.at }));
  assert.deepEqual(s.horizons.map(h => [h.any, h.full]), [[1, 0], [1, 1], [1, 1]]);
});
test('open order needs explicit coverage for each horizon. Unknown is distinct from zero', () => {
  const covered = event('v', 'covered', fill.at, {order:'s'});
  const s = score(ledger(rec, submit, covered));
  assert.deepEqual(s.horizons.map(h => [h.unknown, h.anyRate]), [[0, 0], [1, null], [1, null]]);
});
test('immature orders include early winners and never bias the rate', () => {
  const s = score({...ledger(rec, submit, {...fill, units: 4}), asOf: fill.at});
  assert.deepEqual(s.horizons.map(h => [h.immature, h.fullRate]), [[0, 1], [1, null], [1, null]]);
});
test('separate simulations, multiple orders per recommendation, no echo of evidence', () => {
  const l = ledger(rec, submit, {...submit, id:'s2'}, cancel);
  l.mode = 'simulation';
  l.events = l.events.map(e => ({ ...e, mode: l.mode }));
  const s = score(l);
  assert.equal(s.mode, 'simulation');
  assert.equal(s.recommendations, 1);
  assert.equal(s.submissions, 2);
  assert.equal(s.horizons[0].observed, 1);
  assert.equal(s.horizons[0].unknown, 1);
  assert.equal(JSON.stringify(s).includes('private-marker'), false);
});
test('fail closed on duplicates, future or late evidence, gaps, mixed inputs and impossible orders', () => {
  for (const l of [
    ledger(rec, submit, fill, fill), ledger(rec, submit, {...fill, units: 5}),
    ledger(rec, submit, {...fill, mode: 'simulation'}), ledger(rec, submit, {...fill, source: ''}),
    ledger({...rec, knownAt: fill.at}, submit), {...ledger(rec, submit, fill), asOf: submit.at},
    ledger(rec, submit, {...cancel, reconciled: false}), ledger(rec, submit, cancel, {...cancel, id:'other'}),
    {...ledger(rec), book:'Other'}, {...ledger(rec), calendar:{source:'test', days:days.slice(0,2).concat(days.slice(3))}},
    {...ledger(rec, submit), calendar:{source:'test', days:days.slice(0,3)}}
  ]) assert.throws(() => score(l));
});
test('CLI accepts stdin and redacts parser errors', () => {
  const run = input => spawnSync(process.execPath, [fileURLToPath(new URL('./apex-execution.mjs', import.meta.url))], { input, encoding:'utf8' });
  assert.equal(JSON.parse(run(JSON.stringify(ledger(rec))).stdout).recommendations, 1);
  const bad = run('private-marker');
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stderr + bad.stdout, /private-marker/);
});
