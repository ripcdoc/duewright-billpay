/*
 * Shows the "can't reach your server" screen. It stores only the files listed here.
 * Pages, app data and server answers are never stored on the device.
 * Change the number in CACHE whenever a listed file changes.
 */
const CACHE = 'duewright-offline-3';
const OFFLINE_PAGE = '/offline.html';
const FILES = [
  OFFLINE_PAGE,
  '/theme.js',
  '/fonts/fraunces-latin-300-normal.woff2',
  '/fonts/fraunces-latin-700-normal.woff2',
];
// What a proxy such as "tailscale serve" answers when it is running but the app is not.
const SERVER_DOWN = [502, 503, 504];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => (SERVER_DOWN.includes(response.status) ? caches.match(OFFLINE_PAGE) : response))
        .catch(() => caches.match(OFFLINE_PAGE)),
    );
  } else if (FILES.includes(new URL(request.url).pathname)) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
  }
});
