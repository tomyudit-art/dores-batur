// Service worker: lets the game install as an app and open without internet.
// Online features (leaderboard, races) still need a connection.
const CACHE = "dores-batur-v7";
const CORE = [
  "./", "./index.html", "./config.js", "./online-firebase.js", "./manifest.json", "./nino.html",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png",
  "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (/firebase|googleapis\.com\/identitytoolkit|securetoken/.test(url.href) && !/gstatic\.com\/firebasejs/.test(url.href)) return; // live data: never cache
  if (url.origin === location.origin) {
    // the game's own files: newest from the network, cached copy when offline
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
  } else {
    // libraries and fonts: cached copy first
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((n) => { const c = n.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return n; })));
  }
});
