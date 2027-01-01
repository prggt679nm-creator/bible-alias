const CACHE = "bible-alias-v2";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/sw.js")) return;
  if (url.pathname.includes("/api/") || url.pathname.includes("/auth/")) return;
  if (request.headers.has("range")) return;

  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const index = new URL(self.registration.scope).href;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached =
      (await cache.match(request)) ||
      (request.mode === "navigate"
        ? (await cache.match(request, { ignoreSearch: true })) ||
          (await cache.match(index)) ||
          (await cache.match(new URL("index.html", index).href))
        : undefined);
    if (cached) return cached;
    throw error;
  }
}
