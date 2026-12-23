// Service worker ProjectSync : coque applicative en cache (hors ligne), API jamais mise en cache.
// Incrémenter CACHE_VERSION à chaque publication (avec APP_VERSION dans js/version.js et CHANGE.log).
const CACHE_VERSION = 'projectsync-v1.29.0';
const BASE = new URL('./', self.location).pathname; // "/projectsync/" en production

const ASSETS = [
  '', 'index.html', 'manifest.webmanifest', 'licenses.json',
  'css/app.css',
  'js/app.js', 'js/dom.js', 'js/state.js', 'js/views.js', 'js/dialogs.js', 'js/sync.js', 'js/merge.js',
  'js/model.js', 'js/diff3.js', 'js/update.js', 'js/zones.js', 'js/avatars.js', 'js/show.js', 'js/riskmatrix.js', 'js/store.js', 'js/util.js', 'js/markdown.js', 'js/legacy.js', 'js/export.js', 'js/version.js',
  'js/backends/github.js',
  'js/backends/gitlab.js',
  'js/backends/errors.js',
  'js/backends/prefix.js',
  'js/oauth.js',
  'js/programs.js',
  'icons/favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
].map(p => BASE + p);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('projectsync-') && k !== CACHE_VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return; // API GitHub, etc. : réseau direct
  if (url.pathname === BASE + 'version.json') return; // toujours lu sur le réseau (vérification de mise à jour)
  if (req.mode === 'navigate') {
    // navigation : coque de la version en cache (cohérente avec ses scripts) ; la mise à jour
    // passe par un nouveau sw.js (CACHE_VERSION) proposé à l'utilisateur.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const shell = (await cache.match(BASE + 'index.html')) || (await cache.match(BASE));
      if (shell) return shell;
      try { return await fetch(req); } catch { return Response.error(); }
    })());
    return;
  }
  // ressources statiques : cache d'abord, version figée par CACHE_VERSION
  event.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') (await caches.open(CACHE_VERSION)).put(req, res.clone());
    return res;
  })());
});
