/* GetPlaqued service worker
 *
 * - App shell: precached, served cache-first. Bump VERSION on every deploy
 *   (any change to this file makes browsers fetch the new worker).
 * - Plaque data: precached once, then stale-while-revalidate, kept in its own
 *   cache so app updates don't throw it away.
 * - Plaque photos: cached at runtime (cache-first, capped).
 * - Everything else (map tiles, fonts) is left to the network.
 *   Offline map tiles are a separate step (PMTiles).
 */

const VERSION = 'v1.7';
const SHELL_CACHE = 'getplaqued-shell-' + VERSION;
const DATA_CACHE = 'getplaqued-data';
const IMAGE_CACHE = 'getplaqued-images';

// Plaque photos come from Wikimedia. They're cached as they're viewed
// (and when a plaque is checked in), capped so storage can't grow forever.
const IMAGE_HOSTS = ['commons.wikimedia.org', 'upload.wikimedia.org'];
const MAX_IMAGES = 400;

// Wikipedia summaries for the plaque detail screen: stale-while-revalidate.
const WIKI_CACHE = 'getplaqued-wiki';
const MAX_WIKI = 300;

function isWikiSummary(url) {
  return /(^|\.)wikipedia\.org$/.test(url.hostname) &&
    url.pathname.startsWith('/api/rest_v1/page/summary/');
}

// Keep in sync with PLAQUES_URL in index.html
const DATA_URL = 'https://mapsmania.github.io/blueplaques/blueplaques_clean.json';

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

  // Wikipedia summaries
  if (isWikiSummary(url)) {
    event.respondWith(staleWhileRevalidate(req, WIKI_CACHE, MAX_WIKI));
    return;
  }

  // Plaque photos: cache-first
  if (IMAGE_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheImage(req));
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


async function cacheImage(req) {

  const cache = await caches.open(IMAGE_CACHE);

  const cached = await cache.match(req.url);

  if (cached) return cached;

  try {

    // <img> requests are "no-cors" and come back opaque, and opaque
    // responses are expensive to store. Ask for a CORS response instead,
    // which Wikimedia supports, so the cached copy is small and readable.
    const res = await fetch(req.url, { mode: 'cors' });

    if (res.ok) {
      await cache.put(req.url, res.clone());
      trimCache(cache, MAX_IMAGES);
    }

    return res;

  } catch (e) {

    // CORS not available (or offline): fall back to the plain request,
    // uncached.
    return fetch(req);

  }

}


async function trimCache(cache, max) {

  const keys = await cache.keys();

  for (let i = 0; i < keys.length - max; i++) {
    await cache.delete(keys[i]);
  }

}


async function staleWhileRevalidate(req, cacheName = DATA_CACHE, max = 0) {

  const cache = await caches.open(cacheName);

  const cached = await cache.match(req);

  const refresh = fetch(req)
    .then(res => {
      if (res.ok) {
        cache.put(req, res.clone()).then(() => max && trimCache(cache, max));
      }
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
