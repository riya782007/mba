// Keeps the ERP page and its scripts on the device, so a billing counter can
// reopen the page with no internet and keep billing from its saved copy.
// Only ERP page loads and the hashed build files they use are kept; every
// other request, the API included, goes to the network untouched.
const CACHE = 'mba-erp-shell-v2';
const PAGES = /^\/(?:(?:en|hi)\/)?erp\/?$/;
const MAX_FILES = 400;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith('mba-erp-shell-') && key !== CACHE)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_FILES)))
    await cache.delete(old);
}

// Each shop's page is kept under its own address, because the page is built
// for the shop named in it.
function pageKey(url) {
  return url.origin + url.pathname + url.search;
}

// The page: the network first, the saved copy when the network fails.
async function page(request) {
  const cache = await caches.open(CACHE);
  const key = pageKey(new URL(request.url));
  try {
    const fresh = await fetch(request);
    if (fresh.ok && !fresh.redirected) await cache.put(key, fresh.clone());
    return fresh;
  } catch (error) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw error;
  }
}

// Build files never change once named: the saved copy first.
async function file(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const fresh = await fetch(request);
  if (fresh.ok) {
    await cache.put(request, fresh.clone());
    await trim(cache);
  }
  return fresh;
}

async function fromErp(event) {
  if (!event.clientId) return false;
  const client = await self.clients.get(event.clientId);
  return Boolean(client && PAGES.test(new URL(client.url).pathname));
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && PAGES.test(url.pathname)) {
    event.respondWith(page(request));
    return;
  }
  if (url.pathname.startsWith('/_next/static/'))
    event.respondWith(
      (async () =>
        (await caches.match(request)) ??
        ((await fromErp(event)) ? file(request) : fetch(request)))(),
    );
});

// The open page lists the build files it already loaded, so the first visit
// is enough to reopen it later with no internet.
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'keep' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Build files first and the page last, so a kept page always has the
      // files it needs.
      const urls = data.urls
        .slice(0, MAX_FILES)
        .sort(
          (a, b) =>
            Number(PAGES.test(new URL(a, self.location.origin).pathname)) -
            Number(PAGES.test(new URL(b, self.location.origin).pathname)),
        );
      for (const raw of urls) {
        try {
          const url = new URL(raw, self.location.origin);
          if (url.origin !== self.location.origin) continue;
          const isPage = PAGES.test(url.pathname);
          if (!isPage && !url.pathname.startsWith('/_next/static/')) continue;
          const key = isPage ? pageKey(url) : url.href;
          if (await cache.match(key)) continue;
          const fresh = await fetch(url.href, { credentials: 'same-origin' });
          if (fresh.ok && !fresh.redirected) await cache.put(key, fresh);
        } catch {
          // A file that cannot be fetched now is fetched on the next visit.
        }
      }
      await trim(cache);
    })(),
  );
});
