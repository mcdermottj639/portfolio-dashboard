import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readBrokerPages, readBrokerEvidence, pickOf, pickOrdersFile } from './broker-pages.mjs';
import { coveredTradeHistory, retainObservedLosses } from './realizedpnl.mjs';
import { deriveIncrementalOrders } from './order-incremental.mjs';

const MAIN = '900000741', AGENTIC = '900003900';
const OPEN = 'main-open-orders.json', ALL = 'main-all-orders.json', FILLED = 'main-orders-incremental.json';
const TRADES = 'main-trades.json', AG_TRADES = 'agentic-trades.json';
const now = Date.parse('2026-12-07T17:00:00Z'), at = new Date(now).toISOString();
const start = '2026-11-23';
const a = { id: 'a', symbol: 'AAA', state: 'filled', side: 'buy', created_at: at, last_transaction_at: at,
  cumulative_quantity: '1', average_price: '10' };
const b = { ...a, id: 'b' };
const account_number = MAIN;
const all = (orders, next_cursor = null) => ({ request: { account_number },
  payload: { data: { orders, next_cursor } } });
const continuation = (orders = [b], cursor = 'second', next_cursor = null) =>
  ({ request: { account_number, cursor }, payload: { data: { orders, next_cursor } } });
const loss = { symbol: 'AAA', side: 'sell', realized_gain: '-40.00', timestamp: at };
const trades = (account_number, rows, next_cursor = '') =>
  ({ data: { account_number, span: '3month', trades: rows, next_cursor } });

function fixture(t, name = ALL) {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-cursors-'));
  const old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => {
    if (old == null) delete process.env.PF_ACCOUNT;
    else process.env.PF_ACCOUNT = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = n => join(dir, n === 1 ? name : name.replace('.json', '-page-' + String(n).padStart(3,'0') + '.json'));
  const write = (n, value, when = now - 1000) => {
    writeFileSync(file(n), typeof value === 'string' ? value : JSON.stringify(value));
    utimesSync(file(n), when/1000, when/1000);
  };
  return { dir, file, write, get: () => readBrokerEvidence(dir, name, now) };
}

test('single original including an unfinished cursor stays unmodified', t => {
  const { dir, write, get } = fixture(t);
  for (const item of [all([]), all([a], 'pending')]) {
    write(1, item);
    assert.deepEqual(get().json, item);
    assert.deepEqual(readBrokerPages(dir, ALL), item);
  }
  assert.throws(() => readBrokerEvidence(dir, '../main-open-orders.json'));
});

test('strict single order normalization rejects ambiguous, paged or errored evidence', t => {
  const { dir, write } = fixture(t);
  const strict = () => readBrokerEvidence(dir, ALL, now, true).json;
  write(1, { request: { account_number }, payload: { account_number, structuredContent: { data: { orders: [a] } } } });
  assert.deepEqual(strict(), {request: { account_number }, payload: { data: { account_number, orders: [a] } } });
  for (const value of [all([], 'second'), { ...all([]), error: true },
    { ...all([]), request: { account_number, state_group: 'open' } },
    { request: { account_number }, payload: { isError: true, data: { orders: [] } } },
    { request: { account_number }, payload: { orders: [], data: { orders: [a] } } }]) {
    write(1, value);
    assert.equal(strict(), null);
  }
});

test('unfiltered request and originals are preserved, all pages count toward freshness', t => {
  const { file, write, get } = fixture(t);
  const initial = all([a], 'second');
  const mid = continuation([a, b], 'second', 'third');
  write(1, initial); write(2, mid, now-65000); write(3, continuation([], 'third'));
  const { json, at } = get();
  assert.equal(at, now-65000);
  assert.deepEqual(json, { request: initial.request, payload: { data: { orders: [a, b] } } });
  assert.equal(readFileSync(file(1),'utf8'), JSON.stringify(initial));
  assert.equal(readFileSync(file(2),'utf8'), JSON.stringify(mid));
});

test('a pick history is one ticker with its exact request, every page and the real reply shape', t => {
  const name = 'main-all-orders-AAA.json', request = { account_number, symbol: 'AAA' };
  const { write, dir } = fixture(t, name), get = () => readBrokerEvidence(dir, name, now, true);
  // What Robinhood returns for a ticker never traded: no orders, no account echo, a guide text.
  write(1, { request, payload: { data: { orders: [] }, guide: 'For dollar-based orders describe in dollars.' } });
  assert.deepEqual(get().json, { request, payload: { data: { orders: [] } } });
  write(1, { request, payload: { data: { orders: [a], next_cursor: 'second' } } });
  write(2, { request: { ...request, cursor: 'second' }, payload: { data: { orders: [b], next_cursor: null } } }, now - 65000);
  const { json, at } = get();
  assert.equal(at, now - 65000);
  assert.deepEqual(json.payload.data.orders, [a, b]);
  // A continuation that drops the ticker, or a first request with any other filter or ticker, never counts.
  write(2, { request: { account_number, cursor: 'second' }, payload: { data: { orders: [b], next_cursor: null } } });
  assert.equal(get().json, null);
  for (const bad of [{ account_number }, { ...request, state_group: 'open' }, { account_number, symbol: 'BBB' }, { ...request, created_at_gte: start }]) {
    const other = fixture(t, name);
    other.write(1, { request: bad, payload: { data: { orders: [] } } });
    assert.equal(readBrokerEvidence(other.dir, name, now, true).json, null, JSON.stringify(bad));
  }
  // A reply that says it was filtered to another ticker is refused, and so is any file name that is not a ticker.
  const echo = fixture(t, name);
  echo.write(1, { request, payload: { data: { orders: [], symbol: 'BBB' } } });
  assert.equal(readBrokerEvidence(echo.dir, name, now, true).json, null);
  assert.throws(() => readBrokerEvidence(echo.dir, 'main-all-orders-aaa.json', now, true), /Unverified broker pages/);
  assert.equal(pickOf(name), 'AAA'); assert.equal(pickOf('main-all-orders.json'), null); assert.equal(pickOf('main-all-orders-page-002.json'), null);
  assert.equal(pickOrdersFile('BRK.B'), 'main-all-orders-BRK.B.json'); assert.equal(pickOf('main-all-orders-BRK.B.json'), 'BRK.B');
});

test('open orders bind exact account and group across MCP responses', t => {
  const { write, get } = fixture(t, OPEN);
  const first = { data: { account_number, orders: [a], pagination: { next_cursor: 'c', has_more: true } } };
  write(1, { structuredContent: first, content: [{ type: 'text', text: JSON.stringify(first) }] });
  const next = { request: { account_number, state_group: 'open', cursor: 'c' },
    payload: { data: { account_number, orders: [b] } } };
  write(2, next);
  assert.deepEqual(get().json.data, { account_number, orders: [a, b] });
  write(2, { ...next, request: { account_number, cursor: 'c' } });
  assert.equal(get().json, null);
  write(2, next);
  write(1, { structuredContent: first, content: [{ type: 'text', text: JSON.stringify({ data: { orders: [] } }) }] });
  assert.equal(get().json, null);
});

test('metadata-only account echoes remain available for cross-file reconciliation', t => {
  const { write, get } = fixture(t, OPEN);
  write(1, { data: { orders: [], next: 'second' } });
  write(2, { request: { account_number, state_group: 'open', cursor: 'second' },
    payload: { data: { orders: [], page_info: { account_number, total_count: 0 } } } });
  assert.deepEqual(get().json, { data: { orders: [], account_number } });
  delete process.env.PF_ACCOUNT;
  assert.equal(get().json, null, 'first page account is unbound');
});

test('incremental window and all filled orders preserved without a history sweep', t => {
  const { write, get } = fixture(t, FILLED);
  const base = { mode: 'incremental', createdAtGte: start };
  const request = { account_number, cursor: 'c', created_at_gte: start, state: 'filled' };
  write(1, { ...base, payload: { data: { orders: [a], next: 'c' } } });
  write(2, { request, payload: { data: { orders: [b] } } });
  assert.deepEqual(get().json, { ...base, payload: { data: { orders: [a, b] } } });
  const result = deriveIncrementalOrders(get().json, { asOfDay: '2026-12-07' });
  assert.equal(result.orders, 2);
  assert.equal(result.windowFrom, null);
  write(2, { request: { ...request, created_at_gte: '2026-12-01' }, payload: { data: { orders: [b] } } });
  assert.equal(get().json, null);
  // The broker tool now takes a list. The same exact filter in either form is one complete stream.
  const { state, ...rest } = request;
  write(2, { request: { ...rest, states: ['filled'] }, payload: { data: { orders: [b] } } });
  assert.deepEqual(get().json, { ...base, payload: { data: { orders: [a, b] } } });
  for (const bad of [{ ...rest, states: ['filled', 'cancelled'] }, { ...rest, states: 'filled' }, { ...rest, states: [] }, { ...request, states: ['filled'] }, rest]) {
    write(2, { request: bad, payload: { data: { orders: [b] } } });
    assert.equal(get().json, null);
  }
});

for (const [name, number] of [[TRADES, MAIN], [AG_TRADES, AGENTIC]]) {
  test(name + ' binds account, span and closing trades across pages', t => {
    const { write, get } = fixture(t, name);
    const a = { ...loss, id: 'a' }, b = { ...loss, id: 'b' };
    const request = { account_number: number, span: '3month', cursor: 'c' };
    write(1, trades(number, [a], 'c'));
    write(2, { request, payload: trades(number, [a,b]) });
    const read = () => coveredTradeHistory(get().json, number.slice(-4), at);
    assert.deepEqual(read().trades, [a,b]);
    for (const bad of [{ request: { ...request, span: 'ytd' }, payload: trades(number, [b]) },
      { request, payload: trades(number, [{ ...a, realized_gain: '-3' }]) },
      { request, payload: trades(number === MAIN ? AGENTIC : MAIN, [b]) },
      { request, payload: trades(number, [{ ...b, account_number: '1111' }]) },
      { request, payload: { data: { ...trades(number,[b]).data, span: 'ytd' } } }]) {
      write(2, bad);
      assert.equal(read(), null);
    }
  });
}

test('ambiguous trade overlap and incomplete chains retain observed losses but never clear coverage', t => {
  const { write, get } = fixture(t, TRADES);
  const request = { account_number, span: '3month', cursor: 'c' };
  write(1, trades(MAIN, [loss], 'c'));
  write(2, { request, payload: trades(MAIN, [loss]) });
  assert.equal(coveredTradeHistory(get().json, '0741', at), null);
  write(2, { request, payload: trades(MAIN, [{ ...loss, symbol: 'BBB' }], 'missing') });
  const partial = get().json;
  assert.equal(coveredTradeHistory(partial, '0741', at), null);
  const retained = retainObservedLosses([], partial, { asOf: at, account: 'main' });
  assert.deepEqual(retained.map(x => x.sym), ['AAA','BBB']);
});

test('conflicting filters, accounts, rows, missing IDs and unsupported pagination never merge', t => {
  const { write, get } = fixture(t);
  for (const change of [
    x => x.request.account_number = '123400741', x => x.request.state = 'filled',
    x => x.request.created_at_gte = start, x => x.request.cursor = ' second',
    x => x.request.cursor = 'wrong', x => x.payload.data.account_number = AGENTIC,
    x => x.payload.data.orders = [{...a, state: 'cancelled'}],
    x => x.payload.data.orders = [{...b, account_number: AGENTIC}],
    x => x.payload.data.orders = [{}], x => x.payload.data.orders = null,
    x => x.payload.data.results = [], x => x.payload.data.pagination = { has_more: true },
    x => x.payload.data.next_cursor = 'second', x => x.payload.data.next_cursor = 'third',
    x => x.payload.data.next_cursor = '  ', x => x.payload.data.truncated = true,
    x => x.payload.data.page_info = { total_count: 3 }, x => x.payload.data.next_page = 'more',
    x => x.payload.data.has_more = 'false', x => x.payload.data.next_page_token = 'more',
    x => x.payload.data.error = 'no', x => x.isError = true, x => x.payload.isError = true,
    x => x.payload.data.state_group = 'open', x => x.payload.data.request = { state: 'filled' },
  ]) {
    write(1, all([a], 'second'));
    const v = continuation(); change(v); write(2, v);
    assert.equal(get().json, null, String(change));
    assert.ok(Number.isNaN(get().at));
  }
  write(2, continuation());
  for (const first of [all([]), { ...all([], 'second'), request: { account_number, state: 'filled' } },
    { ...all([], 'second'), request: { account_number: AGENTIC } }]) {
    write(1, first);
    assert.equal(get().json, null);
  }
});

test('malformed, missing, misnumbered, future and symlinked pages fail safely', t => {
  const { write, file, get } = fixture(t);
  assert.equal(get().json, null);
  write(1, all([a], 'second'));
  write(2, '{');
  assert.equal(get().json, null);
  write(2, continuation(), now+500);
  assert.equal(get().json, null);
  rmSync(file(2));
  symlinkSync(file(1), file(2));
  assert.equal(get().json, null);
  rmSync(file(2));
  write(3, continuation());
  assert.equal(get().json, null);
  write(2, continuation());
  assert.equal(get().json, null);
  write(2, continuation([b], 'second', 'second'));
  assert.equal(get().json, null);
});

for (const [file, number, account] of [[TRADES, MAIN, 'main'], [AG_TRADES, AGENTIC, 'agentic']]) {
  test(file + ' retains valid loss rows after a bad row or a truncated linked page', t => {
    const { write, get } = fixture(t, file);
    const request = {account_number:number, span:'3month', cursor:'c'};
    const prior = [{sym:'PRIOR', date:'2026-12-01', account, realized:-80}];
    const before = {...loss, symbol:'BEFORE'}, after = {...loss, symbol:'AFTER'};
    const read = () => {
      const partial = get().json;
      assert.equal(coveredTradeHistory(partial,number.slice(-4),at),null);
      const opts = {account,asOf:at};
      const saved = retainObservedLosses(prior,partial,opts);
      assert.deepEqual(retainObservedLosses(saved,partial,opts),saved);
      return saved.map(e=>e.sym).sort();
    };
    write(1,trades(number,[before,null,after],'c'));
    write(2,{request,payload:trades(number,[])});
    assert.deepEqual(read(),['AFTER','BEFORE','PRIOR']);
    write(1,trades(number,[before],'c'));
    for (const payload of [
      trades(number,[null,after]),
      trades(number,[{...loss,account_number:'0000'},after]),
      {...trades(number,[after]),truncated:true},
      trades(number,[{...after,timestamp:'2026-12-08T00:15:00+09:00'},null])
    ]) {
      write(2,{request,payload});
      assert.deepEqual(read(),['AFTER','BEFORE','PRIOR']);
    }
    write(2,{request:{...request,cursor:'wrong'},payload:trades(number,[after])});
    assert.deepEqual(read(),['BEFORE','PRIOR']);
    write(2,{request,payload:trades('1234'+number.slice(-4),[after])});
    assert.deepEqual(read(),['BEFORE','PRIOR']);
    write(2,{request,payload:trades('0000',[after])});
    assert.deepEqual(read(),['BEFORE','PRIOR']);
    write(2,{request,payload:trades(number,[{...after,accountNumber:'0000'}])});
    assert.deepEqual(read(),['BEFORE','PRIOR']);
  });
}
