/* GetPlaqued service worker
 *
 * - App shell: precached, served cache-first. Bump VERSION on every deploy
 *   (any change to this file makes browsers fetch the new worker).
 * - Plaque data: precached once, then stale-while-revalidate, kept in its own
 *   cache so app updates don't throw it away.
 * - Everything else (map tiles, photos, fonts) is left to the network.
 *   Offline map tiles are a separate step (PMTiles).
 */

const VERSION = 'v2';
const SHELL_CACHE = 'getplaqued-shell-' + VERSION;
const DATA_CACHE = 'getplaqued-data';

// Keep in sync with PLAQUES_URL in index.html
const DATA_URL = 'https://mapsmania.github.io/blueplaques/blueplaques.json';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './vendor/maplibre-gl.js',
  './vendor/maplibre-gl.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];


self.addEventListener('install', event => {

  event.waitUntil((async () => {

    const shell = await caches.open(SHELL_CACHE);

    // Cache-bust so we never precache a stale HTTP-cached copy.
    await shell.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));

    // Best effort: the app still works online if this fails.
    try {
      const data = await caches.open(DATA_CACHE);
      await data.add(new Request(DATA_URL, { cache: 'reload' }));
    } catch (e) {}

    // No skipWaiting() here: the page asks for it via the "Update" prompt.

  })());

});


self.addEventListener('activate', event => {

  event.waitUntil((async () => {

    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(k => k.startsWith('getplaqued-shell-') && k !== SHELL_CACHE)
        .map(k => caches.delete(k))
    );

    await self.clients.claim();

  })());

});


self.addEventListener('message', event => {

  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();

});


self.addEventListener('fetch', event => {

  const req = event.request;

  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Plaque data: stale-while-revalidate
  if (req.url === DATA_URL) {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }

  // App shell (same origin only): cache-first
  if (url.origin === self.location.origin) {

    event.respondWith((async () => {

      const cached = await caches.match(req, { ignoreSearch: true });

      if (cached) return cached;

      try {
        return await fetch(req);
      } catch (e) {
        // Offline navigation to anything unknown: serve the app itself.
        if (req.mode === 'navigate') return caches.match('./index.html');
        throw e;
      }

    })());

  }

});


async function staleWhileRevalidate(req) {

  const cache = await caches.open(DATA_CACHE);

  const cached = await cache.match(req);

  const refresh = fetch(req)
    .then(res => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);

  if (cached) {
    refresh.catch(() => {});   // let the update finish in the background
    return cached;
  }

  const res = await refresh;

  return res || Response.error();

}
