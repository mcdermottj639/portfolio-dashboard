// Build shell integrity from Git blobs, never platform-converted working-copy bytes.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const BEGIN = '// BEGIN GENERATED SHELL INTEGRITY';
export const END = '// END GENERATED SHELL INTEGRITY';
const sha = bytes => createHash('sha256').update(bytes).digest();
const attr = (tag, name) => tag.match(new RegExp('\\b' + name + '=["\']([^"\']+)["\']', 'i'))?.[1];
const kind = path => /\.html$/.test(path) ? 'html' : /\.css$/.test(path) ? 'style' :
  /\.js$/.test(path) ? 'script' : /\.(?:json|webmanifest)$/.test(path) ? 'json' : /\.png$/.test(path) ? 'image' : null;

export function buildManifest(readBlob) {
  const assets = new Map();
  function add(url, integrity) {
    if (/^https:\/\//.test(url)) {
      if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js@\d+\.\d+\.\d+\/dist\/chart\.umd\.js$/.test(url)
        || !/^sha384-[A-Za-z0-9+/]{64}$/.test(integrity || '')) throw new Error('Unpinned external shell asset: ' + url);
      const previous = assets.get(url);
      if (previous && previous.integrity !== integrity) throw new Error('Conflicting integrity: ' + url);
      assets.set(url, {url, integrity, kind: 'script'});
      return;
    }
    const path = url.split(/[?#]/)[0].replace(/^\.\//, '');
    if (!/^[A-Za-z0-9_./-]+$/.test(path) || path.startsWith('/') || path.split('/').includes('..') || !kind(path))
      throw new Error('Invalid local shell asset: ' + url);
    const canonical = './' + url.replace(/^\.\//, '');
    assets.set(canonical, {url: canonical, integrity: 'sha256-' + sha(readBlob(path)).toString('base64'), kind: kind(path)});
  }
  add('./index.html');
  const html = readBlob('index.html').toString('utf8');
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const script = /^<script/i.test(tag), rel = attr(tag, 'rel');
    if (!script && !['stylesheet', 'manifest', 'icon', 'apple-touch-icon'].includes(rel)) continue;
    const url = attr(tag, script ? 'src' : 'href');
    if (url) add(url, attr(tag, 'integrity'));
  }
  if (assets.has('./manifest.webmanifest')) {
    const manifest = JSON.parse(readBlob('manifest.webmanifest').toString('utf8'));
    for (const icon of manifest.icons || []) add(icon.src);
  }
  const rows = [...assets.values()].sort((a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  return {build: sha(JSON.stringify(rows)).toString('hex'), assets: rows};
}

export function embedManifest(source, manifest) {
  const start = source.indexOf(BEGIN), end = source.indexOf(END);
  if (start < 0 || end < start || source.indexOf(BEGIN, start + 1) !== -1 || source.indexOf(END, end + 1) !== -1)
    throw new Error('Expected exactly one shell integrity marker pair in sw.js');
  const block = BEGIN + '\nconst SHELL_MANIFEST = ' + JSON.stringify(manifest, null, 2) + ';\n' + END;
  return source.slice(0, start) + block + source.slice(end + END.length);
}

export function gitReader(root, staged) {
  return path => execFileSync('git', ['show', (staged ? ':' : 'HEAD:') + path], {cwd: root, maxBuffer: 16 * 1024 * 1024});
}

function main() {
  const args = process.argv.slice(2), check = args.includes('--check'), staged = args.includes('--staged');
  if ((!check && !staged) || args.some(arg => !['--check', '--staged'].includes(arg)))
    throw new Error('Usage: node scripts/generate-shell.mjs --staged | --check [--staged]');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {encoding: 'utf8'}).trim();
  const readBlob = gitReader(root, staged), manifest = buildManifest(readBlob);
  const source = check ? readBlob('sw.js').toString('utf8') : readFileSync(resolve(root, 'sw.js'), 'utf8');
  const expected = embedManifest(source, manifest);
  if (check) {
    if (source !== expected) throw new Error('Shell integrity differs from Git blobs. Stage shell sources, run --staged, and stage sw.js.');
    console.log('Shell integrity verified: ' + manifest.assets.length + ' assets, ' + manifest.build);
  } else {
    writeFileSync(resolve(root, 'sw.js'), expected);
    console.log('Generated shell integrity from staged blobs; stage sw.js before committing.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
