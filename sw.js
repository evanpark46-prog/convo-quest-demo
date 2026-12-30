/*
 * ConvoQuest service worker: lets the app open and play with no network
 * (patchy school Wi-Fi, a bus, a therapy room in a basement) and lets it be
 * installed on a Chromebook, iPad or laptop like an app.
 *
 * Caching rules (kept simple so a demo never shows an old version):
 *  - Pages (navigations): network first, the cached copy when offline. So a
 *    new release shows up on the next load whenever there is a connection.
 *  - Built files (assets/, hashed names, never change), fonts: cache first.
 *    Everything listed in precache.json is fetched at install, including
 *    the lazy game engine, so the whole app works offline after one visit.
 *  - Recorded voice clips (voice/): cache first, kept as they are played,
 *    so the lines a child has heard work offline too.
 *  - Music (music/): cache first, kept as it is played (5 MB, so it is not
 *    fetched ahead). The address carries a version (MUSIC_VERSION in
 *    lib/theme.ts); older versions are dropped when a new one is stored.
 *  - Nothing else is touched, and nothing ever leaves the device: this file
 *    only reads from this site and the browser's own cache.
 */

const SHELL = 'cq-shell-v1';
const VOICE = 'cq-voice-v2'; // the same as VOICE_CACHE in lib/voices.ts
const MUSIC = 'cq-music-v1';
const KEEP = [SHELL, VOICE, MUSIC];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      let list = [];
      try {
        list = await (await fetch('precache.json', { cache: 'no-store' })).json();
      } catch {
        // Development build or offline install: runtime caching still works.
      }
      // One by one, so a single missing file does not stop the rest.
      await Promise.all(['./', ...list].map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (!KEEP.includes(name)) await caches.delete(name);
      // Drop built files from older releases (their hashed names are no longer listed).
      try {
        const list = await (await fetch('precache.json', { cache: 'no-store' })).json();
        const current = new Set(list.map((u) => new URL(u, self.registration.scope).href));
        const cache = await caches.open(SHELL);
        for (const req of await cache.keys()) {
          if (new URL(req.url).pathname.includes('/assets/') && !current.has(req.url)) await cache.delete(req);
        }
      } catch {
        // Offline: tidy up next time.
      }
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) cache.put('./', fresh.clone());
    return fresh;
  } catch {
    return (await cache.match('./')) ?? (await cache.match(request)) ?? Response.error();
  }
}

async function cacheFirst(request, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh.ok) cache.put(request, fresh.clone());
  return fresh;
}

async function musicFile(request) {
  const cache = await caches.open(MUSIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh.ok) {
    await cache.delete(request, { ignoreSearch: true });
    cache.put(request, fresh.clone());
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  const path = url.pathname;
  if (path.includes('/voice/') && path.endsWith('.mp3')) {
    event.respondWith(cacheFirst(request, VOICE));
  } else if (path.includes('/music/') && path.endsWith('.mp3')) {
    event.respondWith(musicFile(request));
  } else if (path.includes('/assets/') || path.includes('/fonts/') || path.endsWith('/icons/icon-192.png') || path.endsWith('/icons/icon-512.png')) {
    event.respondWith(cacheFirst(request, SHELL));
  } else if (path.endsWith('/voice/index.json') || path.endsWith('manifest.webmanifest')) {
    // Small and may change between releases: fresh when online, cached when not.
    event.respondWith(
      fetch(request)
        .then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(SHELL).then((c) => c.put(request, copy));
          }
          return r;
        })
        .catch(async () => (await caches.match(request)) ?? Response.error()),
    );
  }
});
