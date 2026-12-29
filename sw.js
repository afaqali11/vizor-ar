// Offline support: the app shell is cached on install; models and libraries are cached the first time they load.
const V = 'vizor-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'js/app.js', 'js/util.js', 'js/vision.js', 'js/face3d.js', 'js/place.js', 'js/solver.js',
  'js/lenses/face.js', 'js/lenses/tryon.js', 'js/lenses/hands.js', 'js/lenses/body.js', 'js/lenses/posture.js', 'js/lenses/scan.js', 'js/lenses/solve.js', 'js/lenses/xray.js', 'js/lenses/paint.js', 'js/xray-data.js', 'js/lookup.js',
  'vendor/three.module.js', 'vendor/three.core.js', 'vendor/RoomEnvironment.js', 'vendor/mediapipe/vision_bundle.mjs', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // pages: network first so updates arrive; everything else: cache first
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).then(r => { caches.open(V).then(c => c.put('index.html', r.clone())); return r; }).catch(() => caches.match('index.html'))); return; }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(V).then(c => c.put(e.request, copy)); } return r; })));
});
