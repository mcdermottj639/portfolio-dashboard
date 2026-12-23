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
  assert.deepEqual(run('popular.json ' + save({ data: { items: [{ symbol: 'AAA' }], next: 'c' } })), { placed: [{ file: 'popular.json', gaps: [], count: undefined }], refused: [], pages: [] });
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
    refused(run('quotes.json ' + path), /exact saved path|regular file|cannot be read/);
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
  assert.equal(run('SECRET-number x').refused[0].file, 'line 1');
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
  refused(put('quotes-bench-1.json', bars('day', 'AAA', 'BRK-B')), /another request/);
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
  refused(put('main-all-orders.json', orders([order('a')])), /exact request/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number: AGENTIC }), /another account/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number, state_group: 'open' }), /no filter/);
  refused(put('main-all-orders.json', orders([order('a')]), { account_number, cursor: 'c' }), /first page/);
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2' }), /page before this one/);
  const first = put('main-all-orders.json', orders([order('a')], 'c2'), { account_number });
  assert.deepEqual(first.pages, ['main-all-orders-page-002.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(raw, 'next-page-private.json'))), { 'main-all-orders-page-002.json': { cursor: 'c2' } });
  assert.equal(evidence('main-all-orders.json').json, null, 'an open chain is never complete');
  refused(put('main-all-orders-page-002.json', orders([order('b')]), { account_number }), /cursor/);
  assert.deepEqual(put('main-all-orders-page-002.json', orders([order('b')]), { account_number, cursor: 'c2' }).pages, []);
  assert.ok(!existsSync(join(raw, 'next-page-private.json')));
  assert.deepEqual(evidence('main-all-orders.json').json.payload.data.orders.map(o => o.id), ['a', 'b']);
  assert.equal(JSON.parse(readFileSync(join(raw, 'main-all-orders.json'))).request.account_number, MAIN);

  const filled = { account_number, states: ['filled'], created_at_gte: '2026-12-09' };
  refused(put('main-orders-incremental.json', orders([order('a')]), { ...filled, states: ['filled', 'cancelled'] }), /filled orders/);
  refused(put('main-orders-incremental.json', orders([order('a')]), { ...filled, created_at_gte: 'yesterday' }), /filled orders/);
  refused(put('main-orders-incremental.json', orders([order('a', 'confirmed')]), filled), /does not match/);
  put('main-orders-incremental.json', orders([order('a')], 'c2'), filled);
  put('main-orders-incremental-page-002.json', orders([order('b')]), { ...filled, cursor: 'c2' });
  const done = evidence('main-orders-incremental.json').json;
  assert.deepEqual([done.mode, done.createdAtGte, done.payload.data.orders.length], ['incremental', '2026-12-09', 2]);

  refused(put('main-open-orders.json', orders([order('a')])), /does not match/);
  assert.equal(put('main-open-orders.json', orders([order('c', 'confirmed')])).placed.length, 1);
  assert.equal(evidence('main-open-orders.json').json.data.orders.length, 1);
});

test('trade and position chains bind the right account', t => {
  const { raw, put } = fixture(t), old = process.env.PF_ACCOUNT;
  process.env.PF_ACCOUNT = MAIN;
  t.after(() => { if (old == null) delete process.env.PF_ACCOUNT; else process.env.PF_ACCOUNT = old; });
  const trade = id => ({ id, symbol: 'AAA', side: 'sell', realized_gain: '-4', timestamp: at });
  const history = (account_number, rows, next_cursor = '') => ({ data: { account_number, span: '3month', trades: rows, next_cursor } });
  refused(put('main-trades.json', history(AGENTIC, [trade('a')])), /does not match/);
  refused(put('agentic-trades.json', history(MAIN, [trade('a')])), /does not match/);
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

  const reply = JSON.stringify({ data: { orders: [{ id: '$1' }] }, guide: GUIDE });
  refused(put('options-orders.json', orders([{ id: 'x' }], 'c2'), { account_number: MAIN }), /join them by hand/);
  refused(put('options-orders.json', reply, { account_number: MAIN, state_group: 'open' }), /filter/);
  put('options-orders.json', reply, { account_number: MAIN, created_at_gte: '2026-12-09' }, 90e3);
  assert.equal(read('options-orders.json'), reply, 'a dated window never claims full history');
  put('options-orders.json', reply, { account_number: MAIN }, 10e3);
  assert.deepEqual(JSON.parse(read('options-orders.json')), { fullHistory: true, ...JSON.parse(reply) });
});

test('the runbook and the intake name the same broker files', () => {
  const doc = readFileSync(new URL('./PRODUCER.md', import.meta.url), 'utf8');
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
  assert.match(bad.stdout, /0 placed, 4 refused/);
  assert.equal(cli('').status, 1);
  assert.deepEqual(readdirSync(join(top, 'raw')), ['refresh-start-private.json']);
});
