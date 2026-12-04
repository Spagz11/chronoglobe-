/* Chronoglobe service worker: keeps the app and the data you have viewed on the device,
   so it opens fast and keeps working with a poor connection.
   - App files: served from the cache, refreshed in the background (bump VERSION when shipping changes).
   - data/*.json and flag sheets: cache first (they only change when we publish new data).
   - Map tiles: cached as you browse, capped so the cache can't grow forever. */
const VERSION = 'cg-v2-1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'game.js', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/d3.min.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'data/index.json', 'data/land.json', 'data/capitals.json', 'data/flags.json', 'data/flags.png'];
const TILE_HOSTS = ['server.arcgisonline.com', 's3.amazonaws.com'];
const MAX_TILES = 1500;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'cg-tiles').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trimTiles(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open('cg-tiles').then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); if (Math.random() < .02) trimTiles(c) }
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;   // Wikipedia and others: always live
  if (url.pathname.includes('/data/')) {
    e.respondWith(caches.open(VERSION).then(async c => (await c.match(req)) || fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res })));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res }).catch(() => hit);
    return hit || net;
  }));
});
