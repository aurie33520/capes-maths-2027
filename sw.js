const CACHE_NAME = 'capes-maths-v5';

// Fichiers de l'application (même origine) : mis en cache à l'installation
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './css/variables.css',
  './css/layout.css',
  './css/components.css',
  './data/programme.json',
  './data/exercices.json',
  './js/app.js',
  './js/store.js',
  './js/planner.js',
  './js/session-builder.js',
  './js/state-merge.js',
  './js/sync.js',
  './js/sync-config.js',
  './js/views/dashboard.js',
  './js/views/syllabus.js',
  './js/views/exercises.js',
  './js/views/settings.js',
  './js/views/errors.js',
  './js/views/mock-exam.js',
  './js/views/nomad.js'
];

// KaTeX (CDN) : mis en cache « au mieux » pour que les formules fonctionnent hors-ligne
const KATEX_BASE = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';
const CDN_ASSETS = [
  KATEX_BASE + 'katex.min.css',
  KATEX_BASE + 'katex.min.js',
  KATEX_BASE + 'contrib/auto-render.min.js'
];

// Installation : chaque fichier est mis en cache séparément.
// Un fichier manquant (ex. manifest absent) n'empêche plus l'installation du reste.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        [...ASSETS_TO_CACHE, ...CDN_ASSETS].map((url) =>
          cache.add(url).catch((err) => console.warn('Cache ignoré :', url, err))
        )
      );
    })
  );
  self.skipWaiting();
});

// Activation : nettoyage des anciens caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Requêtes : réseau d'abord, cache en secours (hors-ligne)
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  // Seuls l'application et KaTeX sont mis en cache : Supabase (données, authentification) ne l'est jamais
  const url = new URL(request.url);
  if (url.origin !== self.location.origin && !url.hostname.endsWith('jsdelivr.net')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        // On met en cache les réponses valides (y compris opaques : polices KaTeX)
        if (response && (response.ok || response.type === 'opaque')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        // Navigation hors-ligne : on retombe sur la coquille de l'application
        if (request.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      })
  );
});