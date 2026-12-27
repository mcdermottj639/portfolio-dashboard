// Real CLI + encrypted synthetic history + a temporary local-only Git origin.
// No production credentials, repo writes, remote calls or broker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { encryptEnvelope } from './emit.mjs';

const monday = '2026-12-07T08:35:00-05:00';
const prior = { generatedAt: monday, refreshInputs: {}, picks: { ts: '2026-12-07' }, notes: 'SECRET' };
const scan = { asOf: '2026-12-07T07:13:00-05:00', rulesVersion: 'v2.8', targets: {}, top5: [] };
const seal = async (snapshot, zip) => JSON.stringify(await encryptEnvelope(JSON.stringify(snapshot), 'fixture', { zip }));

async function setup(t, snapshot = prior, publicData = '{}', zip = false) {
  const tmp = mkdtempSync(join(tmpdir(), 'refresh-start-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const remote = join(tmp, 'remote.git'), root = join(tmp, 'checkout');
  const env = { PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, args, input) => execFileSync('git', args, { cwd, env, input, encoding: 'utf8', stdio: 'pipe' }).trim();
  git(tmp, ['init', '--bare', '--initial-branch=main', remote]);
  const blob = git(remote, ['hash-object', '-w', '--stdin'], await seal(snapshot, zip));
  const tree = git(remote, ['mktree'], '100644 blob ' + blob + '\tdata.json\n');
  function advance(message) {
    const commit = git(remote, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit-tree', tree, '-m', message]);
    git(remote, ['update-ref', 'refs/heads/main', commit]);
    return commit;
  }
  const head = advance('original');
  git(tmp, ['clone', '--local', remote, root]);
  for (const folder of ['producer', 'ui']) {
    const source = fileURLToPath(new URL('../' + folder + '/', import.meta.url));
    mkdirSync(join(root, folder));
    for (const file of readdirSync(source)) {
      if (/\.[cm]?js$/.test(file) && !file.includes('.test.')) copyFileSync(join(source, file), join(root, folder, file));
    }
  }
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data', 'apex-targets.json'), publicData);
  const raw = join(root, 'producer', 'raw');
  const marker = join(raw, 'refresh-start-private.json');
  const run = (now = monday, pass = 'fixture') => spawnSync(process.execPath, ['--input-type=module', '-e', `
    globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${JSON.stringify(now)}])); }
    };
    await import('./producer/preflight.mjs');
  `], { cwd: root, encoding: 'utf8', env: { ...env, PF_PASSPHRASE: pass } });
  return { root, remote, marker, raw, head, blob, advance, run };
}

function check(r, mode, code) {
  assert.equal(r.status, code, r.stderr + r.stdout);
  assert.equal(r.stdout.split('\n')[0], 'PREFLIGHT ' + mode);
  assert.doesNotMatch(r.stdout + r.stderr, /SECRET|Alpha Vantage|FMP|Gmail|payout emails/i);
  if (!mode.startsWith('FETCH')) assert.doesNotMatch(r.stdout, /PREFLIGHT ALSO|FETCH_ALL|FETCH_LIGHT|APEX-DELIVERY/);
}

test('preflight keeps the first line, modes, safe public recovery and core work in either FETCH mode', async t => {
  const previous = { ...scan, asOf: '2026-11-30T08:20:00-05:00' };
  for (const [snapshot, file, mode, code, recovery] of [
    [null, '{broken SECRET', 'FETCH_ALL', 0, true],
    [prior, JSON.stringify(previous), 'FETCH_LIGHT', 11, true],
    [prior, JSON.stringify(scan), 'FETCH_LIGHT', 11, false],
  ]) {
    const f = await setup(t, snapshot, file);
    const r = f.run();
    check(r, mode, code);
    assert.equal(r.stdout.includes('producer/APEX-DELIVERY.md'), recovery);
    assert.match(r.stdout, /Apex v2.9 only \(data\/apex-live-v29.json\)/);
    assert.match(r.stdout, /Preserve held protection independently\./);
    assert.match(r.stdout, /Robinhood and SEC only/);
    // Earnings dates for the Analyze page are asked for once a day, on the full run only.
    assert.equal(/PREFLIGHT ALSO: Analyze earnings dates .*analyze-earnings-1\.json.*analyze-earnings-2\.json/.test(r.stdout), mode === 'FETCH_ALL');
    assert.match(r.stdout, /option order history and live single-leg quotes/);
    assert.match(r.stdout, /Never retype a saved reply: .*raw-intake\.mjs\. Write only a short reply that stays inline/);
    const tradeLines = r.stdout.split('\n').filter(line => line.startsWith('PREFLIGHT ALSO: get_pnl_trade_history'));
    assert.equal(tradeLines.length, 1);
    assert.match(tradeLines[0], /span 3month.*main-trades\.json.*agentic-trades\.json.*next_cursor.*-page-002\.json.*incomplete/);
    const planFile = join(f.raw, 'refresh-plan-private.json');
    const plan = JSON.parse(readFileSync(planFile));
    assert.equal(statSync(planFile).mode & 0o777, 0o600);
    assert.equal(plan.mode, mode);
    assert.deepEqual(plan.tasks.map(t => t.line).filter(Boolean), r.stdout.split('\n').filter(s => s.startsWith('PREFLIGHT ALSO')));
    assert.equal(statSync(f.marker).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(f.marker)), { schema: 1, mode, head: f.head, snapshot: f.blob });
    check(f.run(), 'STOP', 1); // cannot share the first run's private workspace
  }
});

test('a snapshot in the smaller form starts the same refresh, and a wrong key still stops it', async t => {
  const f = await setup(t, prior, JSON.stringify(scan), true);
  assert.equal(JSON.parse(readFileSync(join(f.root, 'data.json'), 'utf8')).zip, 'gzip');
  check(f.run(monday, 'wrong'), 'STOP', 1);
  check(f.run(), 'FETCH_LIGHT', 11);
});

test('after-close SKIP, holidays and weekends never need a remote or create a marker', async t => {
  const f = await setup(t, { ...prior, generatedAt: '2026-12-07T16:01:00-05:00' });
  rmSync(f.remote, { recursive: true });
  check(f.run('2026-12-07T16:35:00-05:00'), 'SKIP', 10);
  check(f.run('2026-12-12T10:35:00-05:00', ''), 'SKIP', 10);
  check(f.run('2026-12-25T10:35:00-05:00', ''), 'SKIP', 10);
  assert.ok(!existsSync(f.raw));
});

test('a stale tracking ref, even with the same snapshot, stops both modes before any instructions', async t => {
  for (const snapshot of [prior, { ...prior, generatedAt: '2026-12-04T16:01:00-05:00' }]) {
    const f = await setup(t, snapshot);
    f.advance('new revision');
    const r = f.run();
    check(r, 'STOP', 1);
    assert.match(r.stdout, /differs from current origin\/main/);
    assert.ok(!existsSync(f.raw));
  }
});

test('unavailable remote, wrong key, changed snapshot and prior raw data all stop with no new marker', async t => {
  const f = await setup(t);
  check(f.run(monday, 'wrong'), 'STOP', 1);
  check(f.run('2026-12-04T08:35:00-05:00'), 'STOP', 1); // snapshot from a future session
  const path = join(f.root, 'data.json'), saved = readFileSync(path);
  writeFileSync(path, await seal(prior));
  const changed = f.run();
  check(changed, 'STOP', 1);
  assert.match(changed.stdout, /snapshot differs/);
  writeFileSync(path, saved);
  mkdirSync(f.raw);
  writeFileSync(join(f.raw, 'SECRET.json'), '{}');
  check(f.run(), 'STOP', 1);
  assert.deepEqual(readdirSync(f.raw), ['SECRET.json']);
  rmSync(f.remote, { recursive: true });
  const noRemote = f.run();
  check(noRemote, 'STOP', 1);
  assert.match(noRemote.stdout, /cannot verify origin\/main/);
  assert.ok(!existsSync(f.marker));
});
