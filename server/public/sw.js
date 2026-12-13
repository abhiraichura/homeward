/* Service worker for the family watcher page: shows push notifications. It does no caching. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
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
