// ZamAgro Track — service worker
// Purpose: let the app OPEN when there's zero connectivity (cold launch offline), and keep PDF, Word and Excel
// export and the Inter font working offline.
// It does NOT cache or intercept Firebase/API calls — the app's own localStorage
// + sync-queue logic already handles that layer of offline support.

// Bump this on every deploy so returning users pick up the new index.html
// instead of being stuck on a stale cached copy.
// ONE number rules every deploy: this number must equal APP_UPDATE in index.html (the "app-version" script near the top).
// Settings > About compares the two and shows a warning if they differ. Add a matching entry to RELEASES ("What's new") when there is news.
const CACHE_VERSION = 'zamagro-shell-v104';

// Libraries and fonts from other sites live in their own cache. Their addresses carry the version, so a deploy of
// the app does not need to download them again. Only change this name to throw all of them away.
const LIBS_CACHE = 'zamagro-libs-v1';

// Must be saved for the app to open at all. If either one cannot be saved, the install fails and is tried again
// later (the old worker keeps running) instead of leaving an offline shell with no page in it.
const REQUIRED_SHELL = [
  './',
  './index.html'
];

// Nice to have. One missing or slow file here no longer stops the whole install.
// docx-8.5.0.umd.js is the Word export library, kept on our own site (no outside host needed). Upload it BEFORE
// deploying a new sw.js; if it is missing at install, Word export just stays unavailable offline until the next version.
const OPTIONAL_SHELL = [
  './manifest.json',
  './docx-8.5.0.umd.js',
  './icons/icon-72x72.png',
  './icons/icon-96x96.png',
  './icons/icon-128x128.png',
  './icons/icon-144x144.png',
  './icons/icon-152x152.png',
  './icons/icon-192x192.png',
  './icons/icon-384x384.png',
  './icons/icon-512x512.png'
];

// The only other sites this worker touches. Everything else (Firebase, identitytoolkit, securetoken, ...) goes
// straight to the network untouched.
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

// Fetched once at install so PDF and Excel export work offline even if they were never used online
// (Word export uses the docx file saved with the app, above).
// Keep these in step with the addresses in index.html. If one changes there, the app still saves the new
// address the first time it is used online; this list only warms the cache early.
const LIB_WARM = [
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'
];

// cache.add(url) can be answered from the browser's own HTTP cache, so a new worker could save the OLD index.html
// under the new version name if the host sends a max-age. 'reload' always asks the server.
function freshRequest(url) {
  return new Request(url, { cache: 'reload' });
}

// Best effort and never rejects: a slow or blocked library must not hold up or break the install.
function warmLibs() {
  return caches.open(LIBS_CACHE).then((cache) => Promise.all(LIB_WARM.map((url) =>
    cache.match(url, { ignoreVary: true }).then((have) => {
      if (have) return;
      const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
      return fetch(url, { mode: 'cors', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
        .then((res) => (res.ok ? cache.put(url, res) : null))
        .then(() => { if (timer) clearTimeout(timer); }, () => { if (timer) clearTimeout(timer); });
    }).catch(() => {})
  ))).catch(() => {});
}

// A new version installs quietly and WAITS. index.html shows "A new version is ready"
// and, when the user taps "Update now", sends SKIP_WAITING — so an update never
// reloads the app in the middle of a sale. (A first-ever install has nothing to wait
// for and activates on its own.)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) =>
        Promise.all(REQUIRED_SHELL.map((url) => cache.add(freshRequest(url))))          // any failure here fails the install
          .then(() => Promise.all(OPTIONAL_SHELL.map((url) => cache.add(freshRequest(url)).catch(() => {}))))
      )
      .then(() => warmLibs())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  // Settings > About asks which version this worker is, to show whether the saved offline copy matches the page.
  if (event.data && event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) event.ports[0].postMessage({ version: CACHE_VERSION });
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_VERSION && key !== LIBS_CACHE).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Scripts and font files have their version in the address and never change, so a saved copy is used as is.
// The fonts stylesheet can change, so it is shown from the saved copy and refreshed behind it.
// The request is repeated in CORS mode so a real, readable response is saved (a no-CORS one is opaque and
// counts for several MB of storage each); a CORS response is a fine answer to a plain script or stylesheet tag.
function libResponse(event, req, url) {
  const key = url.href;
  return caches.open(LIBS_CACHE).then((cache) => {
    const refresh = () => fetch(key, { mode: 'cors', credentials: 'omit' }).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    return cache.match(key, { ignoreVary: true }).then((cached) => {
      if (cached) {
        if (url.hostname === 'fonts.googleapis.com') event.waitUntil(refresh().catch(() => {}));
        return cached;
      }
      return refresh().catch(() => fetch(req));
    });
  });
}

// The app's own page: the root of this site/folder, or its index.html.
const SCOPE_PATH = new URL('./', self.location).pathname;
function isAppShell(url) { return url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + 'index.html'; }

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The few libraries and fonts the app loads from other sites: saved the first time, then used offline.
  if (url.protocol === 'https:' && LIB_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(libResponse(event, req, url));
    return;
  }

  // Only handle our own origin — let everything else (Firebase REST calls,
  // identitytoolkit, securetoken, etc.) go straight to the network untouched.
  if (url.origin !== self.location.origin) {
    return;
  }

  // Page navigations: try the network first so users always get the latest
  // build when they're online; fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    // Only the app itself is the offline shell. Other pages on this site (privacy-play.html, delete-account.html, ...)
    // go straight to the network, so opening one can never be saved over the app's offline copy.
    if (!isAppShell(url)) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Only keep good responses, so a 404/500 can never replace the offline copy.
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Static shell assets (icons, manifest): cache first, network fallback.
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
