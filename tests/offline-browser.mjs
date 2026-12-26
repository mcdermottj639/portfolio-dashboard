// Real service-worker lifecycle, with a tiny exact-byte shell and synthetic encrypted data.
// This server never serves the committed account snapshot or the normal preview server.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {buildManifest, embedManifest} from '../scripts/generate-shell.mjs';
import {encryptEnvelope} from '../producer/emit.mjs';

const {chromium} = await import(process.env.PF_PLAYWRIGHT || 'playwright');
const runtime = (await readFile(new URL('../sw.js', import.meta.url), 'utf8')).replace('const FETCH_TIMEOUT_MS = 20000;', 'const FETCH_TIMEOUT_MS = 400;')
  .replace('const LOOK_MS = 3000;', 'const LOOK_MS = 300;').replace('const NEAR_MS = 12000;', 'const NEAR_MS = 1200;').replace('const ANSWER_MS = 45000;', 'const ANSWER_MS = 900;');
const synthetic = async (note, filler = '', zip = false) => JSON.stringify(await encryptEnvelope(JSON.stringify({sample: note, filler}), 'synthetic-test-only', {zip}));
const noise = size => randomBytes(size).toString('base64'); // stays long when it is gzipped
const encrypted = await synthetic('synthetic offline fixture');
const state = {version: 1, attempt: 0, fault: '', dataFault: '', aborted: 0, data: encrypted, published: 0, hold: false, drip: 0, downloads: 0};
const versions = new Map();
function fixture(version) {
  if (versions.has(version)) return versions.get(version);
  const files = {
    'index.html': '<!doctype html><html><head><link rel="stylesheet" href="asset.css?v=' + version + '"></head><body data-version="' + version + '"><script src="asset.js?v=' + version + '"></script></body></html>',
    'asset.js': 'window.fixtureVersion=' + version + ';navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});',
    'asset.css': 'body{color:' + (version % 2 ? 'green' : 'blue') + '}/*v' + version + '*/'
  };
  const manifest = buildManifest(path => Buffer.from(files[path]));
  const value = {files, manifest}; versions.set(version, value); return value;
}
const quota = 'const testPut=Cache.prototype.put;Cache.prototype.put=function(request,response){if(new URL(typeof request==="string"?request:request.url,self.registration.scope).pathname.endsWith("/asset.css"))return Promise.reject(new DOMException("Synthetic quota failure","QuotaExceededError"));return testPut.call(this,request,response);};\n';
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/control/' || url.pathname === '/sibling/') {response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><body>sibling</body>'); return;}
  if (url.pathname.startsWith('/portfolio/lab/')) {response.setHeader('Content-Type', 'text/plain'); response.end('lab-only'); return;}
  if (!url.pathname.startsWith('/portfolio/')) {response.writeHead(404).end(); return;}
  const part = url.pathname.slice('/portfolio/'.length), current = fixture(state.version);
  if (part === 'sw.js') {
    response.setHeader('Content-Type', 'text/javascript');
    response.end((state.fault === 'quota' ? quota : '') + embedManifest(runtime, current.manifest) + '\n// synthetic update attempt ' + state.attempt); return;
  }
  const fault = part === 'data.json' ? state.dataFault : part === 'asset.css' ? state.fault : '';
  if (fault === 'stall') {
    request.on('close', () => {state.aborted++;});
    const timer = setTimeout(() => response.destroy(), 6000); response.on('close', () => clearTimeout(timer)); return;
  }
  if (fault === '503') {response.writeHead(503).end('synthetic outage'); return;}
  if (fault === 'invalid200') {response.setHeader('Content-Type', 'text/html'); response.end('<h1>Synthetic error page</h1>'); return;}
  if (part === 'data.json') {
    response.setHeader('Content-Type', 'application/json'); response.setHeader('Last-Modified', new Date(Date.UTC(2026, 0, 5, 15, state.published)).toUTCString());
    state.downloads++;
    if (state.drip) { // A weak signal: forty pieces, one after the other.
      const text = state.data, size = Math.ceil(text.length / 40); let at = 0;
      const timer = setInterval(() => {
        response.write(text.slice(at, at += size)); if (at >= text.length) {clearInterval(timer); response.end();}
      }, state.drip);
      response.on('close', () => clearInterval(timer)); return;
    }
    if (!state.hold) {response.end(state.data); return;}
    // Send only the first piece. An app that wants the whole file waits here until it gives up.
    response.write(state.data.slice(0, 65536)); const timer = setTimeout(() => response.destroy(), 6000); response.on('close', () => clearTimeout(timer)); return;
  }
  const path = part || 'index.html', body = current.files[path];
  if (body === undefined) {response.writeHead(404).end(); return;}
  response.setHeader('Content-Type', path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript');
  response.end(body + (fault === 'digest' ? '/* altered */' : ''));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port, scope = origin + '/portfolio/';
const browser = await chromium.launch({...(process.env.PF_CHROME ? {executablePath: process.env.PF_CHROME} : {}), args: ['--no-sandbox', '--disable-dev-shm-usage']});
const context = await browser.newContext({serviceWorkers: 'allow'});
context.setDefaultTimeout(10000);
async function update(page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const outcome = new Promise(resolve => {
      const watch = worker => {
        if (!worker) return;
        const inspect = () => {if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state);};
        worker.addEventListener('statechange', inspect); inspect();
      };
      registration.addEventListener('updatefound', () => watch(registration.installing), {once: true});
      watch(registration.installing);
    });
    await registration.update();
    return Promise.race([outcome, new Promise((_, reject) => setTimeout(() => reject(new Error('No installation outcome')), 10000))]);
  });
}
const names = page => page.evaluate(() => caches.keys());
try {
  const control = await context.newPage(); await control.goto(origin + '/control/');
  await control.evaluate(async ({scope, encrypted}) => {
    await (await caches.open('sibling-cache')).put('/sibling/private', new Response('keep sibling'));
    await (await caches.open('pf-v1')).put(new URL('index.html', scope), new Response('legacy shell'));
    await (await caches.open('pf-data')).put(new URL('data.json?legacy=1', scope), new Response(encrypted, {headers: {'Content-Type': 'application/json'}}));
  }, {scope, encrypted});
  let page = await context.newPage(); await page.goto(scope);
  await page.evaluate(() => navigator.serviceWorker.ready);
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null, 'first install does not claim the open document');
  await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller && window.fixtureVersion === 1);
  const initial = await names(control);
  const own = name => name.includes(encodeURIComponent(scope));
  assert.ok(initial.filter(name => !['sibling-cache', 'pf-v1', 'pf-data'].includes(name)).every(own));
  await page.evaluate(async ({scope, build}) => {
    const cache = await caches.open('portfolio-cache-v1:' + encodeURIComponent(scope) + ':shell:' + build);
    await cache.delete(new URL('asset.js?v=1', scope));
  }, {scope, build: fixture(1).manifest.build});
  await page.reload(); assert.equal(await page.evaluate(() => window.fixtureVersion), 1, 'evicted asset recovers from the same manifest');
  console.log('PASS: initial complete installation, no claim, and same-version asset recovery');

  await context.setOffline(true);
  await page.reload(); assert.equal(await page.getAttribute('body', 'data-version'), '1');
  assert.equal(await page.evaluate(() => fetch('data.json').then(response => response.text())), encrypted, 'exact legacy snapshot migrates offline');
  await context.setOffline(false);
  for (const path of ['lab/', 'lab/data.json']) assert.equal(await page.evaluate(path => fetch(path).then(response => response.text()), path), 'lab-only');
  state.dataFault = 'invalid200';
  assert.equal(await page.evaluate(() => fetch('data.json').then(response => response.text())), encrypted, 'HTTP-200 HTML cannot overwrite encrypted data');
  state.dataFault = '';
  console.log('PASS: offline exact-scope encrypted migration, lab isolation, invalid-data preservation');

  const read = async () => {
    state.downloads = 0;
    const got = await page.evaluate(() => fetch('data.json', {cache: 'no-store'}).then(async response => ({status: response.status, published: response.headers.get('last-modified'), text: await response.text()})));
    return [got.status, got.text === state.data, new Date(got.published).getUTCMinutes(), state.downloads];
  };
  state.data = await synthetic('several pieces long', 'x'.repeat(200000)); state.published = 1;
  assert.deepEqual(await read(), [200, true, 1, 1], 'new numbers arrive in full');
  // Published again without new numbers. The first piece is enough: the saved copy opens, with the current publish time.
  state.hold = true; state.published = 2;
  assert.deepEqual(await read(), [200, true, 2, 1], 'a file already on the device is not downloaded again');
  state.hold = false; state.published = 3; state.data = await synthetic('newer numbers, in the smaller form', noise(150000), true);
  assert.deepEqual(await read(), [200, true, 3, 1], 'newer numbers replace it');
  await context.setOffline(true);
  assert.equal(await page.evaluate(() => fetch('data.json').then(response => response.text())), state.data, 'and are the copy kept for offline');
  await context.setOffline(false);
  console.log('PASS: a snapshot already on the device is not downloaded again, and new numbers always are');

  // Steady but slow: about three seconds in all, when a request may be quiet for 0.4 and 1.2 is soon enough to wait for.
  const ask = headers => page.evaluate(async headers => {
    const began = performance.now(), response = await fetch('data.json', {cache: 'no-store', headers});
    return {newer: response.headers.get('x-portfolio-newer'), ms: performance.now() - began, text: await response.text()};
  }, headers);
  const before = state.data; state.data = await synthetic('on a weak signal', noise(150000), true); state.published = 4; state.drip = 75; state.downloads = 0;
  const opening = await ask({});
  assert.equal(opening.text, before, 'a weak signal opens the saved numbers'); assert.equal(opening.newer, 'arriving');
  assert.ok(opening.ms < 1500, 'soon, not after ' + Math.round(opening.ms) + ' ms');
  await page.reload();
  let waited, held = -1; // A request is held for 0.9 seconds, then the page asks again.
  do { waited = await ask({'x-portfolio-wait': '1'}); held++; assert.ok(!waited.newer || waited.ms > 700, 'not in a rush'); } while (waited.newer);
  assert.ok(held > 0, 'answered before the file was here');
  assert.equal(waited.text, state.data, 'and the new ones still arrive in full');
  assert.equal(state.downloads, 1, 'from one download, even when the page is opened again meanwhile');
  state.drip = 0;
  assert.deepEqual(await read(), [200, true, 4, 1]);
  state.data = encrypted; await read();
  console.log('PASS: a weak signal opens the saved numbers and one download brings the new ones');

  state.version = 2;
  for (const fault of ['503', 'invalid200', 'digest', 'quota', 'stall']) {
    state.fault = fault; state.attempt++;
    assert.equal(await update(page), 'redundant', fault + ' rejects the new worker');
    const remaining = await names(control);
    assert.ok(initial.every(name => remaining.includes(name)), fault + ' preserves all original caches');
    await page.reload(); assert.equal(await page.getAttribute('body', 'data-version'), '1', fault + ' keeps the complete v1 document');
    assert.equal(await page.evaluate(() => window.fixtureVersion), 1);
    console.log('PASS: failed ' + fault + ' update preserves the installed shell');
  }
  assert.ok(state.aborted > 0, 'timed-out install aborts its stalled request');
  state.fault = ''; state.attempt++;
  assert.equal(await update(page), 'installed');
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller && !!navigator.serviceWorker.getRegistration), true);
  const second = await context.newPage(); await second.goto(scope);
  assert.equal(await second.getAttribute('body', 'data-version'), '1', 'open clients keep the old complete shell');
  await page.close();
  assert.equal(await second.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), true, 'second tab prevents activation');
  await second.close();
  await control.waitForFunction(async scope => {const reg = await navigator.serviceWorker.getRegistration(scope); return reg?.active?.state === 'activated' && !reg.waiting;}, scope);
  page = await context.newPage(); await page.goto(scope); await page.waitForFunction(() => window.fixtureVersion === 2);
  assert.equal(await page.getAttribute('body', 'data-version'), '2');
  assert.equal(await control.evaluate(() => navigator.serviceWorker.controller), null, 'sibling document is never claimed');

  // A retry with identical assets reuses the complete cache and does not fetch a broken asset.
  state.fault = '503'; state.attempt++;
  assert.equal(await update(page), 'installed');
  await page.close();
  await control.waitForFunction(async scope => !(await navigator.serviceWorker.getRegistration(scope)).waiting, scope);
  state.fault = ''; page = await context.newPage(); await page.goto(scope);
  state.version = 3; state.attempt++; assert.equal(await update(page), 'installed'); await page.close();
  await control.waitForFunction(async scope => !(await navigator.serviceWorker.getRegistration(scope)).waiting, scope);
  page = await context.newPage(); await page.goto(scope); await page.waitForFunction(() => window.fixtureVersion === 3);
  const final = await names(control), shells = final.filter(name => own(name) && name.includes(':shell:'));
  assert.equal(shells.length, 2, 'retain current and previous complete owned shells');
  assert.ok(shells.some(name => name.endsWith(fixture(2).manifest.build)) && shells.some(name => name.endsWith(fixture(3).manifest.build)));
  for (const name of ['sibling-cache', 'pf-v1', 'pf-data']) assert.ok(final.includes(name));
  assert.equal(await control.evaluate(async () => (await (await caches.open('sibling-cache')).match('/sibling/private')).text()), 'keep sibling');
  // The device loses this version's saved page after the site has moved on. The published release opens, not an error.
  const lost = await control.evaluate(async ({scope, build}) => {
    const name = 'portfolio-cache-v1:' + encodeURIComponent(scope) + ':shell:' + build, cache = await caches.open(name), key = new URL('index.html', scope).href;
    const kept = await (await cache.match(key)).text(); await cache.delete(key); return {name, key, kept};
  }, {scope, build: fixture(3).manifest.build});
  state.version = 4; state.fault = '';
  await page.reload();
  assert.equal(await page.getAttribute('body', 'data-version'), '4', 'the published page opens');
  assert.equal(await page.evaluate(() => window.fixtureVersion), 4, 'with its own files');
  assert.equal(await control.evaluate(async ({name, key}) => !!(await (await caches.open(name)).match(key)), lost), false, 'and is not saved as the older version');
  state.version = 3;
  await control.evaluate(async ({name, key, kept}) => (await caches.open(name)).put(key, new Response(kept, {headers: {'Content-Type': 'text/html'}})), lost);
  console.log('PASS: a lost saved page opens the published release');
  await context.setOffline(true); await page.reload();
  assert.equal(await page.evaluate(() => window.fixtureVersion), 3);
  assert.equal(await page.evaluate(() => fetch('data.json').then(response => response.text())), encrypted);
  console.log('PASS: real SW failed/valid upgrades, normal waiting, two tabs, offline shell, encrypted snapshot, scope isolation, timeout, quota and previous-shell retention.');
} finally {
  await context.close(); await browser.close();
  await new Promise(resolve => server.close(resolve));
}
