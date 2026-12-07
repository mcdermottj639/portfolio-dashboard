/* Portfolio Dashboard — service worker
   Strategy:
     - HTML navigations (index.html / './'): NETWORK-FIRST with cache fallback, so the app
       always loads the newest UI when online and still works offline. (Previously cache-first,
       which left installed PWAs stuck a version behind after each update.)
     - data.json: network-first with cache fallback (freshest snapshot; offline → last snapshot)
     - other shell assets (manifest, icons, Chart.js CDN): cache-first (instant, offline-capable)
   Bump CACHE_VERSION when the shell changes. */
const CACHE_VERSION = 'pf-v289';
/* v171: the snapshot lives in its OWN cache that survives version bumps. It used to sit in the
   versioned cache, so every app update deleted the only offline copy — and the first fetch after
   an update failing (a flaky network, a stalled 6 MB download) left the app with NOTHING: the
   fallback found no data.json, resolved undefined, and iOS reported "FetchEvent.respondWith
   received an error: TypeError: Load failed" (Jack's phone, 2026-10-30 21:38 ET). */
const DATA_CACHE = 'pf-data';
const DATA_TIMEOUT_MS = 20000;
const SHELL = [
  './',
  './index.html',
  './ui/experience.css?v=289',
  './ui/sd-rules.js?v=289',
  './ui/apex.js?v=289',
  './ui/apex-entry.js?v=289',
  './ui/apex-alternatives.js?v=289',
  './ui/apex-review.js?v=289',
  './ui/apex-reference.js?v=289',
  './ui/apex-reference-view.js?v=289',
  './ui/apex-stock-results.js?v=289',
  './ui/apex-performance.js?v=289',
  './ui/apex-benchmark.js?v=289',
  './ui/business.js?v=289',
  './ui/apex-paper.js?v=289',
  './ui/apex-paper.css?v=289',
  './ui/experience-model.js?v=289',
  './ui/theme.js?v=289',
  './ui/today-model.js?v=289',
  './ui/today.js?v=289',
  './ui/today.css?v=289',
  './ui/experience.js?v=289',
  './ui/ticker.js?v=289',
  './ui/duo.js?v=289',
  './ui/compact.js?v=289',
  './ui/journey.js?v=289',
  './ui/book.js?v=289',
  './ui/journey.css?v=289',
  './ui/ticker.css?v=289',
  './ui/book.css?v=289',
  './ui/duo.css?v=289',
  './ui/living.css?v=289',
  './ui/living.js?v=289',
  './ui/cleanup.css?v=289',
  './ui/cleanup.js?v=289',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  'https://cdn.jsdelivr.net/npm/chart.js@4.5.0/dist/chart.umd.js'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_VERSION).then((c) =>
      // Don't let one failed CDN fetch abort the whole install.
      Promise.allSettled(SHELL.map((u) => c.add(u)))
    )
  );
});

self.addEventListener('activate', (e) => {
  // CacheStorage spans the entire origin. Preserve older shells, the saved
  // account snapshot and sibling apps even if this install was incomplete.
  e.waitUntil(self.clients.claim());
});

async function shellMatch(req) {
  const hit = await caches.match(req, { cacheName: CACHE_VERSION }).catch(() => null);
  return hit && hit.ok ? hit : null;
}

function saveShell(e, res) {
  if (res.ok) {
    const copy = res.clone();
    e.waitUntil(caches.open(CACHE_VERSION).then(c => c.put(e.request, copy)).catch(() => {}));
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The weekly target check handles failure explicitly and retains held exits in
  // memory. Do not cache a new query-string copy on every check.
  if (url.origin === self.location.origin && (url.pathname.endsWith('/data/apex-targets.json') || url.pathname.includes('/producer/research/apex-receipts/'))) return;

  // Public prediction snapshots must stay network-first and retain a real JSON fallback.
  if ((url.origin === self.location.origin && url.pathname.endsWith('/data/predictions.json'))
    || (url.hostname === 'raw.githubusercontent.com' && url.pathname === '/mcdermottj639/portfolio-dashboard/main/data/predictions.json')) {
    e.respondWith(fetch(req).then(res => {
      if (!res.ok) throw new Error('Prediction feed unavailable');
      return saveShell(e, res);
    }).catch(async () => (await shellMatch(req)) || new Response('{"error":"offline"}', {
      status: 503, headers: {'Content-Type':'application/json'}
    })));
    return;
  }

  // data.json — network-first with a timeout; on failure serve the last snapshot from the
  // version-independent DATA_CACHE (any cache as a last resort), and if there is none return a
  // real JSON 503 so the page shows a clear error instead of a broken response.
  if (url.pathname.endsWith('/data.json')) {
    const key = new Request(new URL('./data.json', self.registration.scope).href);
    if (url.origin + url.pathname !== key.url) return;
    e.respondWith((async () => {
      try {
        const res = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), DATA_TIMEOUT_MS))
        ]);
        if (!res || !res.ok) throw new Error('http ' + (res && res.status));
        const copy = res.clone();
        caches.open(DATA_CACHE).then((c) => c.put(key, copy)).catch(() => {});
        return res;
      } catch (err) {
        const hit = (await caches.open(DATA_CACHE).then((c) => c.match(key)).catch(() => null))
          || (await caches.match(key, { ignoreSearch: true }).catch(() => null));
        if (hit && hit.ok) return hit;
        return new Response(JSON.stringify({ error: 'offline — no saved snapshot on this device yet' }), {
          status: 503, headers: { 'Content-Type': 'application/json' }
        });
      }
    })());
    return;
  }

  // HTML navigations — network-first so the newest UI always loads when online; cache offline.
  const isNav = req.mode === 'navigate'
    || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  if (isNav) {
    e.respondWith((async () => {
      const res = await fetch(req).catch(() => null);
      if (res && res.ok) return saveShell(e, res);
      const hit = await shellMatch(req);
      if (hit) return hit;
      const scope = self.registration.scope;
      const page = url.origin + url.pathname;
      if (page === scope || page === new URL('./index.html', scope).href) {
        const home = await shellMatch('./index.html') || await shellMatch('./');
        if (home) return home;
      }
      return res || new Response('Offline', { status: 503 });
    })());
    return;
  }

  // Everything else (icons, manifest, Chart.js) — cache-first in this shell only.
  e.respondWith(shellMatch(req).then(hit =>
    hit || fetch(req).then(res => saveShell(e, res)).catch(() => new Response('Offline', { status: 503 }))
  ));
});
