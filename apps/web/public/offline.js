// Only store the logged-out HTML shell and fingerprinted assets. Never cache the API.
const cacheName = "yomu-shell-v1";
const asset = (url) => {
  const parsed = new URL(url);
  return (
    parsed.origin === location.origin && parsed.pathname.startsWith("/assets/")
  );
};
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.add("/"))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim())
);
self.addEventListener("message", (event) => {
  if (!Array.isArray(event.data)) {
    return;
  }
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll([...new Set(event.data.filter(asset))]))
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== location.origin || request.method !== "GET") {
    return;
  }
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(fetch(request).catch(() => caches.match("/")));
  } else if (asset(request.url)) {
    event.respondWith(
      caches.match(request).then(async (cached) => {
        if (cached) {
          return cached;
        }
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(cacheName);
          await cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
