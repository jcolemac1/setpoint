/* Setpoint offline support: the app shell works without a connection; your data syncs through Firebase. */
const CACHE = 'setpoint-__BUILD__'
const SHELL = ['/', '/manifest.webmanifest', '/foods.json', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '__APP_JS__']

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('setpoint-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/')) return
  // Pages: try the network so updates arrive, fall back to the saved copy when offline.
  if (req.mode === 'navigate') {
    const shell = url.pathname === '/' || url.pathname === '/index.html'
    e.respondWith(fetch(req).then(r => { if (shell && r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put('/', copy)) } return r }).catch(() => shell ? caches.match('/') : caches.match(req)))
    return
  }
  // Everything else: saved copy first, then the network.
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
    return r
  })))
})
