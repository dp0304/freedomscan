/* Freedomscan service worker (§8.10 PWA). Generated at build time from sw/sw.template.js:
   __PRECACHE__ is replaced with { version, files } for this build.
   - Precaches the app shell and every built asset, so local mode works offline.
   - Navigations: network first, cached shell when offline.
   - Hashed assets: cache first.
   - API calls (/v1/*, other origins) are never cached: documents stay where the user put them. */
const PRECACHE = __PRECACHE__;
const CACHE = `fs-shell-${PRECACHE.version}`;
const scope = new URL(self.registration.scope);
const shellUrl = new URL("./", scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([shellUrl, ...PRECACHE.files.map((f) => new URL(f, scope).href)]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("fs-shell-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || url.pathname.startsWith("/v1/")) return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          if (res.ok) caches.open(CACHE).then((c) => c.put(shellUrl, copy));
          return res;
        })
        .catch(() => caches.match(shellUrl)),
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.includes("/assets/")) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
