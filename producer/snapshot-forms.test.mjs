// data.json has two forms: the encrypted text, and the same text gzipped before it was encrypted (emit.mjs).
// Every script that opens the file must read both and answer the same. Made-up data, a temporary copy, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptEnvelope, encryptEnvelope, snapshotForm } from './emit.mjs';

const producer = dirname(fileURLToPath(import.meta.url)), pass = 'synthetic-forms-test';
const seal = async (data, options) => encryptEnvelope(JSON.stringify(data), pass, options);

test('a snapshot says which form it is in, and any other form is refused by name', async () => {
  const data = { note: 'naïve café 📈 — “quoted”', rows: Array.from({ length: 400 }, (_, i) => ({ i, price: '101.25' })) };
  const text = await seal(data, { zip: false }), zipped = await seal(data, { zip: true });
  assert.deepEqual(Object.keys(text), ['enc', 'v', 'iter', 'salt', 'iv', 'ct']);
  assert.deepEqual(Object.keys(zipped), ['enc', 'v', 'zip', 'iter', 'salt', 'iv', 'ct'], 'one more field, and a higher version');
  assert.deepEqual([snapshotForm(text), snapshotForm(zipped)], ['text', 'gzip']);
  assert.ok(zipped.ct.length * 4 < text.ct.length, `${zipped.ct.length} against ${text.ct.length} characters`);
  for (const envelope of [text, zipped]) {
    assert.deepEqual(await decryptEnvelope(envelope, pass), data);
    await assert.rejects(decryptEnvelope(envelope, 'another passphrase'), { name: 'OperationError' });
  }
  const { zip, ...unmarked } = zipped;
  for (const other of [unmarked, { ...zipped, v: 1 }, { ...zipped, zip: 'br' }, { ...zipped, zip: true }, { ...zipped, v: 3 },
    { ...text, v: 2 }, { ...text, zip: null }, { ...text, enc: 2 }, { ...text, iter: 1 }]) {
    assert.equal(snapshotForm(other), null);
    await assert.rejects(decryptEnvelope(other, pass), /Unsupported snapshot form/);
  }
  assert.deepEqual([null, undefined, [], {}, data].map(snapshotForm), [null, null, null, null, null]);
});

// Freeze the clock outside the scripts: a Tuesday, 10:35 AM in New York, with the market open.
const now = '2026-12-08T10:35:00-05:00';
const clock = `const Real = Date, at = Real.parse('${now}');
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } };`;
const account = { 'portfolio.json': { data: { cash: '10', total_value: '10', equity_value: '0', options_value: '0' } },
  'positions.json': { data: { positions: [] } }, 'agentic-portfolio.json': { data: { cash: '20', buying_power: '20' } },
  'agentic-positions.json': { data: { positions: [] } } };

test('every script that opens the snapshot answers the same for both forms', async t => {
  const root = mkdtempSync(join(tmpdir(), 'snapshot-forms-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(producer, join(root, 'producer'), { recursive: true, filter: path => !/\/(raw|research|price-alerts)$|\.test\.mjs$/.test(path) });
  cpSync(join(producer, '../ui'), join(root, 'ui'), { recursive: true });
  const raw = join(root, 'producer/raw'), snapshot = join(root, 'data.json'), preload = join(root, 'clock.mjs');
  writeFileSync(preload, clock);
  writeFileSync(join(root, 'producer/agentic-pending.json'), '{"status":"done"}');
  const run = (script, args = []) => spawnSync(process.execPath, ['--import', preload, join('producer', script), ...args],
    { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, PF_PASSPHRASE: pass, PF_SAMPLE_AT: '2026-12-08T09:50:00-05:00' } });
  assert.equal(run('make-sample-data.mjs').status, 0);
  const written = JSON.parse(readFileSync(snapshot, 'utf8')), sample = await decryptEnvelope(written, pass);
  assert.equal(snapshotForm(written), 'text', 'nothing writes the smaller form before every phone can read it');
  sample.generatedAt = '2026-12-08T14:50:00.000Z';
  sample.options.incomeHistory = { fullHistoryAt: '2026-12-01T15:00:00.000Z', orders: [] };
  sample.main.orderHistoryRefresh = { lastIncrementalAt: '2026-11-20T15:00:00.000Z' };
  const forms = { text: await seal(sample, { zip: false }), gzip: await seal(sample, { zip: true }) };
  forms.unknown = { ...forms.gzip, zip: 'unknown' };

  // [script, arguments, the file it writes]
  const readers = [['validate.mjs'], ['hist-plan.mjs'], ['option-fetch-plan.mjs'], ['options-plan.mjs'], ['quote-list.mjs'], ['main-order-plan.mjs'],
    ['momentum.mjs', ['--symbols', 'AAPL,MSFT']], ['pickgrade.mjs', ['--symbols']], ['agentic-exec-gate.mjs'],
    ['options-build.mjs', [], 'options.json'], ['build-data.mjs', ['made-up label'], '../../data.json']];
  for (const [script, args, writes] of readers) {
    const seen = {};
    for (const [form, envelope] of Object.entries(forms)) {
      rmSync(raw, { recursive: true, force: true }); mkdirSync(raw, { recursive: true });
      for (const [file, value] of Object.entries(account)) {
        writeFileSync(join(raw, file), JSON.stringify(value)); utimesSync(join(raw, file), new Date(now), new Date(now));
      }
      writeFileSync(snapshot, JSON.stringify(envelope));
      const { status, stdout, stderr } = run(script, args);
      let made = writes && existsSync(join(raw, writes)) ? JSON.parse(readFileSync(join(raw, writes), 'utf8')) : null;
      if (made?.enc) made = await decryptEnvelope(made, pass).catch(() => 'unreadable');
      seen[form] = JSON.stringify({ status, stdout, stderr, made }).replaceAll(root, '');
    }
    assert.equal(seen.gzip, seen.text, script + ' reads both forms alike');
    assert.notEqual(seen.unknown, seen.text, script + ' really opened the file');
  }
});

test('only emit.mjs knows how a snapshot is wrapped', () => {
  const checks = /\b(?:env|envelope|raw|snapshot)\??\.(?:v|iter|zip)\b/;
  const own = readdirSync(producer).filter(file => /\.[cm]?js$/.test(file) && !file.includes('.test.') && checks.test(readFileSync(join(producer, file), 'utf8')));
  assert.deepEqual(own, ['emit.mjs'], 'a script that checks the wrapping itself would turn down the next form');
});
