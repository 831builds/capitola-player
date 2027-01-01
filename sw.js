// Keeps a copy of this page on the phone so it opens with no connection.
const MINE = 'capitola-player-', NAME = MINE + '17c5d3e952da';
const FILES = ["./","./app.js","./game.js","./icon-192.png","./icon-512.png","./index.html","./manifest.webmanifest","./store.js","./style.css","./worklet.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
// Only clears this page's own old copies: other sites on the same address keep theirs.
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(MINE) && k !== NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => { if (e.request.method === 'GET') e.respondWith(caches.open(NAME).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request))); });
