const CACHE = 'v0.7.20';
const SHELL = './';
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=IBM+Plex+Mono:wght@400;500;600&family=Syne:wght@600;700;800&display=swap';
function stripMv(url) {
try {
const u = new URL(url);
u.searchParams.delete('_mv');
return u.toString();
} catch (e) {
return url;
}
}
function cacheKey(request) {
const clean = stripMv(request.url);
return clean === request.url ? request : new Request(clean, { mode: 'same-origin' });
}
function cacheFirst(req) {
const key = cacheKey(req);
return caches.match(key).then(cached => {
const revalidate = fetch(req).then(r => {
if (r && r.ok) caches.open(CACHE).then(c => c.put(key, r.clone()));
return r;
}).catch(() => {});
return cached || revalidate;
});
}
const NET_WAIT_MS = 4000;
const NET_HARD_MS = 10000;
const NET_SLOW_MS = 60000, NET_SLOW_WAIT_MS = 300;
let netSlowUntil = 0;
const netIsSlow = () => Date.now() < netSlowUntil;
function fetchAndStore(e, req, key, init) {
return fetch(req, init).then(r => {
if (r && r.ok) {
const copy = r.clone();
e.waitUntil(caches.open(CACHE).then(ca => ca.put(key, copy)).catch(() => {}));
}
return r;
});
}
function netOrCache(e, net, exactCached, anyCached, hardMs) {
e.waitUntil(net.catch(() => {}));
return new Promise(resolve => {
let done = false, timer = null, hard = null;
const answer = r => { if (done) return; done = true; clearTimeout(timer); clearTimeout(hard); resolve(r); };
timer = setTimeout(() => anyCached().then(c => { if (c && !done) { netSlowUntil = Date.now() + NET_SLOW_MS; answer(c); } }).catch(() => {}), netIsSlow() ? NET_SLOW_WAIT_MS : NET_WAIT_MS);
if (hardMs) hard = setTimeout(() => exactCached().then(c => answer(c || Response.error())).catch(() => answer(Response.error())), netIsSlow() ? Math.min(hardMs, 5000) : hardMs);
net.then(
r => { if (r && r.ok) netSlowUntil = 0; return (r && (r.ok || r.type === 'opaqueredirect')) ? answer(r) : exactCached().then(c => answer(c || r)); },
() => anyCached().then(c => answer(c || Response.error()))
).catch(() => answer(Response.error()));
});
}
function networkFirst(e, req) {
const key = cacheKey(req), cached = () => caches.match(key);
return netOrCache(e, fetchAndStore(e, req, key), cached, cached, NET_HARD_MS);
}
self.addEventListener('install', e => {
e.waitUntil(
caches.open(CACHE).then(cache => {
const fresh = u => new Request(u, { cache: 'reload' });
const soft = u => cache.add(fresh(u)).catch(() => {});
return Promise.all([cache.add(fresh(SHELL)), cache.add(fresh('gate.js'))])
.then(() => Promise.race([new Promise(r => setTimeout(r, 20000)), Promise.all([
soft('manifest.json'),
soft('sales.js'),
soft('shifts.js'),
soft('returns.js'),
soft('qrcode.js'),
soft('barcode.js'),
soft('sheet.js'),
soft('ooxml.js'),
soft('pos.html'),
cache.add(FONTS_CSS).catch(() => {})
])]))
.then(() => self.skipWaiting());
})
);
});
self.addEventListener('activate', e => {
e.waitUntil(
caches.keys()
.then(keys => Promise.all(
keys.filter(k => k !== CACHE).map(k => caches.delete(k))
))
.then(() => self.clients.claim())
.then(() => {
return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
.then(clients => {
clients.forEach(client =>
client.postMessage({ type: 'NEW_VERSION', version: CACHE })
);
});
})
);
});
self.addEventListener('fetch', e => {
const req = e.request;
const url = req.url;
if (req.method !== 'GET') return;
if (/\.apk(\?|#|$)/i.test(url)) return;
if (
url.includes('firebaseio.com') ||
url.includes('googleapis.com/identitytoolkit') ||
url.includes('securetoken.googleapis.com') ||
url.includes('firebaseinstallations') ||
url.includes('firebase')
) {
return;
}
if (req.mode === 'navigate' && /[?&]till=1(&|$)/.test(url)) {
e.respondWith(caches.open(CACHE).then(c => c.match(SHELL)).then(c => c || fetch(req)));
return;
}
if (req.mode === 'navigate') {
const key = cacheKey(req);
e.respondWith(netOrCache(e, fetchAndStore(e, req, key, { cache: 'no-store' }),
() => caches.match(key),
() => caches.match(key).then(cached => cached || caches.match(SHELL))));
return;
}
if (url.includes('fonts.gstatic.com') || url.includes('fonts.googleapis.com')) {
e.respondWith(cacheFirst(req));
return;
}
if (/\/(gate|sales|shifts|returns|barcode|qrcode|sheet|ooxml)\.js(\?|$)/.test(url)) {
e.respondWith(networkFirst(e, req));
return;
}
if (url.includes('manifest.json')) {
e.respondWith(networkFirst(e, req));
return;
}
});
self.addEventListener('push', e => {
let d = {}; try { d = e.data.json(); } catch (x) {}
e.waitUntil(self.registration.showNotification(d.title || 'My Depot Master', { body: d.body || 'Something is waiting for you.', tag: d.tag }));
});
self.addEventListener('notificationclick', e => {
e.notification.close();
e.waitUntil(self.clients.matchAll({ type: 'window' }).then(w => w.length ? w[0].focus() : self.clients.openWindow('./')));
});
