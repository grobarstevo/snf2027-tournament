/* ============================================================================
   SNF Tournament Guide — service worker (offline support)
   ----------------------------------------------------------------------------
   Makes the whole site work with no internet: once a phone has opened the page
   one time, it keeps working in a gym with dead Wi-Fi, in airplane mode, or if
   Netlify is unreachable.

   Strategy, per request type:
     • the page itself  -> network first, fall back to the saved copy
       (so a new deploy always shows up immediately when online — no stale page)
     • icons / manifest / fonts / photo -> saved copy first (instant, refreshed quietly)
     • the hero video   -> never cached (too big; offline shows the still photo)
     • /gs/ live scores -> network first, saved copy as fallback
       (offline you see the LAST SYNCED scores instead of an error)

   BUMP `VER` whenever you deploy a new index.html. That wipes the old cache
   on every visitor's phone and pulls the new files down.
   ========================================================================== */
const VER   = 'snf27-v14';
const CACHE = 'snf-cache-' + VER;

/* Files that make up the app. Everything here is saved on first visit. */
const SHELL = [
  './index.html',
  './engine.js',
  './data/games.csv',
  './data/teams.csv',
  './site.webmanifest',
  './favicon.ico',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './media/hero-poster.jpg',
  './media/snf-logo-160.png',
  './fonts/oswald-latin.woff2',
  './fonts/oswald-latin-ext.woff2',
  './fonts/oswald-cyrillic.woff2'
];

self.addEventListener('install', function (e) {
  /* addAll fails the whole install if ANY file 404s, so add them one by one. */
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () { /* optional file missing — fine */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE) return caches.delete(k);   // drop old versions
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Let the page trigger an immediate update (used by the "new version" reload). */
self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const sameOrigin = (url.origin === self.location.origin);

  /* ---- 0. the hero video: straight to the network. Phones ask for video in
     byte ranges, and answering those from the cache breaks playback on iPhone.
     It is decoration only; offline the still photo shows instead. ---- */
  if (req.headers.get('range') || /\.(mp4|webm|mov)$/i.test(url.pathname)) return;

  /* ---- 1. live scores: network first, last-synced copy as fallback ---- */
  if (sameOrigin && url.pathname.indexOf('/gs/') === 0) {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req);   // offline -> last scores we saw
      })
    );
    return;
  }

  /* ---- 2. the page itself: network first so deploys appear right away ---- */
  if (req.mode === 'navigate' || (req.destination === 'document')) {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (r) {
          return r || caches.match('./');
        });
      })
    );
    return;
  }

  /* ---- 3. icons, manifest, other same-origin assets: cache first ---- */
  if (sameOrigin) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) {
          /* refresh quietly in the background for next time */
          fetch(req).then(function (res) {
            if (res && res.ok) caches.open(CACHE).then(function (c) { c.put(req, res); });
          }).catch(function () {});
          return hit;
        }
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(function (c) { c.put(req, copy); });
          }
          return res;
        });
      })
    );
  }
  /* cross-origin (e.g. Google Sheets direct) is left alone */
});
