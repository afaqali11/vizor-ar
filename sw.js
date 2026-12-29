// Offline support. App code: network first, so updates arrive at once, with the cache as the offline copy.
// Libraries and models: cache first, since they are large and never change under the same name.
const V = 'vizor-v4';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'js/app.js', 'js/util.js', 'js/vision.js', 'js/face3d.js', 'js/place.js', 'js/solver.js',
  'js/lenses/face.js', 'js/lenses/tryon.js', 'js/lenses/hands.js', 'js/lenses/body.js', 'js/lenses/posture.js', 'js/lenses/scan.js', 'js/lenses/solve.js',
  'js/lenses/xray.js', 'js/lenses/paint.js', 'js/xray-data.js', 'js/lookup.js', 'js/progress.js',
  'vendor/three.module.js', 'vendor/three.core.js', 'vendor/RoomEnvironment.js', 'vendor/mediapipe/vision_bundle.mjs', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const put = (req, r) => { if (r.ok) { const copy = r.clone(); caches.open(V).then(c => c.put(req, copy)); } return r; };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const heavy = /\/(vendor|models|models3d)\//.test(u.pathname);
  if (heavy) e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => put(e.request, r))));
  else e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => put(e.request, r)).catch(() => caches.match(e.request, { ignoreSearch: true }).then(h => h || caches.match('index.html'))));
});
