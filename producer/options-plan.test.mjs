import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { encryptEnvelope } from './emit.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'options-plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const raw = join(root, 'producer', 'raw');
  mkdirSync(raw, { recursive: true });
  for (const name of ['options-plan', 'options-build', 'options', 'fetchgate', 'emit',
    'option-history', 'option-guardrail', 'optvol', 'pickgrade', 'broker-pages', 'realizedpnl',
    'refresh-inputs', 'histbars']) {
    copyFileSync(new URL(`./${name}.mjs`, import.meta.url), join(root, 'producer', `${name}.mjs`));
  }
  const pass = 'synthetic-only';
  const write = (file, data) => writeFileSync(join(raw, file), JSON.stringify(data));
  const run = (name, key = pass) => {
    const result = spawnSync(process.execPath, [`producer/${name}.mjs`], {
      cwd: root, encoding: 'utf8', env: { PF_PASSPHRASE: key }
    });
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  const read = file => JSON.parse(readFileSync(join(raw, file), 'utf8'));
  return { root, raw, pass, write, read, run };
}

test('light option planning quotes exactly the carried single legs without enabling watchlist sync', async t => {
  const { root, raw, pass, write, read, run } = fixture(t);
  const candidates = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'].map(ticker => ({ ticker, price: 50 }));
  const prior = { picks: { candidates }, unrelated: 'private-test-value' };
  writeFileSync(join(root, 'data.json'), JSON.stringify(await encryptEnvelope(JSON.stringify(prior), pass)));
  // A covered position on page two must reach both planning and the build.
  const account_number = '900000741';
  write('positions.json', { account_number, positions: [], next_cursor: 'next' });
  write('positions-page-002.json', { request: { account_number, cursor: 'next' },
    payload: { positions: [{ symbol: 'HHH', quantity: '100' }] } });
  write('quotes.json', { results: [{ symbol: 'HHH', last_trade_price: '100' }] });
  const plan = run('options-plan');
  assert.doesNotMatch(plan.stdout + plan.stderr, /private-test-value|synthetic-only/);
  assert.doesNotMatch(plan.stdout, /OWN CONTRACTS/); // nothing open, nothing to price
  const legs = [...plan.stdout.matchAll(/^  (\w+)  (call|put)  exp /gm)].map(([, symbol, type]) => [symbol, type]);
  assert.deepEqual(legs, [['AAA', 'call'], ['BBB', 'call'], ['CCC', 'call'],
    ['HHH', 'call'], ['DDD', 'put'], ['EEE', 'put']]);
  // Resolve the planned expiry and a concrete strike. A mark alone does not price an identified call.
  const expiration = plan.stdout.match(/HHH  call  exp (\d{4}-\d{2}-\d{2})/)[1];
  const quotes = legs.map(([underlying]) => ({ underlying, optionId: 'test-' + underlying,
    expiration, strike: underlying === 'HHH' ? 110 : 50, mark: 2 }));
  write('option-quotes.json', quotes);
  run('options-build');
  const { ideas } = read('options.json');
  assert.deepEqual(ideas.ideas.filter(i => i.live).map(i => [i.underlying, i.optType]), legs);
  assert.equal(existsSync(join(raw, 'picks.json')), false);
  assert.equal(existsSync(join(raw, 'option-watchlist.json')), false);

  write('option-quotes.json', quotes.map(q => q.underlying === 'HHH' ?
    { underlying:q.underlying, optionId:q.optionId, mark:q.mark } : q));
  run('options-build');
  const partial = read('options.json').ideas.ideas.find(i => i.underlying==='HHH' && i.covered);
  assert.equal(partial.live,false);
  assert.equal(partial.quoteIncomplete,true);
  assert.equal(partial.strike,null);
  assert.equal(existsSync(join(raw, 'option-watchlist.json')), false);

  const unavailable = run('options-plan', 'wrong');
  assert.match(unavailable.stderr, /holdings only/);
  assert.match(unavailable.stdout, /HHH  call/);
  assert.doesNotMatch(unavailable.stdout, /AAA/);
  write('picks.json', { candidates: [] });
  assert.match(run('options-plan').stdout, /contracts to price \(1\)/);
  write('picks.json', { candidates: [{ ticker: 'NEW', price: 80 }] });
  const fresh = run('options-plan');
  assert.match(fresh.stdout, /NEW  call/);
  assert.doesNotMatch(fresh.stdout, /AAA/);
});

test('ambiguous contracts stay estimates and never enter the watchlist', t => {
  const { write, read, run } = fixture(t);
  const candidates = ['AAA', 'BBB', 'CCC', 'DDD'].map(ticker => ({ ticker, price: 50 }));
  write('picks.json', { candidates });
  const held = ['AAA', 'DDD'];
  write('positions.json', { positions: held.map(symbol => ({ symbol, quantity: '100' })) });
  write('quotes.json', { results: held.map(symbol => ({ symbol, last_trade_price: '50' })) });
  // AAA is both a long and a covered call. DDD is a put and a covered call.
  // BBB has one target but two conflicting quotes. CCC is unambiguous.
  const quotes = ['AAA', 'BBB', 'BBB', 'CCC', 'DDD', 'DDD']
    .map((underlying, i) => ({ underlying, optionId: 'id-' + i, strike: 45 + i, mark: i + 1 }));
  for (const rows of [quotes, [...quotes].reverse()]) {
    write('option-quotes.json', rows);
    run('options-build');
    const single = read('options.json').ideas.ideas.filter(i => !i.legs);
    assert.equal(single.length, 6);
    assert.deepEqual(single.filter(i => i.live).map(i => i.underlying), ['CCC']);
    assert.deepEqual(read('option-watchlist.json').optionIds, ['id-3']);
  }
  const plan = run('options-plan');
  assert.match(plan.stdout, /contracts to price \(2\)/);
  assert.doesNotMatch(plan.stdout, /^  (AAA|DDD)  /m);
});

test('the plan prints one quote call for every open contract and working leg', t => {
  const { write, run } = fixture(t);
  const leg = (option_id, side = 'sell') => ({ option_id, side, option_type: 'call' });
  write('options-positions.json', { data: { positions: [{ option_id: 'open-1', quantity: '2.0000', chain_symbol: 'HHH', option_type: 'call' },
    { option_id: 'closed', quantity: '0.0000', chain_symbol: 'HHH' }, { option_id: 'open-2', quantity: '-1', chain_symbol: 'JJJ', option_type: 'put' }] } });
  write('options-orders.json', { data: { orders: [{ id: 'a', state: 'confirmed', quantity: '1', chain_symbol: 'HHH', legs: [leg('work-1'), leg('open-1', 'buy')] },
    { id: 'b', state: 'partially_filled', quantity: '1', chain_symbol: 'HHH', legs: [leg('work-2')] },
    { id: 'c', state: 'filled', quantity: '1', chain_symbol: 'HHH', legs: [leg('done')] }] } });
  const { stdout } = run('options-plan');
  const [, args] = /^OWN CONTRACTS \(required, one call\): get_option_quotes (\{.*\}) → producer\/raw\/option-pos-quotes\.json$/m.exec(stdout);
  assert.deepEqual(JSON.parse(args), { instrument_ids: ['open-1', 'open-2', 'work-1', 'work-2'], _save_result_to_file: true });
  assert.doesNotMatch(stdout, /without an instrument ID/);
  write('options-positions.json', { data: { positions: [{ quantity: '2', chain_symbol: 'HHH' }] } });
  assert.match(run('options-plan').stdout, /OWN CONTRACTS: 1 without an instrument ID/);
});
