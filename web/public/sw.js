/* RURAL-SIGHT 2.0 Service Worker — versioned build-generated app shell ONLY.
 * Never caches /api/ responses, Google resources, or public OpenStreetMap tiles.
 * Preserves the last good cache if install fails and surfaces install failures visibly.
 */
const CACHE_PREFIX = 'rural-sight-shell-';
const CACHE_VERSION = '__RS2_CACHE_VERSION__';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

async function fetchShellManifest() {
  const resp = await fetch('/sw-manifest.json', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`sw-manifest.json returned HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (!data || !Array.isArray(data.assets) || data.assets.length === 0) {
    throw new Error('sw-manifest.json contains no shell assets');
  }
  const safeUrls = data.assets.filter(
    (u) => typeof u === 'string' && u.startsWith('/') && !u.startsWith('/api/'),
  );
  if (!safeUrls.includes('/index.html')) {
    throw new Error('sw-manifest.json is missing /index.html');
  }
  return { version: String(data.version || CACHE_VERSION), assets: safeUrls };
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const manifest = await fetchShellManifest();
      const cache = await caches.open(CACHE_NAME);
      try {
        // Fetch each asset explicitly with no-cache on HTML/manifest so partial/404 installs fail loudly.
        await Promise.all(
          manifest.assets.map(async (url) => {
            const isHtmlOrRoot = url === '/' || url === '/index.html';
            const resp = await fetch(url, { cache: isHtmlOrRoot ? 'reload' : 'default' });
            if (!resp.ok) {
              throw new Error(`Failed to precache ${url}: HTTP ${resp.status}`);
            }
            await cache.put(url, resp);
          }),
        );
      } catch (err) {
        // Delete only the incomplete candidate cache; keep the previous good shell cache intact.
        await caches.delete(CACHE_NAME);
        throw err;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

async function matchShellIndex() {
  const active = await caches.open(CACHE_NAME);
  const direct = (await active.match('/index.html')) || (await active.match('/'));
  if (direct) return direct;
  const keys = await caches.keys();
  for (const k of keys) {
    if (!k.startsWith(CACHE_PREFIX)) continue;
    const hit = await (await caches.open(k)).match('/index.html');
    if (hit) return hit;
  }
  return undefined;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Strictly same-origin only; never touch API, Google, OSM tiles, or SW control files.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/sw-manifest.json') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok && resp.type === 'basic') {
            const ctype = resp.headers.get('content-type') || '';
            if (ctype.includes('text/html') && url.pathname === '/') {
              const copy = resp.clone();
              caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy)).catch(() => {});
            }
          }
          return resp;
        })
        .catch(async () => {
          const fallback = await matchShellIndex();
          if (fallback) return fallback;
          return new Response(
            '<!doctype html><title>RURAL-SIGHT 2.0 Offline</title><h1>Offline</h1><p>App shell not cached yet. Connect once online to prepare this device.</p>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          );
        }),
    );
    return;
  }

  // Non-navigation requests: serve cached static shell asset if present; NEVER fall back to HTML.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp.ok && resp.type === 'basic' && url.pathname.startsWith('/assets/')) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return resp;
      });
    }),
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'RS2_VERIFY_SHELL' || !event.ports || !event.ports[0]) return;
  const port = event.ports[0];
  (async () => {
    try {
      const manifest = await fetchShellManifest().catch(async () => {
        // Offline verification: check cached keys directly against active shell cache.
        const active = await caches.open(CACHE_NAME);
        const reqs = await active.keys();
        return { version: CACHE_VERSION, assets: reqs.map((r) => new URL(r.url).pathname) };
      });
      const cache = await caches.open(CACHE_NAME);
      const missing = [];
      let cachedCount = 0;
      for (const u of manifest.assets) {
        const hit = await cache.match(u);
        if (hit) cachedCount += 1;
        else missing.push(u);
      }
      port.postMessage({
        ok: missing.length === 0 && cachedCount >= 2,
        cacheName: CACHE_NAME,
        cachedCount,
        missing,
      });
    } catch (err) {
      port.postMessage({
        ok: false,
        cacheName: CACHE_NAME,
        cachedCount: 0,
        missing: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
});
