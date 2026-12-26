/* Freedomscan service worker (§8.10 PWA). Generated at build time from sw/sw.template.js, which gets
   the list of files of this build.
   - Precaches the app shell and every built asset, so local mode works offline.
   - Navigations: network first, cached shell when offline.
   - Hashed assets, and what pdf.js fetches for some papers (/pdfjs/): cache first.
   - API calls (/v1/*, other origins) are never cached: documents stay where the user put them.
   - On a server that serves this app itself, the pages behind links and the one that lets an AI in are not part of it. */
const PRECACHE = __PRECACHE__;
const CACHE = `fs-shell-${PRECACHE.version}`;
const scope = new URL(self.registration.scope);
const shellUrl = new URL("./", scope).href;
const NOT_THE_APP = /^\/(?:v1|s|r|h|portal|oauth|mcp|\.well-known)\//;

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
  if (url.origin !== scope.origin || NOT_THE_APP.test(url.pathname)) return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // (the licence texts open like a page, too: kept as "the app" they would be all there is offline)
          if (res.ok && res.headers.get("content-type")?.startsWith("text/html")) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(shellUrl, copy));
          }
          return res;
        })
        .catch(() => caches.match(shellUrl, { ignoreVary: true })),
    );
    return;
  }
  // Scripts ask with an Origin header, the list above was fetched without: with "Vary: Origin" they would never meet.
  event.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && /\/(?:assets|pdfjs)\//.test(url.pathname)) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
