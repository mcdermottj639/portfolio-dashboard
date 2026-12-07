import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import monitor from './deploy-health.cjs';

const now = Date.parse('2026-12-07T20:00:00Z');
const blob = 'a'.repeat(40), previous = 'b'.repeat(40);
const input = {committed: blob, live: blob, commitAge: '30', now};
const built = {status: 'built', updated_at: new Date(now - 120000).toISOString()};
const pending = {status: 'building', updated_at: new Date(now - 120000).toISOString()};
const stale = {status: 'building', updated_at: new Date(now - 16 * 60000).toISOString()};
const evaluate = change => monitor.inspect({...input, build: built, ...change});

test('recovery requires verified equal blobs and a completed Pages build', () => {
  assert.equal(evaluate({}).state, 'healthy');
  for (const live of ['fetch-failed', '', undefined, 'not-a-blob'])
    assert.equal(evaluate({live}).state, 'unknown');
  for (const committed of ['', undefined, 'not-a-blob'])
    assert.equal(evaluate({committed}).state, 'unknown');
  for (const build of [null, {}, pending, {status: 'queued'}, {status: 'unknown'}])
    assert.equal(evaluate({build}).state, 'unknown');
  assert.equal(evaluate({committed: '', live: ''}).state, 'unknown');
  for (const commitAge of [undefined, null, '', -1, Infinity, NaN, 'bad'])
    assert.equal(evaluate({commitAge}).state, 'unknown');
  for (const updated_at of [undefined, 'invalid', 0, 1, '1', '2026-02-30T12:00:00Z', new Date(now + 60000).toISOString()])
    assert.equal(evaluate({build: {...built, updated_at}}).state, 'unknown');
  for (const clock of [null, 'bad', NaN, Infinity, -1])
    assert.equal(evaluate({now: clock}).state, 'unknown');
  assert.equal(evaluate({now: -1, build: {...built, updated_at: '1969-12-31T23:59:00Z'}}).state, 'unknown');
  assert.equal(evaluate({build: {...built, updated_at: '2026-12-07T19:58:00Z'}}).state, 'healthy');
});

test('mismatch during grace or with invalid age is unknown; overdue mismatch is unhealthy', () => {
  for (const commitAge of ['0', '15', '', undefined, null, -1, 'bad', '15minutes'])
    assert.equal(evaluate({live: previous, commitAge}).state, 'unknown');
  assert.equal(evaluate({live: previous, commitAge: '16'}).state, 'unhealthy');
  assert.equal(evaluate({live: previous, build: null}).state, 'unhealthy');
});

test('build errors and stalled builds remain independent failure signals', () => {
  for (const build of [{status: 'errored'}, stale]) {
    assert.equal(evaluate({build}).state, 'unhealthy');
    assert.equal(evaluate({build, live: 'fetch-failed'}).state, 'unhealthy');
  }
  for (const updated_at of [undefined, 'invalid', new Date(now + 60000).toISOString()])
    assert.equal(evaluate({build: {status: 'building', updated_at}}).state, 'unknown');
});

function fixture({build = built, existing = true, failBuild = false, failRetry = false} = {}) {
  const calls = [], info = [], warnings = [];
  const issue = {number: 7, title: '⚠️ Dashboard deploy is stale — Pages is serving an old data.json'};
  const github = {rest: {
    repos: {
      getLatestPagesBuild: async () => { if (failBuild) throw new Error('synthetic read failure'); return {data: build}; },
      requestPagesBuild: async args => { calls.push(['retry', args]); if (failRetry) throw new Error('synthetic retry failure'); }
    },
    issues: {
      listForRepo: async () => ({data: existing ? [issue] : []}),
      createComment: async args => calls.push(['comment', args]),
      update: async args => calls.push(['update', args]),
      create: async args => {calls.push(['create', args]); return {data: {number: 9}};}
    }
  }};
  return {calls, info, warnings, ctx: {github, context: {repo: {owner: 'example', repo: 'synthetic'}},
    core: {info: text => info.push(text), warning: text => warnings.push(text)}}};
}

test('failed live reads, failed build reads and grace mismatches leave alerts untouched', async () => {
  for (const scenario of [
    {change: {live: 'fetch-failed'}},
    {options: {failBuild: true}},
    {options: {build: pending}},
    {change: {live: previous, commitAge: '5'}}
  ]) {
    for (const existing of [false, true]) {
      const f = fixture({...scenario.options, existing});
      const result = await monitor.run(f.ctx, {...input, ...scenario.change});
      assert.equal(result.state, 'unknown');
      assert.deepEqual(f.calls, []);
      assert.equal(f.info.length, 0);
      assert.match(f.warnings.join(), /verification unknown/);
    }
  }
});

test('only verified recovery comments and closes an existing alert', async () => {
  const f = fixture();
  assert.equal((await monitor.run(f.ctx, input)).state, 'healthy');
  assert.deepEqual(f.calls.map(call => call[0]), ['comment', 'update']);
  assert.match(f.calls[0][1].body, /matches the checked-out main snapshot/);
  assert.equal(f.calls[1][1].state, 'closed');
  const clean = fixture({existing: false});
  await monitor.run(clean.ctx, input);
  assert.deepEqual(clean.calls, []);
});

test('independent proven failures still retry and open or update the same incident', async () => {
  for (const scenario of [
    {options: {build: {status: 'errored'}}, change: {live: 'fetch-failed'}},
    {options: {build: stale}},
    {options: {failBuild: true}, change: {live: previous}}
  ]) {
    for (const existing of [false, true]) {
      const f = fixture({...scenario.options, existing});
      assert.equal((await monitor.run(f.ctx, {...input, ...scenario.change})).state, 'unhealthy');
      assert.deepEqual(f.calls.map(call => call[0]), ['retry', existing ? 'comment' : 'create']);
      assert.doesNotMatch(f.calls[1][1].body, /Recovered/);
    }
  }
});

test('failed retry still records the proven incident without claiming recovery', async () => {
  const f = fixture({failRetry: true});
  await monitor.run(f.ctx, {...input, live: previous});
  assert.deepEqual(f.calls.map(call => call[0]), ['retry', 'comment']);
  assert.match(f.calls[1][1].body, /FAILED \(Pages build request unavailable or rejected\)/);
  assert.doesNotMatch(f.calls[1][1].body, /synthetic retry failure/);
});

test('public diagnostics contain only validated metadata and fixed failure labels', async () => {
  const f = fixture({build: {status: 'errored', error: {message: 'PRIVATE_BUILD_PAYLOAD'}}, failRetry: true});
  await monitor.run(f.ctx, {committed: 'PRIVATE_COMMIT_PAYLOAD', live: 'PRIVATE_LIVE_PAYLOAD', commitAge: 'PRIVATE_AGE_PAYLOAD', now});
  const output = JSON.stringify([f.calls, f.info, f.warnings]);
  assert.doesNotMatch(output, /PRIVATE_|synthetic retry failure/);
  assert.match(f.calls[1][1].body, /unavailable/);
});

test('scheduled workflow uses the tested monitor with the observed inputs', async () => {
  const workflow = readFileSync(new URL('../.github/workflows/freshness.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const deploy = workflow.split('  deploy-health:')[1].split('  apex-publication:')[0];
  const script = deploy.split('          script: |\n')[1].split('\n').map(line => line.replace(/^            /, '')).join('\n');
  let args;
  const execute = new (Object.getPrototypeOf(async function() {}).constructor)('require', 'process', 'github', 'context', 'core', script);
  const env = {COMMITTED: blob, LIVE: previous, COMMIT_AGE: '5'};
  await execute(path => {
    assert.equal(path, '/synthetic/producer/deploy-health.cjs');
    return {run: async (...values) => {args = values;}};
  }, {cwd: () => '/synthetic', env}, 'github', 'context', 'core');
  assert.deepEqual(args, [{github: 'github', context: 'context', core: 'core'},
    {committed: blob, live: previous, commitAge: '5'}]);
});
