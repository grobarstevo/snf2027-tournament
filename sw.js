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
     • /api/ (score alerts) -> never touched, always live

   It also shows score alerts (push) and opens the guide when one is tapped.

   BUMP `VER` whenever you deploy a new index.html. That wipes the old cache
   on every visitor's phone and pulls the new files down.
   ========================================================================== */
const VER   = 'snf27-v20';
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
  './fonts/oswald-cyrillic.woff2',
  './fonts/inter-latin.woff2',
  './fonts/inter-latin-ext.woff2',
  './fonts/inter-cyrillic.woff2'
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
        if (k !== CACHE && k !== 'snf-notes') return caches.delete(k);   // drop old versions
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Let the page trigger an immediate update (used by the "new version" reload). */
self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

/* Weak Wi-Fi: a request that hangs is worse than one that fails. Wait `ms` for the
   network, then show the saved copy (if there is one) while the network answer,
   when it comes, still refreshes that copy for next time. */
function netFirst(e, req, key, ms, stamp) {
  const net = fetch(req).then(function (res) {
    if (res && res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {}));
    }
    return res;
  });
  const saved = function () {
    return caches.match(key).then(function (r) { return r && stamp ? stampSaved(r) : r; });
  };
  const slow = new Promise(function (ok) { setTimeout(ok, ms); }).then(saved)
    .then(function (r) { return r || net; });
  return Promise.race([net, slow]).catch(saved).then(function (r) { return r || net; });
}
/* Mark a saved copy of the scores with the time it was read, so the page never calls it live */
function stampSaved(r) {
  return r.text().then(function (t) {
    return new Response(t, { status: 200, headers: {
      'content-type': r.headers.get('content-type') || 'text/csv',
      'X-SNF-Saved': r.headers.get('date') || 'unknown'
    } });
  });
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const sameOrigin = (url.origin === self.location.origin);

  /* ---- 0. the hero video: straight to the network. Phones ask for video in
     byte ranges, and answering those from the cache breaks playback on iPhone.
     It is decoration only; offline the still photo shows instead. ---- */
  if (req.headers.get('range') || /\.(mp4|webm|mov)$/i.test(url.pathname)) return;

  /* ---- 0b. score-alert API: always live, never saved ---- */
  if (sameOrigin && url.pathname.indexOf('/api/') === 0) return;

  /* ---- 1. live scores: network first, last-synced copy as fallback ---- */
  if (sameOrigin && url.pathname.indexOf('/gs/') === 0) {
    e.respondWith(netFirst(e, req, req, 6000, true));   // offline or hanging -> last scores we saw
    return;
  }

  /* ---- 2. the page itself: network first so deploys appear right away ---- */
  if (req.mode === 'navigate' || (req.destination === 'document')) {
    /* only the guide itself is saved; other pages (the organizer page) stay plain */
    if (sameOrigin && !(url.pathname === '/' || url.pathname === '/index.html')) return;
    e.respondWith(netFirst(e, req, './index.html', 4000, false));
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

/* ---- score alerts: show the alert, and tell an open guide to pull new scores ---- */
self.addEventListener('push', function (e) {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const opts = { body: d.body || '', icon: './icon-192.png', data: { url: d.url || './' } };
  if (d.tag) { opts.tag = d.tag; opts.renotify = true; }
  e.waitUntil(
    self.registration.showNotification(d.title || 'SNF Chicago 2027', opts).then(function () {
      return self.clients.matchAll({ type: 'window' }).then(function (cs) {
        cs.forEach(function (c) { c.postMessage({ snf: 'push' }); });
      });
    })
  );
});

/* tapping an alert opens the guide (or brings the open one to the front) */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  let url = new URL((e.notification.data && e.notification.data.url) || './', self.location.origin).href;
  /* an update or daily message: the guide shows the whole text (a phone may cut it short) */
  /* kept in this phone's own cache, never in the address, so a link can't show made-up text */
  let note = null, keep = Promise.resolve();
  if (/[?&]note=1(&|$)/.test(url)) {
    note = { t: String(e.notification.title || '').slice(0, 200), b: String(e.notification.body || '').slice(0, 2500) };
    const nid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    url += '&nid=' + nid;
    keep = caches.open('snf-notes').then(function (c) { return c.put('./__note/' + nid, new Response(JSON.stringify(note), { headers: { 'content-type': 'application/json' } })); }).catch(function () {});
  }
  e.waitUntil(keep.then(function () { return self.clients.matchAll({ type: 'window', includeUncontrolled: true }); }).then(function (cs) {
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (c.url.indexOf(self.location.origin) === 0 && 'focus' in c) {
          /* a game reminder carries the gym's address: the open guide shows the directions choice */
          let dir = '';
          try { dir = new URL(url).searchParams.get('dir') || ''; } catch (_) {}
          c.postMessage({ snf: 'push', dir: dir, note: note });
          return c.focus();
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(url) : null;
    }));
});

/* the browser replaced this phone's push address by itself: move the teams and topics to the new
   one, so the alerts keep coming without anyone opening the app */
self.addEventListener('pushsubscriptionchange', function (e) {
  const old = e.oldSubscription && e.oldSubscription.endpoint;
  e.waitUntil(
    (e.newSubscription ? Promise.resolve(e.newSubscription) :
      fetch('/api/push/key', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (k) {
        const s = k.publicKey.replace(/-/g, '+').replace(/_/g, '/'), raw = atob(s + '==='.slice((s.length + 3) % 4));
        const key = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
        return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      })
    ).then(function (sub) {
      if (!old || !sub) return;
      return fetch('/api/push/move', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ oldEndpoint: old, subscription: sub.toJSON() }) });
    }).catch(function () { /* the app checks again the next time it opens */ })
  );
});
