const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const api = import('../scripts/generate-shell.mjs');
const fixture = () => ({
  'index.html': '<!doctype html><link rel="manifest" href="manifest.webmanifest"><link rel="stylesheet" href="ui/a.css?v=1"><script src="ui/a.js?v=1"></script>\n',
  'manifest.webmanifest': JSON.stringify({icons: [{src: 'icons/a.png'}]}),
  'ui/a.css': 'body{color:green}\n', 'ui/a.js': 'window.synthetic=true;\n', 'icons/a.png': Buffer.from([1, 2, 3])
});

test('manifest includes exact local bytes, icons and versioned URLs in deterministic order', async () => {
  const {buildManifest} = await api, files = fixture();
  const read = name => {assert.ok(Object.hasOwn(files, name), name); return Buffer.from(files[name]);};
  const first = buildManifest(read);
  assert.equal(first.assets.length, 5);
  assert.ok(first.assets.some(row => row.url === './ui/a.js?v=1'));
  assert.deepEqual(first, buildManifest(read));
  files['ui/a.js'] += '// changed\n';
  assert.notEqual(first.build, buildManifest(read).build);
});

test('untrusted paths and unpinned external scripts cannot enter the shell manifest', async () => {
  const {buildManifest} = await api;
  for (const src of ['../other/app.js', '/other/app.js', 'https://example.com/app.js'])
    assert.throws(() => buildManifest(() => Buffer.from('<script src="' + src + '"></script>')), /shell asset/);
  const url = 'https://cdn.jsdelivr.net/npm/chart.js@4.5.0/dist/chart.umd.js';
  assert.throws(() => buildManifest(() => Buffer.from('<script src="' + url + '"></script>')), /Unpinned/);
  const valid = buildManifest(() => Buffer.from('<script src="' + url + '" integrity="sha384-' + 'A'.repeat(64) + '"></script>'));
  assert.equal(valid.assets.find(row => row.url === url).integrity, 'sha384-' + 'A'.repeat(64));
});

test('manifest replacement changes only its single generated block', async () => {
  const {BEGIN, END, embedManifest} = await api;
  const source = 'before\n' + BEGIN + '\nold\n' + END + '\nafter';
  assert.equal(embedManifest(source, {test: 1}), 'before\n' + BEGIN + '\nconst SHELL_MANIFEST = {\n  "test": 1\n};\n' + END + '\nafter');
  for (const invalid of ['', source + BEGIN, source + END]) assert.throws(() => embedManifest(invalid, {}), /marker pair/);
});

test('CLI hashes staged/committed Git bytes, ignoring CRLF and unstaged working-copy differences', async t => {
  const {BEGIN, END} = await api;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-shell-'));
  t.after(() => {
    const actual = fs.realpathSync(dir), temporary = fs.realpathSync(os.tmpdir());
    assert.ok(actual.startsWith(temporary + path.sep) && path.basename(actual).startsWith('portfolio-shell-'));
    fs.rmSync(actual, {recursive: true, force: true});
  });
  const git = args => execFileSync('git', args, {cwd: dir, stdio: 'pipe'});
  const cli = args => execFileSync(process.execPath, [path.resolve(__dirname, '../scripts/generate-shell.mjs'), ...args], {cwd: dir, stdio: 'pipe'});
  git(['init']); git(['config', 'core.autocrlf', 'false']);
  for (const [name, bytes] of Object.entries({...fixture(), 'sw.js': BEGIN + '\nconst SHELL_MANIFEST = {};\n' + END + '\n'})) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), {recursive: true}); fs.writeFileSync(path.join(dir, name), bytes);
  }
  git(['add', '.']);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  fs.writeFileSync(path.join(dir, 'index.html'), html.replace(/\n/g, '\r\n') + '<!-- unstaged -->');
  cli(['--staged']); git(['add', 'sw.js']);
  cli(['--check', '--staged']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-m', 'Synthetic shell']);
  cli(['--check']);
  fs.appendFileSync(path.join(dir, 'ui/a.js'), '// staged change\n'); git(['add', 'ui/a.js']);
  assert.throws(() => cli(['--check', '--staged']));
  cli(['--staged']); git(['add', 'sw.js']); cli(['--check', '--staged']);
});
