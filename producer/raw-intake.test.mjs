// Synthetic replies only. The intake must place exact bytes with their own save time, or nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HIST_PLAN, SAVED_ROOT, intake, kindOf } from './raw-intake.mjs';
import { readBrokerEvidence, readPositionEvidence } from './broker-pages.mjs';
import { accountInputs } from './refresh-accounts.mjs';
import { loadInputs } from './refresh-inputs.mjs';
import { coveredTradeHistory } from './realizedpnl.mjs';

const MAIN = '900000741', AGENTIC = '900003900', GUIDE = 'How to read this reply.';
const now = Date.now(), at = new Date(now - 3600e3).toISOString();
const quotes = (...symbols) => ({ data: { results: symbols.map(symbol => ({ symbol, quote: { symbol, last_trade_price: '10' } })) }, guide: GUIDE });
const bars = (interval, ...symbols) => ({ data: { results: symbols.map(symbol => ({ symbol, interval,
  bars: [{ begins_at: '2026-12-22T00:00:00Z', open_price: '1', close_price: '2' }] })) }, guide: GUIDE });
const positions = (...rows) => ({ data: { positions: rows.map(([symbol, quantity]) => ({ symbol, quantity })) } });
const order = (id, state = 'filled') => ({ id, symbol: 'AAA', state, side: 'buy', created_at: at });
const orders = (rows, next = null) => ({ data: { orders: rows, next } });
const optionOrder = id => ({ id, chain_symbol: 'AAA', state: 'filled', direction: 'debit', legs: [{ option_id: 'c1', side: 'sell' }] });

function fixture(t) {
  const top = mkdtempSync(join(tmpdir(), 'raw-intake-')), raw = join(top, 'raw'), root = join(top, 'saved'), dir = join(root, 'session');
  t.after(() => rmSync(top, { recursive: true, force: true }));
  mkdirSync(raw); mkdirSync(dir, { recursive: true });
  writeFileSync(join(raw, 'refresh-start-private.json'), '{}');
  utimesSync(join(raw, 'refresh-start-private.json'), (now - 600e3) / 1000, (now - 600e3) / 1000);
  let n = 0;
  const save = (value, age = 60e3) => {
    const path = join(dir, 'toolu_' + ++n + '.txt');
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
    utimesSync(path, (now - age) / 1000, (now - age) / 1000);
    return path;
  };
  const run = (...lines) => intake({ raw, root, now, account: MAIN, lines });
  const put = (file, value, request, age) => run([file, save(value, age), request && JSON.stringify(request)].filter(Boolean).join(' '));
  const read = file => readFileSync(join(raw, file), 'utf8');
  return { raw, root, dir, save, run, put, read };
}
const refused = (result, reason) => {
  assert.deepEqual(result.placed, []);
  assert.equal(result.refused.length, 1);
  assert.match(result.refused[0].reason, reason);
};

test('a saved reply lands byte for byte with the time it was saved', t => {
  const { raw, save, run, read } = fixture(t), body = JSON.stringify(quotes('SPY', 'QQQ')), path = save(body, 90e3);
  const { placed, refused: bad } = run('# comment', '', 'quotes.json ' + path);
  assert.deepEqual([placed, bad], [[{ file: 'quotes.json', gaps: [], count: 2 }], []]);
  assert.equal(read('quotes.json'), body);
  const stat = statSync(join(raw, 'quotes.json'));
  assert.equal(stat.mode & 0o777, 0o600);
  // Never newer than the reply, and within about a millisecond of it.
  assert.ok(stat.mtimeMs < statSync(path).mtimeMs && statSync(path).mtimeMs - stat.mtimeMs < 1.01);
  assert.deepEqual(run('quotes.json ' + path).placed, [{ file: 'quotes.json', repeated: true, gaps: [] }]);
  assert.ok(!readdirSync(raw).some(f => f.endsWith('.tmp')));
});

test('the save time survives file system rounding at any millisecond', t => {
  const { raw, save, run } = fixture(t);
  for (let i = 0; i < 300; i++) {
    const path = save(quotes('SPY'), 300e3 - i * 7 - (i % 5) / 9);
    assert.equal(run('quotes.json ' + path).placed.length, 1, 'reply ' + i);
    assert.equal(run('quotes.json ' + path).placed[0].repeated, true, 'repeat ' + i);
    assert.ok(statSync(join(raw, 'quotes.json')).mtimeMs < statSync(path).mtimeMs, 'time ' + i);
  }
});

test('no authorized refresh, no intake', t => {
  const { raw, put } = fixture(t);
  rmSync(join(raw, 'refresh-start-private.json'));
  assert.throws(() => put('quotes.json', quotes('SPY')), /preflight/);
  assert.deepEqual(readdirSync(raw), []);
});

test('partial, errored or unreadable replies are refused and write nothing', t => {
  const { raw, put } = fixture(t), whole = JSON.stringify(quotes('SPY', 'QQQ'));
  for (const [value, reason] of [[whole.slice(0, -40), /not complete JSON/], ['Error: SECRET', /not complete JSON/], ['', /not complete JSON/],
    [{ isError: true, content: [{ type: 'text', text: 'SECRET' }] }, /error or marked incomplete/], [{ data: { error: 'SECRET' } }, /error or marked incomplete/],
    [{ ...quotes('SPY'), truncated: true }, /error or marked incomplete/], [{ data: { ...quotes('SPY').data, next: 'SECRET' } }, /another page/],
    [{ data: { ...quotes('SPY').data, has_more: true } }, /unclear page marker/], [quotes(), /does not match/], [quotes('SPY', 'SPY'), /twice/],
    [positions(['AAA', '1']), /does not match/], ['null', /unexpected reply shape/], ['"text"', /unexpected reply shape/]]) {
    refused(put('quotes.json', value), reason);
    assert.ok(!existsSync(join(raw, 'quotes.json')));
  }
  assert.deepEqual(readdirSync(raw), ['refresh-start-private.json']);
});

test('one bad reply does not hold back the others', t => {
  const { save, run, read } = fixture(t);
  const result = run('quotes.json ' + save('{"data"'), 'scan.json ' + save({ data: { result: { results: [] } } }));
  assert.deepEqual([result.placed.map(p => p.file), result.refused.map(r => r.file)], [['scan.json'], ['quotes.json']]);
  assert.equal(read('scan.json'), '{"data":{"result":{"results":[]}}}');
  refused(run('scan.json ' + save({ data: { error: 'SECRET' } }, 1000)), /not a readable scan/);
  // The optional popularity rank is useful from its first page. It never asks for a second.
  assert.deepEqual(run('popular.json ' + save({ data: { items: [{ symbol: 'AAA' }, { object_type: 'other' }], next: 'c' } })), { placed: [{ file: 'popular.json', gaps: [], count: undefined }], refused: [], pages: [], absent: [] });
});

test('only exact regular files from the saved folder are read', t => {
  const { raw, root, dir, save, run } = fixture(t), good = save(quotes('SPY')), outside = join(raw, '..', 'outside.txt');
  writeFileSync(outside, JSON.stringify(quotes('SPY')));
  mkdirSync(join(dir, 'deep'));
  const misplaced = [join(root, 'top.txt'), join(dir, 'deep', 'nested.txt')];
  for (const path of misplaced) writeFileSync(path, JSON.stringify(quotes('SPY')));
  symlinkSync(outside, join(dir, 'link.txt'));
  symlinkSync(dir, join(root, 'linked'));
  for (const path of [...misplaced, outside, root + '/../outside.txt', dir + '/../../outside.txt', dir + '/*', dir, 'toolu_1.txt',
    '/root/.claude/projects/p/s/tool-results/x.txt', join(dir, 'link.txt'), join(root, 'linked', 'toolu_1.txt'), join(dir, 'absent.txt')])
    refused(run('quotes.json ' + path), /another folder: use the fallback|exact saved path|regular file|cannot be read/);
  assert.equal(SAVED_ROOT, '/tmp/claude-tool-results');
  assert.equal(run('quotes.json ' + good).placed.length, 1);
});

test('unknown, generated and private file names are never written', t => {
  const { raw, save, run } = fixture(t);
  for (const name of ['picks.json', 'options.json', 'option-quotes.json', 'apex-checks.json', 'refresh-start-private.json', HIST_PLAN, 'alerts.json',
    'quotes-page-002.json', 'positions-page-001.json', '../quotes.json', 'raw/quotes.json', 'quotes.json.txt', 'realized.json'])
    refused(run(name + ' ' + save(quotes('SPY'))), /unknown raw file name/);
  refused(run('quotes.json'), /write: raw file/);
  refused(run('SECRET-number ' + save(quotes('SPY'))), /unknown raw file name/);
  assert.deepEqual(run('acct-900000741.json x', 'SECRET-number x', 'quotes.json x').refused.map(r => r.file), ['line 1', 'line 2', 'quotes.json']);
  assert.deepEqual(readdirSync(raw), ['refresh-start-private.json']);
});

test('older, reused and outdated replies cannot replace newer evidence', t => {
  const { save, run, put, read } = fixture(t);
  refused(put('quotes.json', quotes('SPY'), null, 700e3), /outside this run/);
  refused(put('quotes.json', quotes('SPY'), null, -60e3), /outside this run/);
  const first = save(quotes('SPY'), 120e3);
  assert.equal(run('quotes.json ' + first).placed.length, 1);
  refused(run('quotes-picks.json ' + first), /already used/);
  refused(put('quotes.json', quotes('SPY'), null, 180e3), /newer reply is already in place/);
  assert.equal(put('quotes.json', quotes('SPY', 'QQQ'), null, 10e3).placed.length, 1);
  assert.match(read('quotes.json'), /QQQ/);
  refused(run('quotes.json ' + first), /already used/);
  const same = save(quotes('SPY'), 5e3), twice = run('quotes.json ' + same, 'quotes.json ' + same);
  assert.deepEqual([twice.placed.length, twice.refused[0].reason], [1, 'listed twice']);
});

test('planned history must answer every requested ticker', t => {
  const { raw, put } = fixture(t);
  writeFileSync(join(raw, HIST_PLAN), JSON.stringify({ files: { 'hist-day-tail-1.json': { symbols: ['AAA', 'BRK.B', 'GONE'] }, 'quotes-bench-1.json': { symbols: ['AAA'] } } }));
  refused(put('hist-day-tail-1.json', bars('day', 'AAA', 'BRK-B')), /requested tickers are missing/);
  refused(put('hist-day-tail-1.json', bars('day', 'AAA', 'BRK-B', 'ZZZ')), /another request/);
  refused(put('quotes-bench-1.json', quotes('AAA', 'ZZZ')), /another request/);
  refused(put('hist-day-tail-1.json', bars('month', 'AAA', 'BRK-B', 'GONE')), /does not match/);
  const reply = bars('day', 'AAA', 'BRK-B');
  reply.data.not_found = ['GONE'];
  reply.data.results[1].bars = [];
  assert.deepEqual(put('hist-day-tail-1.json', reply).placed, [{ file: 'hist-day-tail-1.json', gaps: ['GONE', 'BRK-B'], count: 2 }]);
  assert.deepEqual(Object.keys(loadInputs(raw).bars), ['AAA', 'BRK-B']);
  // Repairs that preflight prints are not in the plan. Shape and interval still apply.
  assert.equal(put('hist-day-spy-1.json', bars('day', 'SPY')).placed.length, 1);
  refused(put('hist-month-1.json', bars('day', 'AAA')), /does not match/);
  assert.equal(put('hist-month-1.json', bars('month', 'AAA')).placed.length, 1);
});

test('both books pass the existing account gate and can never be one book twice', t => {
  const { raw, put, save, run } = fixture(t), since = statSync(join(raw, 'refresh-start-private.json')).mtimeMs;
  assert.equal(put('portfolio.json', { data: { cash: '10', total_value: '30', equity_value: '20', options_value: '0' }, guide: GUIDE }).placed.length, 1);
  assert.equal(put('agentic-portfolio.json', { data: { cash: '20', buying_power: '20' } }).placed.length, 1);
  refused(put('portfolio.json', { data: { buying_power: '1' } }, null, 1000), /does not match/);
  const main = save(positions(['AAA', '1'], ['BBB', '2']));
  // These replies name no account. A stated one is checked, then left out of the verbatim file.
  refused(run('positions.json ' + main + ' ' + JSON.stringify({ account_number: AGENTIC })), /another account/);
  refused(run('agentic-positions.json ' + main + ' {"account_number":"PF_ACCOUNT"}'), /PF_ACCOUNT/);
  assert.equal(run('positions.json ' + main + ' {"account_number":"PF_ACCOUNT"}').placed.length, 1);
  assert.equal(readFileSync(join(raw, 'positions.json'), 'utf8'), readFileSync(main, 'utf8'));
  refused(run('agentic-positions.json ' + main), /already used/);
  refused(put('agentic-positions.json', positions(['BBB', '2'], ['AAA', '1'])), /same positions/);
  assert.equal(put('agentic-positions.json', positions(['CCC', '3'])).placed.length, 1);
  const books = accountInputs(raw, since, Date.now());
  assert.deepEqual([...books.main.positions, ...books.agentic.positions], [['AAA', 1], ['BBB', 2], ['CCC', 3]]);
});

test('order streams keep their exact request and the builder accepts the chain', t => {
  const { raw, put } = fixture(t), account_number = 'PF_ACCOUNT', old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => { if (old == null) delete process.env.PF_ACCOUNT; else process.env.PF_ACCOUNT = old; });
  const evidence = name => readBrokerEvidence(raw, name, Date.now(), true);
  // A pick's own history: the account and that ticker, nothing else, and only that ticker's orders.
  const pick = 'main-all-orders-AAA.json';
  refused(put(pick, orders([order('a')])), /exact request/);
  refused(put(pick, orders([order('a')]), { account_number }), /this file's ticker/);
  refused(put(pick, orders([order('a')]), { account_number, symbol: 'BBB' }), /this file's ticker/);
  refused(put(pick, orders([order('a')]), { account_number, symbol: 'AAA', state_group: 'open' }), /nothing else/);
  refused(put(pick, orders([{ ...order('a'), symbol: 'BBB' }]), { account_number, symbol: 'AAA' }), /does not match this file/);
  refused(put('main-all-orders-aaa.json', orders([]), { account_number, symbol: 'AAA' }), /unknown raw file name/);
  assert.deepEqual(put(pick, orders([order('a')]), { account_number, symbol: 'AAA' }).pages, []);
  assert.deepEqual(JSON.parse(readFileSync(join(raw, pick))).request, { account_number: MAIN, symbol: 'AAA' });
  assert.deepEqual(evidence(pick).json.payload.data.orders.map(o => o.id), ['a']);
  refused(put('main-all-orders.json', orders([order('a')])), /exact request/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number: AGENTIC }), /another account/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number, state_group: 'open' }), /no filter/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number, cursor: 'c' }), /first page/);
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2' }), /page before this one/);
  const first = put('main-all-orders.json', orders([order('a')], 'c2'), { account_number });
  assert.deepEqual(first.pages, ['main-all-orders-page-002.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(raw, 'next-page-private.json'))), { 'main-all-orders-page-002.json': { cursor: 'c2' } });
  assert.equal(evidence('main-all-orders.json').json, null, 'an open chain is never complete');
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number }), /exact cursor/);
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c9' }), /exact cursor/);
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2', state_group: 'open' }), /repeat the arguments/);
  assert.deepEqual(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2' }).pages, []);
  assert.ok(!existsSync(join(raw, 'next-page-private.json')));
  assert.deepEqual(evidence('main-all-orders.json').json.payload.data.orders.map(o => o.id), ['a', 'b']);
  assert.equal(JSON.parse(readFileSync(join(raw, 'main-all-orders.json'))).request.account_number, MAIN);

  const filled = { account_number, states: ['filled'], created_at_gte: '2026-12-09' };
  refused(put('main-orders-incremental.json', orders([order('a')]), { ...filled, states: ['filled', 'cancelled'] }), /filled orders/);
  refused(put('main-orders-incremental.json', orders([order('a')]), { ...filled, created_at_gte: 'yesterday' }), /filled orders/);
  refused(put('main-orders-incremental.json', orders([order('a', 'confirmed')]), filled), /does not match/);
  put('main-orders-incremental.json', orders([order('a')], 'c2'), filled);
  refused(put('main-orders-incremental-page-002.json', orders([order('b')]), { account_number, states: ['filled'], cursor: 'c2' }), /repeat the arguments/);
  assert.equal(put('main-orders-incremental-page-002.json', orders([order('b')]), { ...filled, cursor: 'c2' }).placed.length, 1);
  const done = evidence('main-orders-incremental.json').json;
  assert.deepEqual([done.mode, done.createdAtGte, done.payload.data.orders.length], ['incremental', '2026-12-09', 2]);

  refused(put('main-open-orders.json', orders([order('a')])), /does not match/);
  // An empty earnings or quotes list must never read as "no open orders".
  for (const f of ['main-open-orders.json', 'main-orders-incremental.json', 'main-all-orders.json'])
    refused(put(f, { data: { results: [] } }, f === 'main-orders-incremental.json' ? filled : { account_number }, 2000), /does not match/);
  assert.equal(put('main-open-orders.json', orders([order('c', 'confirmed')], 'c2')).placed.length, 1);
  assert.equal(put('main-open-orders-page-002.json', orders([order('d', 'confirmed')]), { account_number, state_group: 'open', cursor: 'c2' }).placed.length, 1);
  assert.equal(evidence('main-open-orders.json').json.data.orders.length, 2);
  assert.equal(put('main-open-orders.json', orders([order('c', 'confirmed')]), null, 1000).placed.length, 1);
  rmSync(join(raw, 'main-open-orders-page-002.json'));
  assert.equal(evidence('main-open-orders.json').json.data.orders.length, 1);
});

test('trade and position chains bind the right account', t => {
  const { raw, put } = fixture(t), old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => { if (old == null) delete process.env.PF_ACCOUNT; else process.env.PF_ACCOUNT = old; });
  const trade = id => ({ id, symbol: 'AAA', side: 'sell', realized_gain: '-4', timestamp: at });
  const history = (account_number, rows, next_cursor = '') => ({ data: { account_number, span: '3month', trades: rows, next_cursor } });
  refused(put('main-trades.json', history(AGENTIC, [trade('a')])), /names another account/);
  refused(put('agentic-trades.json', history(MAIN, [trade('a')])), /names another account/);
  put('agentic-trades.json', history(AGENTIC, [trade('a')], 'c2'));
  refused(put('agentic-trades-page-002.json', history(AGENTIC, [trade('b')]), { account_number: 'PF_ACCOUNT', span: '3month', cursor: 'c2' }), /PF_ACCOUNT/);
  put('agentic-trades-page-002.json', history(AGENTIC, [trade('b')]), { account_number: AGENTIC, span: '3month', cursor: 'c2' });
  assert.equal(coveredTradeHistory(readBrokerEvidence(raw, 'agentic-trades.json').json, '3900', new Date().toISOString()).trades.length, 2);

  const page = positions(['AAA', '1']);
  page.data.next = 'c2';
  put('positions.json', page);
  put('positions-page-002.json', positions(['BBB', '2']), { account_number: MAIN, cursor: 'c2' });
  assert.equal(readPositionEvidence(raw, 'positions.json').json.data.positions.length, 2);
});

test('a refreshed first page forgets the old chain but never deletes a broker reply', t => {
  const { raw, put } = fixture(t), account_number = MAIN;
  put('main-all-orders.json', orders([order('a')], 'c2'), { account_number }, 90e3);
  put('main-all-orders-page-002.json', orders([order('b')], 'c3'), { account_number, cursor: 'c2' }, 80e3);
  const fresh = put('main-all-orders.json', orders([order('a')]), { account_number }, 10e3);
  assert.deepEqual(fresh.pages, []);
  assert.ok(existsSync(join(raw, 'main-all-orders-page-002.json')));
  assert.equal(readBrokerEvidence(raw, 'main-all-orders.json', Date.now(), true).json, null, 'a leftover page still fails closed');
});

test('earnings and option orders record what was asked', t => {
  const { put, read } = fixture(t), empty = { data: { results: [] } };
  refused(put('apex-earnings.json', empty, { symbols: ['AAA'], days: 7 }), /14 days/);
  refused(put('apex-earnings.json', empty, { symbols: ['AAA'], days: 14, filter: 'high_market_cap' }), /14 days/);
  put('apex-earnings.json', empty, { symbols: ['AAA'], days: 14 });
  assert.deepEqual(JSON.parse(read('apex-earnings.json')), { request: { symbols: ['AAA'], days: 14 }, payload: empty });
  // Analyze earnings dates: the printed tickers and start date, 31 days and then 14.
  const first = { symbols: ['AAA', 'BBB'], start_date: '2026-12-28', days: 31 };
  refused(put('analyze-earnings-1.json', empty, { ...first, days: 14 }), /printed tickers, start date and days/);
  refused(put('analyze-earnings-1.json', empty, { symbols: ['AAA'], days: 31 }), /printed tickers, start date and days/);
  refused(put('analyze-earnings-2.json', empty, first), /printed tickers, start date and days/);
  refused(put('analyze-earnings-1.json', empty, { ...first, filter: 'high_market_cap' }), /printed tickers, start date and days/);
  refused(put('analyze-earnings-3.json', empty, first), /unknown raw file name/);
  put('analyze-earnings-1.json', empty, first);
  assert.deepEqual(JSON.parse(read('analyze-earnings-1.json')), { request: first, payload: empty });

  const reply = JSON.stringify({ data: { orders: [optionOrder('$1')] }, guide: GUIDE });
  refused(put('options-orders.json', orders([optionOrder('x')], 'c2'), { account_number: MAIN }), /keep the prior option records and report the gap/);
  refused(put('options-orders.json', reply, { account_number: MAIN, state_group: 'open' }), /filter/);
  put('options-orders.json', reply, { account_number: MAIN, created_at_gte: '2026-12-09' }, 90e3);
  assert.equal(read('options-orders.json'), reply, 'a dated window never claims full history');
  put('options-orders.json', reply, { account_number: MAIN }, 10e3);
  assert.deepEqual(JSON.parse(read('options-orders.json')), { fullHistory: true, ...JSON.parse(reply) });
});

// One realistic reply per broker tool, in the shapes the repo's own tests and live public reads recorded.
const rows = (...results) => ({ data: { results }, guide: GUIDE });
const REPLIES = {
  portfolio: { data: { cash: '10', total_value: '30', equity_value: '20', options_value: '0', buying_power: { buying_power: '5' } } },
  positions: positions(['AAA', '1']),
  trades: { data: { account_number: MAIN, span: '3month', trades: [{ id: 't', symbol: 'AAA', side: 'sell', realized_gain: '-4', timestamp: at }], next_cursor: '' } },
  openOrders: orders([order('a', 'confirmed')]), filledOrders: orders([order('a')]),
  quotes: quotes('AAA'), index: { data: { quotes: [{ instrument_id: 'i', symbol: 'VIX', value: '15.87' }] } },
  daily: bars('day', 'AAA'), monthly: bars('month', 'AAA'),
  fundamentals: rows({ symbol: 'AAA', open: '1', volume: '2', market_cap: '9', pe_ratio: '8', high_52_weeks: '7', sector: 'Technology' }),
  rsi: rows({ symbol: 'AAA', interval: 'day', indicators: [{ type: 'rsi', series: [] }] }),
  tradability: rows({ symbol: 'AAA', state: 'active', tradeable: true, account_type_tradabilities: [] }),
  earnings: rows({ symbol: 'AAA', year: 2027, quarter: 1, eps: { estimate: '1.00', actual: null }, report: { date: '2026-12-28', timing: 'pm' } }),
  realized: { data: { window: 'w', data_points: [{ realized_gain: null, number_of_trades: 1 }], total_returns: '5' } },
  popular: { data: { items: [{ symbol: 'AAA', name: 'Aaa Inc' }] } },
  optionOrders: orders([optionOrder('o')]),
  // The real row was never seen here. Assume the worst: it may carry a symbol like a stock row does.
  optionPositions: { data: { positions: [{ option_id: 'c1', chain_symbol: 'AAA', symbol: 'AAA', quantity: '1', type: 'short' }] } },
  optionQuotes: { data: { results: [{ quote: { instrument_id: 'c1', mark_price: '1' }, close: {} }] } },
  scan: { data: { result: { results: [{ ticker: 'AAA', columns: { Last: '1', RSI: '30' } }] } } },
};

test('each raw file accepts its own tool and refuses every other', t => {
  const { save, run } = fixture(t), filled = { account_number: MAIN, states: ['filled'], created_at_gte: '2026-12-09' };
  const files = { 'portfolio.json': ['portfolio'], 'positions.json': ['positions'], 'main-trades.json': ['trades'], 'main-open-orders.json': ['openOrders'],
    'main-orders-incremental.json': ['filledOrders'], 'main-all-orders.json': ['openOrders', 'filledOrders'], 'quotes.json': ['quotes'], 'quotes-bench-1.json': ['quotes'],
    'quotes-picks.json': ['quotes'], 'index-quotes.json': ['index'], 'hist-day-spy-1.json': ['daily'], 'hist-month-1.json': ['monthly'],
    'holdings-fund-1.json': ['fundamentals'], 'picks-fund-1.json': ['fundamentals'], 'picks-screen-fund-1.json': ['fundamentals'], 'picks-screen-rsi-1.json': ['rsi'],
    'apex-tradability.json': ['tradability'], 'apex-earnings.json': ['earnings'], 'analyze-earnings-1.json': ['earnings'], 'realized-main.json': ['realized'], 'popular.json': ['popular'],
    'options-orders.json': ['optionOrders'], 'options-positions.json': ['optionPositions'], 'option-pos-quotes.json': ['optionQuotes'], 'scan.json': ['scan'] };
  const request = { 'main-orders-incremental.json': filled, 'main-all-orders.json': { account_number: MAIN }, 'options-orders.json': { account_number: MAIN },
    'apex-earnings.json': { symbols: ['AAA'], days: 14 }, 'analyze-earnings-1.json': { symbols: ['AAA'], start_date: '2026-12-28', days: 31 } };
  let age = 500e3;
  for (const [file, own] of Object.entries(files)) {
    const accepted = Object.keys(REPLIES).filter(kind => run([file, save(REPLIES[kind], age -= 100), JSON.stringify(request[file] ?? {})].join(' ')).placed.length);
    assert.deepEqual(accepted, own, file);
  }
});

test('realized replies belong to their own book', t => {
  const { put } = fixture(t);
  assert.equal(put('realized-agentic.json', REPLIES.realized, { account_number: AGENTIC }, 90e3).placed.length, 1);
  refused(put('realized-agentic.json', REPLIES.realized, { account_number: 'PF_ACCOUNT' }), /PF_ACCOUNT is the main account/);
  refused(put('realized-agentic.json', REPLIES.realized, { account_number: MAIN }), /request names another account/);
  refused(put('realized-main.json', REPLIES.realized, { account_number: AGENTIC }), /request names another account/);
  assert.equal(put('realized-main.json', REPLIES.realized, { account_number: 'PF_ACCOUNT' }).placed.length, 1);
});

test('a reply naming the other account is refused wherever it says so', t => {
  const { raw, put } = fixture(t), other = { account_number: AGENTIC }, data = (kind, extra) => ({ data: { ...REPLIES[kind].data, ...extra } });
  const wrapped = { content: [{ type: 'text', text: JSON.stringify(data('portfolio', other)) }] };
  for (const [file, reply, request] of [['portfolio.json', data('portfolio', other)], ['portfolio.json', wrapped], ['portfolio.json', { ...REPLIES.portfolio, accountNumber: AGENTIC }],
    ['agentic-portfolio.json', data('portfolio', { account_number: MAIN })], ['positions.json', { data: { positions: [{ symbol: 'AAA', quantity: '1', ...other }] } }],
    ['agentic-positions.json', data('positions', { accountNumber: MAIN })], ['main-open-orders.json', orders([{ ...order('a', 'confirmed'), ...other }])],
    ['main-all-orders.json', orders([{ ...order('a'), executions: [{ quantity: '1', ...other }] }]), { account_number: MAIN }],
    ['realized-main.json', data('realized', other)], ['realized-agentic.json', data('realized', { account_number: '…0741' })],
    ['options-orders.json', orders([{ ...optionOrder('o'), ...other }]), { account_number: MAIN }], ['options-positions.json', data('optionPositions', other)],
    ['apex-tradability.json', data('tradability', other)]]) refused(put(file, reply, request), /reply names another account/);
  assert.deepEqual(readdirSync(raw), ['refresh-start-private.json']);
  // The right account passes, in full or masked, and an empty field names nobody.
  assert.equal(put('realized-main.json', data('realized', { account_number: '…0741' })).placed.length, 1);
  assert.equal(put('agentic-positions.json', data('positions', other)).placed.length, 1);
  assert.equal(put('options-positions.json', data('optionPositions', { account_number: '' })).placed.length, 1);
});

test('the save option is never recorded as part of the request', t => {
  const { raw, put, read } = fixture(t), saved = { _save_result_to_file: true }, old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => { if (old == null) delete process.env.PF_ACCOUNT; else process.env.PF_ACCOUNT = old; });
  const account_number = 'PF_ACCOUNT';
  put('main-all-orders.json', orders([order('a')], 'c2'), { account_number, ...saved });
  put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2', ...saved });
  assert.equal(readBrokerEvidence(raw, 'main-all-orders.json', Date.now(), true).json?.payload.data.orders.length, 2);
  put('main-orders-incremental.json', orders([order('a')]), { account_number, states: ['filled'], created_at_gte: '2026-12-09', ...saved });
  put('apex-earnings.json', REPLIES.earnings, { symbols: ['AAA'], days: 14, ...saved });
  put('options-orders.json', REPLIES.optionOrders, { account_number, created_at_gte: '2026-12-09', ...saved });
  const page = positions(['AAA', '1']);
  page.data.next = 'c2';
  put('positions.json', page);
  put('positions-page-002.json', positions(['BBB', '2']), { account_number, cursor: 'c2', ...saved });
  assert.equal(readPositionEvidence(raw, 'positions.json').json.data.positions.length, 2);
  for (const f of ['main-all-orders.json', 'main-all-orders-page-002.json', 'main-orders-incremental.json', 'apex-earnings.json', 'options-orders.json', 'positions-page-002.json'])
    assert.doesNotMatch(read(f), /_save_result_to_file/, f);
});

test('planned files that never arrived are named', t => {
  const { raw, put } = fixture(t), files = { 'hist-day-tail-1.json': { symbols: ['AAA'] }, 'hist-day-tail-2.json': { symbols: ['BBB'] }, 'quotes-bench-1.json': { symbols: ['AAA'] } };
  writeFileSync(join(raw, HIST_PLAN), JSON.stringify({ files }));
  assert.deepEqual(put('hist-day-tail-1.json', bars('day', 'AAA')).absent, ['hist-day-tail-2.json', 'quotes-bench-1.json']);
  assert.deepEqual(put('quotes-bench-1.json', quotes('AAA')).absent, ['hist-day-tail-2.json']);
  assert.deepEqual(put('hist-day-tail-2.json', bars('day', 'BBB')).absent, []);
});

test('broker text that is not a ticker is never echoed', t => {
  const { put } = fixture(t), reply = quotes('AAA');
  reply.data.not_found = ['900000741', 'GONE', '<SECRET TEXT>', 'BRK.B'];
  assert.deepEqual(put('quotes.json', reply).placed[0].gaps, ['an unreadable name', 'GONE', 'BRK-B']);
});

test('one refresh reads one session folder', t => {
  const { root, run, put, save } = fixture(t), path = join(root, 'elsewhere', 'toolu_x.txt');
  mkdirSync(join(root, 'elsewhere'));
  writeFileSync(path, readFileSync(save(quotes('SPY'))));
  utimesSync(path, (now - 1000) / 1000, (now - 1000) / 1000);
  assert.equal(put('quotes.json', quotes('SPY')).placed.length, 1);
  refused(run('quotes-picks.json ' + path), /saved by another session/);
});

test('the runbook and the intake name the same broker files', () => {
  const doc = readFileSync(new URL('./PRODUCER.md', import.meta.url), 'utf8');
  assert.match(doc, /\(5\) The final reads and VIX\./);
  assert.match(doc, /Never join pages by hand/);
  assert.match(doc, /replies are saved in another folder or\s+the script is denied/);
  const named = [...doc.matchAll(/`([a-z][a-z-]*(?:-(?:<n>|N|\d+))?\.json)`/g)].map(m => m[1].replace(/<n>|N/, '1'));
  // Written by code or by hand from several replies. None of these is one saved broker reply.
  const other = new Set(['option-quotes.json', 'apex-checks.json', 'score-close-private.json', 'refresh-start-private.json', 'refresh-plan-private.json',
    'refresh-observed-private.json', 'next-page-private.json', 'apex-served-private.json', 'apex-review-private.json', 'apex-readback-private.json',
    'agentic-target.json', 'agentic-triggers.json', 'alerts.json', 'data.json', 'main-orders.json']);
  const broker = [...new Set(named)].filter(f => !other.has(f));
  assert.ok(broker.length > 30, String(broker.length));
  for (const f of broker) assert.ok(kindOf(f), f);
  for (const f of other) assert.throws(() => kindOf(f), /unknown raw file name/, f);
});

test('the command reports files and fixed reasons only', t => {
  const top = mkdtempSync(join(tmpdir(), 'raw-intake-cli-')), source = fileURLToPath(new URL('./', import.meta.url));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  mkdirSync(join(top, 'raw'));
  for (const f of ['raw-intake.mjs', 'picks.mjs']) copyFileSync(join(source, f), join(top, f));
  const cli = input => spawnSync(process.execPath, [join(top, 'raw-intake.mjs')], { input, encoding: 'utf8' });
  const none = cli('quotes.json /tmp/claude-tool-results/s/x.txt');
  assert.equal(none.status, 1);
  assert.match(none.stdout, /REFUSED all — no authorized refresh/);
  writeFileSync(join(top, 'raw', 'refresh-start-private.json'), '{}');
  const bad = cli('quotes.json /tmp/claude-tool-results/s/SECRET.txt\nmain-all-orders.json /etc/SECRET {"account_number":"SECRET"}\nSECRET NAME\nscan.json /tmp/claude-tool-results/s/x.txt {SECRET');
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stdout + bad.stderr, /SECRET/);
  assert.match(bad.stdout, /0 placed, 4 refused\. .*correct that line\. Otherwise fetch it once more, then name it/);
  assert.match(bad.stdout, /REFUSED main-all-orders\.json — saved in another folder: use the fallback in PRODUCER\.md step 1/);
  assert.equal(cli('').status, 1);
  // Input that arrives late, as from a slow pipe, is still read.
  const late = spawnSync('sh', ['-c', '(sleep 0.4; echo "quotes.json /tmp/claude-tool-results/s/x.txt") | "$0" "$1"', process.execPath, join(top, 'raw-intake.mjs')], { encoding: 'utf8' });
  assert.match(late.stdout, /0 placed, 1 refused/);
  writeFileSync(join(top, 'raw', HIST_PLAN), JSON.stringify({ files: Object.fromEntries(Array.from({ length: 14 }, (_, i) => ['hist-day-tail-' + (i + 1) + '.json', {}])) }));
  assert.match(cli('').stdout, /PLANNED, NOT PLACED: hist-day-tail-1\.json, .*hist-day-tail-12\.json and 2 more/);
  rmSync(join(top, 'raw', HIST_PLAN));
  assert.deepEqual(readdirSync(join(top, 'raw')), ['refresh-start-private.json']);
});
