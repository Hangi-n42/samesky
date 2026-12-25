// Opens without a network after one visit. The page asks the network first, so a new version shows up on the next load.
const CACHE = 'samesky-10';
const SHELL = ['./', 'style.css', 'fonts/wanted-sans.css', 'icons/icon.svg', 'manifest.webmanifest', 'vendor/secp256k1.js',
  ...['main', 'lib', 'icons', 'sky', 'state', 'db', 'views', 'choose', 'prices', 'cards', 'demo'].map(f => `app/${f}.js`), ...['format', 'rank', 'records', 'crypto', 'sync', 'booking', 'prices', 'cities', 'receipts', 'shift', 'stays', 'weather'].map(f => `core/${f}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
// Other sites on the same github.io address keep their own caches; only ours are cleaned up.
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('samesky-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const keep = r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; };
  if (u.pathname.endsWith('.woff2')) { e.respondWith(caches.match(e.request).then(h => h || fetch(e.request).then(keep))); return; }
  const slow = new Promise(r => setTimeout(r, 4000)).then(() => caches.match(e.request, { ignoreSearch: true })).then(h => h || new Promise(() => {}));
  // no-cache: ask the server every time, so that files of two versions are never mixed.
  const net = fetch(e.request, { cache: 'no-cache' }).then(keep).catch(() => caches.match(e.request, { ignoreSearch: true }).then(h => h || Response.error()));
  e.respondWith(Promise.race([net, slow]));
});
