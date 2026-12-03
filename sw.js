/* Cache-first for sprite sheets: their file names are content hashes, so a
   cached sheet never goes stale. Everything else goes to the network as usual. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !/\/atlas\/[0-9a-f]+\.png$/.test(url.pathname)) return;
  e.respondWith(caches.open('atlas').then(async c => {
    const hit = await c.match(e.request);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(e.request, r.clone());
    return r;
  }));
});
