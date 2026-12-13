/* Homeward service worker.
   1. Push notifications for the web app.
   2. An offline app shell: the app's own files are kept on the device, so opening Homeward in a tunnel, on a plane
      or with one bar of signal shows what it last knew instead of a browser error. API calls are never cached here
      (the app keeps its own copy of the last data it received). The list below is filled in by the web build. */
const VERSION = '__VERSION__';
const PRECACHE = /*__PRECACHE__*/[];
const CACHE = 'hw-shell-' + VERSION;
const SKIP = /^\/(api|w|embed|vendor|healthz|sw\.js)(\/|$)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => undefined)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hw-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('slow')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || SKIP.test(url.pathname)) return;

  // The app's own files have content hashes in their names, so a cached copy never goes stale.
  if (/^\/(_expo|assets)\//.test(url.pathname) || /\.(png|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
    return;
  }

  // Opening a page: the network if it answers promptly (so people always get the newest version), else the saved shell.
  if (req.mode === 'navigate') {
    event.respondWith(
      withTimeout(fetch(req), 4000)
        .then((res) => {
          if (res.ok && res.headers.get('content-type') && res.headers.get('content-type').includes('text/html')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then((hit) => hit || caches.match('/') || Response.error())),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'Homeward', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Homeward';
  event.waitUntil(self.registration.showNotification(title, { body: data.body || '', tag: data.tag || 'homeward', data: { url: data.url || '/' }, renotify: true }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if (c.url === url && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
