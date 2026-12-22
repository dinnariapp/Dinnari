const CACHE = "dinari-shell-v26";
const SHELL = [
  "./",
  "./index.html",
  "./home.html",
  "./privacy.html",
  "./terms.html",
  "./tailwind.css",
  "./tailwind.css?v=22",
  "./fonts.css",
  "./lucide.min.js",
  "./engine2.js",
  "./subscriptions.js",
  "./cloud.js",
  "./ui.js",
  "./features.js",
  "./reminders.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./fonts/cairo-arabic-400-normal.woff2",
  "./fonts/cairo-arabic-700-normal.woff2",
  "./fonts/cairo-arabic-800-normal.woff2",
  "./fonts/cairo-latin-400-normal.woff2",
  "./fonts/cairo-latin-700-normal.woff2"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE).then(cache =>
      Promise.allSettled(
        SHELL.map(url =>
          fetch(new Request(url, { cache: "reload" }))
            .then(res => (res && res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const isPage = req.mode === "navigate" || url.pathname.endsWith(".html");
  if (isPage) {
    e.respondWith(
      fetch(req, { cache: "no-store" })
        .then(r => {
          if (r && r.ok) caches.open(CACHE).then(c => c.put(req, r.clone()));
          return r;
        })
        .catch(() => caches.match(req).then(r => r || caches.match("./index.html")))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(r => r || fetch(req).then(n => {
      if (n && n.ok) caches.open(CACHE).then(c => c.put(req, n.clone()));
      return n;
    }))
  );
});