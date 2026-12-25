// Exercise the real orchestrator, validator and publisher with a synthetic builder
// and a local bare remote. No broker calls, credentials or production publication.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptEnvelope } from './emit.mjs';
import { makeKey, RH } from './key.mjs';
const source = dirname(fileURLToPath(import.meta.url)), passphrase = 'synthetic-run-test';
const replay = { recorded: {
  [makeKey(RH + 'get_portfolio', { account_number: 'ACCT' })]: { structuredContent: { data: { total_value: '10' } } },
  [makeKey(RH + 'get_equity_positions', { account_number: 'ACCT' })]: { structuredContent: { data: { positions: [] } } },
}, quotes: {}, hist: {} };
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
const fixtures = {
  'portfolio.json': {data:{cash:'10', total_value:'10', equity_value:'0', options_value:'0'}},
  'positions.json': {data:{positions:[]}},
  'agentic-portfolio.json': {structuredContent:{data:{cash:'20', buying_power:'20'}}},
  'agentic-positions.json': {content:[{type:'text', text:JSON.stringify({data:{positions:[]}})}]}
};
async function scenario({ pass = passphrase, valid = true, missing, staleHead, badOutput, fast, denied, widget, noPush, picksMode, zip = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'run-regression-'));
  try {
    const producer = join(root, 'producer'), remote = join(root, 'remote.git');
    mkdirSync(join(producer, 'raw'), { recursive: true });
    for (const file of ['run.mjs', 'refresh-plan.mjs', 'broker-pages.mjs', 'picks.mjs', 'refresh-accounts.mjs', 'snapshot-publish.mjs', 'snapshot-label.mjs', 'market.mjs', 'emit.mjs', 'validate.mjs', 'key.mjs', 'preflight-directives.mjs', 'perf-public.mjs', 'maindecisions.mjs', 'equityseries.mjs', 'realizedpnl.mjs', 'option-history.mjs']) copyFileSync(join(source, file), join(producer, file));
    const raw = join(producer, 'raw');
    for (const f of ['av-fetch.mjs', 'extfund-fetch.mjs', 'flow-fetch.mjs']) {
      writeFileSync(join(producer, f), "import {writeFileSync} from 'node:fs'; writeFileSync('forbidden-call', 'called')");
    }
    writeFileSync(join(producer, 'picks-build.mjs'), `
      import { writeFileSync } from 'node:fs';
      console.error('SECRET_CHILD');
      if (${picksMode === 'failed'}) writeFileSync('producer/raw/picks.json', '{"partial":true}');
      if (${picksMode === 'malformed'}) writeFileSync('producer/raw/picks.json', '{"candidates":[],"picks":[]}');
      else if (${picksMode === 'empty'}) writeFileSync('producer/raw/picks.json', JSON.stringify({
        ts: new Date().toISOString().slice(0, 10), candidates: [], picks: []
      }));
      else throw Error('${denied?'permission denied':'optional gap'}');
    `);
    writeFileSync(join(root, '.gitignore'), 'remote.git/\nproducer/raw/\n');
    writeFileSync(join(producer, 'build-data.mjs'), `
      import { emit } from './emit.mjs';
      import { buildPerfPublic } from './perf-public.mjs';
      import { writeFileSync, readFileSync, existsSync } from 'node:fs';
      if(process.env.ALPHAVANTAGE_KEY || process.env.FINNHUB_KEY || process.env.FMP_KEY) process.exit(1);
      console.log('SECRET_CHILD'); console.warn('SECRET_CHILD');
      const generatedAt = new Date().toISOString();
      const built = { ...${JSON.stringify(valid ? replay : { recorded: {} })}, generatedAt,
        refreshInputs:{status:'partial', missing:['options: SECRET_CHILD']},
        main:{cash:10, equity:10, positions:[], positionsCarried:false, asOf:generatedAt},
        agentic:{cash:${badOutput ? 99 : 20}, equity:20, buyingPower:20, positions:[], asOf:generatedAt,
          lossCoverage:{main:${!!fast},agentic:${!fast}}} };
      if (existsSync('producer/raw/picks.json')) {
        if (${picksMode !== 'empty'}) process.exit(1);
        built.picks = JSON.parse(readFileSync('producer/raw/picks.json'));
      }
      await emit(built);
      if (${!!widget}) {
        const doc = buildPerfPublic(built);
        if (${widget === 'stale'}) doc.asOf = '2025-12-15T15:00:00Z';
        if (${widget === 'invalid'}) doc.balance = 'SECRET_CHILD';
        writeFileSync('producer/raw/perf-public.json', JSON.stringify(doc));
      }
    `);
    const prior = JSON.stringify(await encryptEnvelope(JSON.stringify(replay), passphrase, { zip }));
    writeFileSync(join(root, 'data.json'), prior);
    git(root, ['init', '--initial-branch=main']);
    git(root, ['config', 'user.name', 'Synthetic Test']); git(root, ['config', 'user.email', 'test@example.invalid']);
    git(root, ['add', '.']); git(root, ['commit', '-m', 'synthetic fixture']);
    git(root, ['init', '--bare', '--initial-branch=main', remote]);
    git(root, ['remote', 'add', 'origin', remote]); git(root, ['push', 'origin', 'main']);
    const before = git(remote, ['rev-parse', 'main']);
    if (missing !== 'refresh-start-private.json') writeFileSync(join(raw, 'refresh-start-private.json'),
      JSON.stringify({schema:1, head:staleHead ? '0'.repeat(40) : before, snapshot:git(root, ['rev-parse','HEAD:data.json']), mode:'FETCH_LIGHT'}));
    writeFileSync(join(raw, 'scan.json'), '{"results":[]}');
    if (picksMode) writeFileSync(join(raw, 'picks.json'), '{"ts":"2020-01-01","candidates":[],"picks":[]}');
    for (const [file, value] of Object.entries(fixtures)) if (file !== missing) writeFileSync(join(raw, file), JSON.stringify(value));
    const result = spawnSync(process.execPath, [join(producer, 'run.mjs'), 'SECRET_LABEL', ...(fast ? ['--apex-fast'] : []), ...(noPush ? ['--no-push'] : [])],
      { cwd: root, env: { ...process.env, PF_PASSPHRASE: pass, ALPHAVANTAGE_KEY:'stub', FINNHUB_KEY:'stub', FMP_KEY:'stub' }, encoding: 'utf8' });
    assert.doesNotMatch(result.stdout + result.stderr, /SECRET_|portfolio total_value|total P&L|Per-position/);
    assert.throws(() => readFileSync(join(root, 'forbidden-call')), {code:'ENOENT'});
    return { ...result, before, after: git(remote, ['rev-parse', 'main']),
      widgetPublished: git(remote, ['ls-tree', '--name-only', 'main', 'data/perf-public.json']) !== '',
      untouched: readFileSync(join(root, 'data.json'), 'utf8') === prior };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test('orchestrator stops before build when the encryption key is missing', async () => {
  const result = await scenario({ pass: '' });
  assert.notEqual(result.status, 0); assert.equal(result.before, result.after); assert.equal(result.untouched, true);
});
test('orchestrator stops before build when prior history cannot be decrypted', async () => {
  const result = await scenario({ pass: 'wrong' });
  assert.notEqual(result.status, 0); assert.equal(result.before, result.after); assert.equal(result.untouched, true);
});
test('validation failure prevents commit and push', async () => {
  const result = await scenario({ valid: false });
  assert.notEqual(result.status, 0); assert.equal(result.before, result.after);
  assert.match(result.stderr, /validation failed/);
});
test('valid encrypted replay with empty holdings/historicals publishes and verifies', async () => {
  const result = await scenario();
  assert.equal(result.status, 0, result.stderr); assert.notEqual(result.before, result.after);
  assert.match(result.stdout, /PUBLISHED [a-f0-9]+/);
  assert.match(result.stdout, /Daily Picks outcome: picks FAILED/);
  assert.match(result.stdout, /REFRESH_PARTIAL: options/);
  assert.match(result.stdout, /WARNING: incomplete trade history: main-trades\.json/);
  assert.doesNotMatch(result.stdout, /incomplete trade history: agentic-/);
});

test('a prior snapshot in the smaller form publishes the same way', async () => {
  const result = await scenario({ zip: true });
  assert.equal(result.status, 0, result.stderr); assert.notEqual(result.before, result.after);
  assert.match(result.stdout, /PUBLISHED [a-f0-9]+/);
  assert.equal((await scenario({ zip: true, pass: 'wrong' })).untouched, true);
});

test('fast run enforces the same guards and skips optional fetches', async () => {
  const result = await scenario({fast:true});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Daily Picks status: picks date unreadable/);
  assert.doesNotMatch(result.stdout, /picks-build.mjs/);
  assert.match(result.stdout, /WARNING: incomplete trade history: agentic-trades\.json/);
  assert.doesNotMatch(result.stdout, /incomplete trade history: main-/);
});

test('missing, stale or denied input stops before building on both paths', async () => {
  for (const opts of [{missing:'agentic-positions.json'}, {missing:'agentic-portfolio.json',fast:true},
                      {missing:'refresh-start-private.json'}, {staleHead:true}, {denied:true}]) {
    const result = await scenario(opts);
    assert.notEqual(result.status, 0);
    assert.equal(result.before, result.after);
    assert.equal(result.untouched, true);
    assert.match(result.stderr, /NOT_PUBLISHED/);
    assert.ok(result.stderr.includes(opts.missing || (opts.staleHead ? 'revision or snapshot mismatch' : 'access or authentication denied')));
  }
});

test('validator success alone cannot publish a mismatching Agentic book', async () => {
  const result = await scenario({badOutput:true});
  assert.notEqual(result.status, 0);
  assert.equal(result.before, result.after);
  assert.match(result.stderr, /agentic account replay mismatch/);
});


test('local dry run requires no private preflight marker and cannot publish', async () => {
  const result = await scenario({ missing: 'refresh-start-private.json', noPush: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.before, result.after);
  assert.match(result.stdout, /--no-push set/);
});

test('only the widget matching this authenticated snapshot publishes alongside it', async () => {
  for (const widget of ['valid', 'stale', 'invalid']) {
    const result = await scenario({ widget });
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(result.before, result.after);
    assert.equal(result.widgetPublished, widget === 'valid');
    if (widget !== 'valid') assert.match(result.stdout, /perf-public withheld/);
  }
});

test('only validated fresh Picks reach the encrypted builder after a previous output', async () => {
  for (const picksMode of ['failed', 'malformed', 'empty']) {
    const result = await scenario({ picksMode });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, picksMode === 'empty' ? /Daily Picks outcome: picks rebuilt 0\/0/ : /Daily Picks outcome: picks FAILED/);
    assert.match(result.stdout, /Private checklist unavailable/); // unavailable diagnostics cannot block publication
  }
});
