/* Chronicle service worker.
 *
 * Strategy:
 *  - App shell (same-origin):  network-first, cache fallback → fresh pages,
 *    but the app still opens when offline.
 *  - CDN assets (fonts, Tailwind, article images): stale-while-revalidate →
 *    instant loads + a cached copy so offline mode isn't unstyled.
 *  - RSS/proxy APIs: never cached → article data must always be fresh.
 */
const SHELL_CACHE = 'chronicle-shell-v4';
const RUNTIME_CACHE = 'chronicle-runtime-v4';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json'
];

// Hosts whose responses are dynamic data — always bypass the cache.
const NEVER_CACHE_HOSTS = new Set([
  'api.rss2json.com',
  'corsproxy.io',
  'api.allorigins.win',
  'api.codetabs.com'
]);

const MAX_RUNTIME_ENTRIES = 120;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isCacheable(response) {
  // 200s and opaque responses (e.g. no-cors <script>/<link> fetches) are both
  // fine to store; opaque responses report status 0.
  return Boolean(response) && (response.ok || response.type === 'opaque');
}

async function putInCache(cacheName, request, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
  } catch (err) {
    /* put() can reject for partial/opaque bodies — never fatal */
  }
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    while (keys.length > maxEntries) {
      await cache.delete(keys[0]);
      keys.shift();
    }
  } catch (err) { /* best effort */ }
}

async function networkFirst(request) {
  try {
    const fresh = await fetch(request);
    if (isCacheable(fresh)) {
      await putInCache(SHELL_CACHE, request, fresh.clone());
      return fresh;
    }
    return fresh;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;
    // Offline navigation → serve the app shell so SPA-style links still open.
    if (request.mode === 'navigate') {
      const shell = await caches.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const network = fetch(request)
    .then(async (response) => {
      if (isCacheable(response)) {
        await putInCache(RUNTIME_CACHE, request, response.clone());
        trimCache(RUNTIME_CACHE, MAX_RUNTIME_ENTRIES);
      }
      return response;
    })
    .catch(() => null);
  // Respond from cache immediately when we have it; refresh in background.
  return cached || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (NEVER_CACHE_HOSTS.has(url.hostname)) return; // dynamic feed data: network only

  event.respondWith(staleWhileRevalidate(request));
});
