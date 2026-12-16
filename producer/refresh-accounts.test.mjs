// Synthetic, clock-controlled private inputs only. No broker or publisher.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountInputs, RefreshError, verifyAccounts, verifyStart } from './refresh-accounts.mjs';

const now = Date.parse('2026-12-16T15:00:00Z'), start = now - 60000;
const marker = 'refresh-start-private.json';
const head = '1'.repeat(40), snapshot = '2'.repeat(40);
const checkout = { head, sourceBlob: snapshot, actualBlob: snapshot };
const fresh = { schema: 1, mode: 'FETCH_ALL', head, snapshot };
const fixtures = {
  'portfolio.json': { structuredContent: { data: { cash: '4.256', total_value: '11.256', equity_value: '6', options_value: '1' } } },
  'positions.json': [{ type: 'text', text: JSON.stringify({ data: { positions: [{ symbol: 'AAA', quantity: '0.50' }] } }) }],
  'agentic-portfolio.json': { data: { cash: 6, buying_power: { buying_power: '5' }, account_number: '100003900' } },
  'agentic-positions.json': [{ symbol: 'BBB', quantity: '2', account_number: '100003900' }]
};

function example(t) {
  const original = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = '100000741';
  t.after(() => {
    if (original === undefined) delete process.env.PF_ACCOUNT;
    else process.env.PF_ACCOUNT = original;
  });
  const raw = mkdtempSync(join(tmpdir(), 'accounts-test-'));
  t.after(() => rmSync(raw, { recursive: true, force: true }));
  function write(name, body, time = now) {
    const file = join(raw, name);
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
    utimesSync(file, time / 1000, time / 1000);
  }
  write(marker, fresh, start);
  for (const [file, value] of Object.entries(fixtures)) write(file, value);
  return { raw, write, inputs: () => accountInputs(raw, verifyStart(raw, checkout, now), now) };
}

test('current checkout and same-day FETCH marker are both mandatory', t => {
  const { raw, write } = example(t);
  assert.equal(verifyStart(raw, checkout, now), start);
  for (const value of [{ ...fresh, mode: 'SKIP' }, { ...fresh, schema: 0 }, { ...fresh, snapshot: head }]) {
    write(marker, value);
    assert.throws(() => verifyStart(raw, checkout, now), RefreshError);
  }
  write(marker, fresh);
  assert.throws(() => verifyStart(raw, { ...checkout, actualBlob: head }, now), RefreshError);
  write(marker, fresh, now - 86400000);
  assert.throws(() => verifyStart(raw, checkout, now), RefreshError);
});

test('all four inputs must be present, current and readable', t => {
  const { raw, write, inputs } = example(t);
  for (const [file, value] of Object.entries(fixtures)) {
    const rejected = () => assert.throws(inputs, err => err instanceof RefreshError &&
      err.message.includes(file) && !err.message.includes('PRIVATE'));
    rmSync(join(raw, file)); rejected();
    write(file, value, start - 1); rejected();
    // utimesSync may round a fractional second down by a microsecond.
    write(file, value, now + 2); rejected();
    write(file, '{PRIVATE'); rejected();
    write(file, { isError: true, ...value }); rejected();
    write(file, value, start);
  }
  assert.doesNotThrow(inputs);
});

test('a complete response is distinct from errors, pagination, wrong identity and bad numbers', t => {
  const { write, inputs } = example(t);
  const row = { symbol: 'AAA', quantity: '2' };
  for (const [file, invalid] of [
    ['portfolio.json', [{ cash: 1, total_value: 1 }, { ...fixtures['portfolio.json'], account_number: '100003900' }]],
    ['agentic-portfolio.json', [{ cash: true, buying_power: 3 }, { cash: 4, buying_power: 'n/a' }]],
    ['positions.json', [{}, { stale: true, positions: [] }, { data: { positions: [], next: 'page' } },
      { positions: [], pagination: { has_more: true } }, { structuredContent: { data: { positions: [], error: 'PRIVATE' } } },
      { content: [{ text: 'PRIVATE' }] }, [row, row], [{ ...row, quantity: '12.5x' }], [{ ...row, account_number: '100003900' }]]],
    ['agentic-positions.json', [[{ ...row, account_number: '200003900' }], { account_number: '100000741', positions: [] }]]
  ]) {
    for (const bad of invalid) {
      write(file, bad);
      assert.throws(inputs, err => err instanceof RefreshError && err.message.startsWith(file) &&
        !/PRIVATE|100003900|200003900|100000741/.test(err.message));
    }
    write(file, fixtures[file]);
  }
  write('positions.json', []);
  write('agentic-positions.json', { data: { positions: [] } });
  const books = inputs();
  assert.equal(books.main.positions.size + books.agentic.positions.size, 0);
});

test('both books include same-run continuations and stop on a stale or duplicate page', t => {
  const { write, inputs } = example(t);
  for (const [prefix, account_number] of [['', '100000741'], ['agentic-', '100003900']]) {
    const name = prefix + 'positions-page-002.json';
    const page = symbol => ({ request: { account_number, cursor: 'next' },
      payload: { data: { account_number, positions: [{ symbol, quantity: '3' }] } } });
    write(prefix + 'positions.json', { data: { account_number, next_cursor: 'next',
      positions: [{ symbol: 'AAA', quantity: '1' }] } });
    assert.throws(inputs, RefreshError);
    write(name, page('BBB'), start - 1);
    assert.throws(inputs, RefreshError);
    write(name, page('AAA'));
    assert.throws(inputs, RefreshError);
    write(name, page('BBB'));
    assert.deepEqual([...inputs()[prefix ? 'agentic' : 'main'].positions], [['AAA', 1], ['BBB', 3]]);
  }
});

test('both replayed books match this build and their own inputs, including fractional quantities', t => {
  const books = example(t).inputs(), asOf = new Date(now).toISOString();
  const good = { generatedAt: asOf,
    main: { asOf, cash: 4.26, equity: 11.26, positionsCarried: false, positions: [{ symbol: 'AAA', qty: 0.5 }] },
    agentic: { asOf, cash: 6, equity: 12, buyingPower: 5, positions: [{ symbol: 'BBB', qty: 2, value: 6 }] } };
  verifyAccounts(good, books, start, now);
  for (const change of [
    x => { x.main.positionsCarried = true; }, x => { x.main.positions[0].qty = 0; },
    x => { x.main.equity = 13; }, x => { x.agentic.asOf = null; }, x => { x.agentic.positions = []; },
    x => { x.agentic.buyingPower = 4; }, x => { x.agentic.equity = 11; }, x => { delete x.agentic; }
  ]) {
    const bad = structuredClone(good);
    change(bad);
    assert.throws(() => verifyAccounts(bad, books, start, now), RefreshError);
  }
  assert.throws(() => verifyAccounts(good, books, now + 1, now + 2), RefreshError);
});
