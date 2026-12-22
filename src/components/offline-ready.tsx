import { useEffect } from "react";

const CACHE = "bible-alias-v2";

function localUrls() {
  const base = new URL(import.meta.env.BASE_URL || "/", location.origin);
  const urls = new Set<string>([base.href]);
  const add = (value: string | null) => {
    if (!value) return;
    try {
      const url = new URL(value, location.origin);
      if (url.origin !== location.origin) return;
      if (url.pathname.endsWith("/sw.js") || url.pathname.includes("/api/") || url.pathname.includes("/auth/")) {
        return;
      }
      urls.add(url.href);
    } catch {
      /* skip a malformed url */
    }
  };
  if (location.href.startsWith(base.href)) add(location.href);
  for (const el of document.querySelectorAll("script[src], link[href]")) {
    add(el.getAttribute("src") || el.getAttribute("href"));
  }
  for (const entry of performance.getEntriesByType("resource")) add(entry.name);
  return [...urls];
}

let warming = false;
let queued = false;

async function warmCache() {
  if (!("caches" in window)) return;
  if (warming) {
    queued = true;
    return;
  }
  warming = true;
  try {
    do {
      queued = false;
      const cache = await caches.open(CACHE);
      await Promise.all(
        localUrls().map(async (url) => {
          if (await cache.match(url)) return;
          try {
            const response = await fetch(url);
            if (response.ok && !(await cache.match(url))) await cache.put(url, response);
          } catch {
            /* already offline, or this file can be saved on the next visit */
          }
        }),
      );
    } while (queued);
  } finally {
    warming = false;
  }
}

/** Saves the game on the phone after one online visit, then serves it with no network. */
export function OfflineReady() {
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    }
    void warmCache();
    window.addEventListener("load", () => void warmCache(), { once: true });
    const observer = new PerformanceObserver(() => void warmCache());
    observer.observe({ type: "resource", buffered: true });
    return () => observer.disconnect();
  }, []);
  return null;
}
