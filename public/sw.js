/* bdap service worker:
   - Caches the app's UI shell (HTML pages, JS/CSS/font bundles) and images on
     device so repeat opens load instantaneously on slow mobile data, while
     database reads stay fresh via Supabase/client cache.
   - Refreshes cached pages in the background; when a new deploy changes static
     UI assets, pre-caches them and notifies open tabs to refresh.
   - Handles Web Push notifications and notification taps. */

const PAGE_CACHE = "bdap-pages-v2";
const STATIC_CACHE = "bdap-static-v2";
const IMAGE_CACHE = "bdap-images-v1";
const KEEP_CACHES = new Set([PAGE_CACHE, STATIC_CACHE, IMAGE_CACHE]);

const MAX_PAGES = 40;
const MAX_STATIC = 250;
/** Enough for a class's avatars, QR codes and a birthday wall; oldest go first. */
const MAX_IMAGES = 120;
const PRECACHE_SHELLS = ["/", "/rooms", "/join", "/create", "/me"];

const IS_LOCAL = self.location.hostname === "localhost" || self.location.hostname === "127.0.0.1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith("bdap-") && !KEEP_CACHES.has(n))
          .map((n) => caches.delete(n)),
      );
      await self.clients.claim();
      // Warm core shells best-effort without blocking activation.
      precacheShells().catch(() => {});
    })(),
  );
});

function isCacheableImage(request, url) {
  if (request.destination === "image") return true;
  if (url.origin === self.location.origin) return url.pathname.startsWith("/icons/");
  // Supabase storage public objects (avatars, UPI QR codes, wish media).
  return url.pathname.includes("/storage/v1/object/public/");
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/payment-confirmed.mp3"
  );
}

function isHtml(response) {
  const ct = response.headers.get("content-type") || "";
  return ct.includes("text/html");
}

function extractStaticAssets(html) {
  const urls = new Set();
  const re = /["'](\/_next\/static\/[^"'\s<>]+)["']/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    urls.add(m[1]);
  }
  return [...urls];
}

async function trim(cache, max) {
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map((key) => cache.delete(key)));
}

async function warmStaticAssets(paths) {
  if (!paths.length) return;
  const cache = await caches.open(STATIC_CACHE);
  await Promise.allSettled(
    paths.map(async (path) => {
      const assetUrl = new URL(path, self.location.origin).href;
      const existing = await cache.match(assetUrl);
      if (existing) return;
      const res = await fetch(assetUrl);
      if (res && res.ok) {
        await cache.put(assetUrl, res);
      }
    }),
  );
  await trim(cache, MAX_STATIC);
}

async function precacheShells() {
  const cache = await caches.open(PAGE_CACHE);
  await Promise.allSettled(
    PRECACHE_SHELLS.map(async (path) => {
      const key = self.location.origin + path;
      if (await cache.match(key)) return;
      const res = await fetch(key, { credentials: "same-origin" });
      if (res && res.ok && !res.redirected && isHtml(res)) {
        const html = await res.clone().text();
        await cache.put(key, res);
        await warmStaticAssets(extractStaticAssets(html));
      }
    }),
  );
  await trim(cache, MAX_PAGES);
}

async function notifyUpdateReady() {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ type: "BDAP_UPDATE_READY" });
  }
}

function offlineFallback() {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Offline · bdap</title>
  <style>
    body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#fff8ec;color:#221b3a;font-family:system-ui,-apple-system,sans-serif}
    .card{max-width:360px;width:100%;background:#fffdf8;border:2px solid #efe3cf;border-radius:18px;padding:24px;text-align:center}
    h1{margin:0 0 8px;font-size:22px;color:#2a1f4f}
    p{margin:0 0 16px;font-size:14px;color:#6b6385;line-height:1.5}
    button{min-height:44px;padding:10px 18px;border:2px solid #2a1f4f;border-radius:12px;background:#2a1f4f;color:#fffaf3;font:inherit;font-weight:700;cursor:pointer;box-shadow:0 4px 0 #ff4f7b}
  </style>
</head>
<body>
  <main class="card">
    <h1>You&apos;re offline</h1>
    <p>This page hasn&apos;t been saved on your device yet. Reconnect and try again.</p>
    <button type="button" onclick="location.reload()">Try again</button>
  </main>
</body>
</html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Never intercept API routes or OAuth callbacks.
  if (url.origin === self.location.origin && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/"))) {
    return;
  }

  // 1. Images (avatars, QR codes, wall photos, app icons): Cache-First.
  if (isCacheableImage(request, url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(IMAGE_CACHE);
        const hit = await cache.match(request, { ignoreVary: true });
        if (hit) return hit;
        try {
          const response = await fetch(request);
          // Opaque (cross-origin, no-cors) responses have status 0 but are still usable.
          if (response && (response.ok || response.type === "opaque")) {
            // Store a copy without making the page wait for the disk write.
            event.waitUntil(
              cache
                .put(request, response.clone())
                .then(() => trim(cache, MAX_IMAGES))
                .catch(() => {}),
            );
          }
          return response;
        } catch (error) {
          const stale = await cache.match(request, { ignoreVary: true });
          if (stale) return stale;
          throw error;
        }
      })(),
    );
    return;
  }

  // 2. Same-origin UI static assets (/_next/static/* JS, CSS, fonts, manifest, audio).
  if (url.origin === self.location.origin && isStaticAsset(url.pathname)) {
    const immutable = url.pathname.startsWith("/_next/static/") && !IS_LOCAL;
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await cache.match(request, { ignoreVary: true });
        if (hit) {
          if (!immutable) {
            event.waitUntil(
              fetch(request)
                .then((res) => (res && res.ok ? cache.put(request, res).then(() => trim(cache, MAX_STATIC)) : undefined))
                .catch(() => {}),
            );
          }
          return hit;
        }
        const response = await fetch(request);
        if (response && response.ok) {
          event.waitUntil(
            cache
              .put(request, response.clone())
              .then(() => trim(cache, MAX_STATIC))
              .catch(() => {}),
          );
        }
        return response;
      })(),
    );
    return;
  }

  // 3. Page HTML navigations: Stale-While-Revalidate so saved pages open
  //    immediately while checking for new deploys in the background.
  if (request.mode === "navigate" && url.origin === self.location.origin) {
    const pageKey = url.origin + url.pathname;
    event.respondWith(
      (async () => {
        const cache = await caches.open(PAGE_CACHE);
        const hit = await cache.match(pageKey);
        const oldAssetsPromise = hit
          ? hit
              .clone()
              .text()
              .then(extractStaticAssets)
              .catch(() => [])
          : null;

        const refreshPage = async () => {
          const response = await fetch(request);
          if (response && response.redirected) {
            try {
              if (new URL(response.url).pathname === "/login") {
                await cache.delete(pageKey);
              }
            } catch {}
            return response;
          }
          if (response && response.ok && isHtml(response)) {
            const freshHtml = await response.clone().text();
            const freshAssets = extractStaticAssets(freshHtml);
            await cache.put(pageKey, response.clone());
            await trim(cache, MAX_PAGES);
            await warmStaticAssets(freshAssets);
            if (oldAssetsPromise) {
              const oldSet = new Set(await oldAssetsPromise);
              if (freshAssets.some((a) => !oldSet.has(a))) {
                await notifyUpdateReady();
              }
            }
          }
          return response;
        };

        if (hit) {
          event.waitUntil(refreshPage().catch(() => {}));
          return hit;
        }

        try {
          return await refreshPage();
        } catch {
          return offlineFallback();
        }
      })(),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "bdap", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "bdap";
  const priority = Boolean(data.priority);
  // Priority (birthday reminders): stays on screen until dismissed, vibrates,
  // and re-alerts if an older one with the same tag is still showing.
  event.waitUntil(
    self.registration.showNotification(priority ? "🎂 " + title : title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.tag || undefined,
      renotify: priority && Boolean(data.tag),
      requireInteraction: priority,
      silent: false,
      vibrate: priority ? [220, 90, 220, 90, 420] : [120],
      timestamp: Date.now(),
      actions: priority && data.url ? [{ action: "open", title: "Open" }] : [],
      data: { url: data.url || "/rooms" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "/rooms";
  // Only open pages on this site.
  const target = new URL(raw, self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/rooms";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
