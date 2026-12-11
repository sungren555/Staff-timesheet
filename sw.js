/* CDU Staff Timesheet — Service Worker
   Makes the app open and work with NO internet after it has been opened once online.
   - App shell (index.html, manifest, icons) : network-first (updates arrive), cache fallback (offline)
   - Fonts / ExcelJS from CDN                 : cache, refreshed in the background
   - Google Apps Script requests              : never touched (handled by the page: offline queue)
   Bump VERSION whenever you want every phone to drop its old cache. */
const VERSION = 'v1';
const SHELL_CACHE = 'timesheet-shell-' + VERSION;
const RUNTIME_CACHE = 'timesheet-runtime-' + VERSION;

const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.ico'];
const CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js',
  'https://fonts.googleapis.com/css2?family=Moul&family=Hanuman:wght@400;700&family=Fraunces:opsz,wght@9..144,500;9..144,700&family=JetBrains+Mono:wght@500;700&display=swap'
];
const RUNTIME_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map(u => shell.add(u).catch(() => {})));          // one missing icon must not break install
    const rt = await caches.open(RUNTIME_CACHE);
    await Promise.all(CDN.map(u => fetch(u).then(r => r.ok && rt.put(u, r)).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, RUNTIME_CACHE];
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith('timesheet-') && !keep.includes(n)).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// Page itself: try the network first (so a new version is picked up), fall back to the saved copy when offline / very slow.
async function pageNetworkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await withTimeout(fetch(request), 4000);
    if (res && res.ok) cache.put('./index.html', res.clone());
    return res;
  } catch (e) {
    return (await cache.match('./index.html', { ignoreSearch: true })) ||
           (await cache.match('./', { ignoreSearch: true })) ||
           new Response('<h3 style="font-family:sans-serif">Offline — សូមបើកម្តងទៀតពេលមាន Internet (ម្តងដំបូង)</h3>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

// Everything else: answer from cache at once, refresh the cache in the background.
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: false });
  const refresh = fetch(request).then(res => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  if (cached) { refresh.catch(() => {}); return cached; }
  const res = await refresh;
  return res || Response.error();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;   // Apps Script: leave to the page

  if (req.mode === 'navigate') { event.respondWith(pageNetworkFirst(req)); return; }
  if (url.origin === self.location.origin) { event.respondWith(staleWhileRevalidate(req, SHELL_CACHE)); return; }
  if (RUNTIME_HOSTS.includes(url.hostname)) { event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE)); return; }
});
