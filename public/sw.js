// Service worker: makes the app installable and keeps its shell and pictures
// available offline. It never caches API responses — orders, prices and
// statuses always come from the server, so nothing stale can look current.
// (The page itself keeps a clearly-labelled last copy of the menu.)
const CACHE = 'mawqid-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/', '/icons/icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Pages: network first, the cached copy only when the network is gone.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit ?? caches.match('/'))),
    );
    return;
  }
  // Build assets and pictures: cached copy first, refreshed in the background.
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/menu/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then((hit) => {
        const refresh = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => hit);
        return hit ?? refresh;
      }),
    );
  }
});

// Use a fixed same-origin destination. Never carry a tracking token or receipt on the lock screen.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* default message */ }
  const ar = data.locale !== 'en';
  event.waitUntil(self.registration.showNotification(ar ? 'طلبك جاهز للاستلام' : 'Your order is ready', {
    lang: ar ? 'ar' : 'en', dir: ar ? 'rtl' : 'ltr', icon: '/icons/icon.svg',
    tag: /^ready-[0-9]+$/.test(data.tag) ? data.tag : 'ready'
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/orders'));
});
