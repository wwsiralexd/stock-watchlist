// Service worker: keeps the app working offline and checks alerts in the background
// when Chrome allows it (Periodic Background Sync).
importScripts('common.js');

const VERSION = 'v15';
const SHELL = ['./', 'index.html', 'app.js', 'common.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// App files: serve from the cache right away, and update the cache in the background
// so a new version shows up the next time you open the app. Price requests are never cached here.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async cache => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener('periodicsync', e => {
  if (e.tag === 'check-alerts') e.waitUntil(checkAlertsInBackground());
});

async function checkAlertsInBackground() {
  const { kv, fetchSeries, evaluateAlert } = self.SW;
  const apiKey = await kv.get('apikey');
  const alerts = (await kv.get('alerts')) || {};
  if (!apiKey) return;
  const symbols = Object.keys(alerts)
    .filter(s => alerts[s].above != null || alerts[s].below != null)
    .slice(0, 8); // stay within the free plan's 8 requests per minute
  const cache = (await kv.get('cache')) || {};
  for (const sym of symbols) {
    try {
      const vals = await fetchSeries(sym, apiKey, 300);
      cache[sym] = { at: Date.now(), vals };
      for (const msg of evaluateAlert(alerts, sym, vals[0].c)) {
        await self.registration.showNotification('Stock alert', {
          body: msg, icon: 'icon-192.png', badge: 'icon-192.png', tag: msg,
        });
      }
    } catch (err) { /* skip this one; try again next time */ }
  }
  await kv.set('alerts', alerts);
  await kv.set('cache', cache);
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.length) return wins[0].focus();
    return self.clients.openWindow('./');
  })());
});
