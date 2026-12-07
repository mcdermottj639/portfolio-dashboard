// Real service-worker lifecycle, with a tiny exact-byte shell and synthetic encrypted data.
// This server never serves the committed account snapshot or the normal preview server.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {buildManifest, embedManifest} from '../scripts/generate-shell.mjs';
import {encryptEnvelope} from '../producer/emit.mjs';

const {chromium} = await import(process.env.PF_PLAYWRIGHT || 'playwright');
const runtime = (await readFile(new URL('../sw.js', import.meta.url), 'utf8')).replace('const FETCH_TIMEOUT_MS = 20000;', 'const FETCH_TIMEOUT_MS = 400;');
const encrypted = JSON.stringify(await encryptEnvelope(JSON.stringify({sample: 'synthetic offline fixture'}), 'synthetic-test-only'));
const state = {version: 1, attempt: 0, fault: '', dataFault: '', aborted: 0};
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
  if (part === 'data.json') {response.setHeader('Content-Type', 'application/json'); response.end(encrypted); return;}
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
  await context.setOffline(true); await page.reload();
  assert.equal(await page.evaluate(() => window.fixtureVersion), 3);
  assert.equal(await page.evaluate(() => fetch('data.json').then(response => response.text())), encrypted);
  console.log('PASS: real SW failed/valid upgrades, normal waiting, two tabs, offline shell, encrypted snapshot, scope isolation, timeout, quota and previous-shell retention.');
} finally {
  await context.close(); await browser.close();
  await new Promise(resolve => server.close(resolve));
}
