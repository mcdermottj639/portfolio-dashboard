// Synthetic fixtures. The checklist is diagnostic only and never attests a trade or notification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { discardOutput, optionalOutput, saveObservations, savePlan } from './refresh-plan.mjs';

function fixture(t, mode = 'FETCH_LIGHT') {
  const raw = mkdtempSync(join(tmpdir(), 'plan-test-'));
  t.after(() => rmSync(raw, { force: true, recursive: true }));
  const write = (file, data) => writeFileSync(join(raw, file), JSON.stringify(data));
  const read = file => JSON.parse(readFileSync(join(raw, file)));
  write('refresh-start-private.json', { mode });
  // Make the synthetic run start before the millisecond-resolution build
  // clock even on filesystems that store sub-millisecond mtimes.
  const markerTime = (Date.now() - 1000) / 1000;
  utimesSync(join(raw, 'refresh-start-private.json'), markerTime, markerTime);
  const since = statSync(join(raw, 'refresh-start-private.json')).mtimeMs;
  return { raw, write, read, since };
}

test('checklist records ordered directives, safe paths, conditional tasks and nothing on SKIP', t => {
  const { raw, read } = fixture(t);
  savePlan(raw, 'SKIP', [], []);
  assert.equal(existsSync(join(raw, 'refresh-plan-private.json')), false);
  const lines = [
    { id: 'core', line: 'PREFLIGHT ALSO: mandatory' },
    { id: 'apex', line: 'PREFLIGHT ALSO: entries' },
    { id: 'held-history', line: 'PREFLIGHT ALSO: producer/raw/hist-day-held-1.json producer/raw/hist-day-held-2.json' },
    { id: 'daily-picks', line: 'PREFLIGHT ALSO: catch-up' },
    { id: 'apex-recovery', line: 'PREFLIGHT ALSO: after publication' }
  ];
  savePlan(raw, 'FETCH_LIGHT', lines, ['AAA'], true);
  const { tasks } = read('refresh-plan-private.json');
  assert.deepEqual(tasks.map(({ id, line }) => ({ id, line })), lines);
  assert.deepEqual(tasks[2].expected, ['hist-day-held-1.json', 'hist-day-held-2.json']);
  assert.ok(tasks[1].expected.includes('apex-tradability.json'));
  assert.ok(tasks[1].expected.includes('main-all-orders-*.json') && !tasks[1].expected.includes('main-all-orders.json'));
  for (const [symbols, regular] of [[[], true], [null, true], [['AAA'], false]]) {
    const other = fixture(t);
    savePlan(other.raw, 'FETCH_LIGHT', lines, symbols, regular);
    assert.ok(!other.read('refresh-plan-private.json').tasks[1].expected.some(f => f.startsWith('main-all-orders')));
  }
  assert.ok(tasks[3].expected.includes('quotes-picks.json'));
  assert.deepEqual(tasks[4].expected, []);
});

test('post-build observations do not trust file presence, supplied results or stale data', t => {
  const { raw, write, read, since } = fixture(t, 'FETCH_ALL');
  savePlan(raw, 'FETCH_ALL', [{ id: 'core' }, { id: 'apex' }, { id: 'apex-recovery' }], ['AAA'], true);
  const plan = read('refresh-plan-private.json');
  assert.equal(plan.tasks.at(-1).id, 'full-research');
  Object.assign(plan.tasks[0], { expected: ['../../elsewhere'], status: 'complete', evidence: ['SECRET'] });
  write('refresh-plan-private.json', plan);
  const asOf = new Date().toISOString();
  const built = { generatedAt: asOf,
    main: { positionsCarried: false, asOf, cash: 2, equity: 2, positions: [] },
    agentic: { asOf, cash: 3, equity: 3, buyingPower: 3, positions: [] } };
  write('portfolio.json', { cash: 2, equity_value: 0, options_value: 0, total_value: 2 });
  write('positions.json', []);
  write('agentic-portfolio.json', { cash: 3, buying_power: 3 });
  write('agentic-positions.json', []);
  write('main-all-orders-AAA.json', { request: { account_number: '100000741', symbol: 'AAA', state: 'open' }, payload: { data: { orders: [] } } });
  write('main-open-orders.json', { data: { orders: [], next: 'SECRET' } });
  write('index-quotes.json', { isError: true, message: 'SECRET' });
  write('quotes.json', { data: { results: [{ symbol: 'BBB', last_trade_price: '1' }] } });
  write('option-quotes.json', [{ optionId: 'SECRET', mark: 1 }]);
  write('apex-earnings.json', { request: { days: 14, symbols: ['AAA'] }, payload: { data: { results: [] } } });
  write('apex-tradability.json', { data: { results: [{ symbol: 'AAA', tradeable: true, state: 'active' }] } });
  utimesSync(join(raw, 'apex-tradability.json'), 1, 1);
  saveObservations(raw, since, built, {}, 20);
  const output = 'refresh-observed-private.json', result = read(output);
  assert.equal(statSync(join(raw, output)).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|elsewhere|complete|buyingPower|cash|AAA/);
  const get = file => result.tasks.flatMap(t => t.evidence).find(e => e.file === file).status;
  for (const f of ['portfolio.json', 'positions.json', 'agentic-positions.json', 'option-quotes.json', 'apex-earnings.json'])
    assert.equal(get(f), 'observed', f);
  for (const f of ['main-all-orders-*.json', 'main-open-orders.json', 'index-quotes.json', 'quotes.json', 'apex-tradability.json'])
    assert.equal(get(f), 'unverified', f);
  assert.equal(get('main-trades.json'), 'missing');
  assert.equal(result.tasks[2].status, 'not-observed');
});

test('genuine empty scan differs from a malformed, stale, or orphaned result', t => {
  const { raw, since, write } = fixture(t);
  const out = { candidates: [], picks: [], ts: new Date().toISOString().slice(0, 10) };
  write('scan.json', { results: [] });
  write('picks.json', out);
  assert.deepEqual(optionalOutput(raw, 'picks', since), out);
  for (const bad of [{ ...out, ts: '2020-01-02' }, { ...out, candidates: [null] }, { ...out, isError: true }]) {
    write('picks.json', bad);
    assert.equal(optionalOutput(raw, 'picks', since), null);
  }
  for (const scan of [{ error: 'bad', results: [] }, { total_items: 2, results: [] }, { results: [{}] }]) {
    write('scan.json', scan);
    write('picks.json', out);
    assert.equal(optionalOutput(raw, 'picks', since), null);
  }
  discardOutput(raw, 'picks');
  assert.ok(existsSync(join(raw, 'scan.json')));
  assert.ok(!existsSync(join(raw, 'picks.json')));
  assert.throws(() => discardOutput(raw, 'scan'));
});

test('options output requires a valid order reply and a generated result from this collection', t => {
  const { raw, since, write } = fixture(t);
  const orders = { data: { orders: [] } };
  write('options-orders.json', orders);
  write('options-positions.json', { data: { positions: [] } });
  const out = { asOf: new Date().toISOString(), pending: [], positions: [], ideas: { ideas: [] }, incomeHistory: { orders: [] } };
  write('options.json', out);
  assert.deepEqual(optionalOutput(raw, 'options', since), out);
  for (const bad of [{}, { ...out, positions: [null] }, { ...out, asOf: '2020-01-01' }]) {
    write('options.json', bad);
    assert.equal(optionalOutput(raw, 'options', since), null);
  }
  write('options.json', out);
  write('options-positions.json', { data: { positions: [{ option_id: 'synthetic', quantity: '1' }] } });
  assert.equal(optionalOutput(raw, 'options', since), null);
  write('options-positions.json', { data: { positions: [] } });
  write('options-orders.json', { ...orders, next_cursor: 'page' });
  write('options.json', out);
  assert.equal(optionalOutput(raw, 'options', since), null);
});
