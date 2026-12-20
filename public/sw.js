/* bdap service worker:
   - Caches ONE canonical HTML template per route type (e.g. /rooms/_shell,
     /rooms/_shell/manage, /rooms/_shell/surprise/_shell) and reuses it across
     all rooms to keep storage minimal.
   - Caches static UI assets (/_next/static/* JS, CSS, fonts) and images on
     device so the app opens instantaneously on slow mobile data or offline.
   - Runs Background Sync ("bdap-sync") from IndexedDB so offline changes sync
     automatically when internet returns, even if the browser is closed.
   - Handles Web Push notifications and notification taps. */

const PAGE_CACHE = "bdap-pages-v4";
const STATIC_CACHE = "bdap-static-v2";
const IMAGE_CACHE = "bdap-images-v2";
const KEEP_CACHES = new Set([PAGE_CACHE, STATIC_CACHE, IMAGE_CACHE]);

const MAX_PAGES = 24;
const MAX_STATIC = 250;
/** Enough for a class's avatars, QR codes and a birthday wall; oldest go first. */
const MAX_IMAGES = 120;
const PRECACHE_SHELLS = ["/rooms", "/join", "/create", "/me"];

const OUTBOX_DB = "bdap-offline";
const OUTBOX_STORE = "outbox";
const SYNC_TAG = "bdap-sync";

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
      precacheShells().catch(() => {});
    })(),
  );
});

/** Store one reusable design shell per route pattern rather than one per room ID. */
function canonicalPagePath(pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "rooms" && parts.length >= 2) {
    parts[1] = "_shell";
    if ((parts[2] === "surprise" || parts[2] === "wall") && parts.length >= 4) {
      parts[3] = "_shell";
    }
    if (parts[2] === "manage" && parts[3] === "celebrations" && parts.length >= 5) {
      parts[4] = "_shell";
    }
    return "/" + parts.join("/");
  }
  return pathname;
}

function isCacheableImage(request, url) {
  if (url.origin === self.location.origin) {
    return request.destination === "image" || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/media/");
  }
  // Legacy Supabase storage public objects (avatars, UPI QR codes, wish media).
  // Skip third-party hosts like lh3.googleusercontent.com so the browser handles
  // them directly without opaque SW cache failures.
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
      const key = self.location.origin + canonicalPagePath(path);
      if (await cache.match(key)) return;
      const res = await fetch(self.location.origin + path, { credentials: "same-origin" });
      if (res && res.ok && !res.redirected && isHtml(res)) {
        const html = await res.clone().text();
        await cache.put(key, res);
        await warmStaticAssets(extractStaticAssets(html));
      }
    }),
  );
  await trim(cache, MAX_PAGES);
}

async function notifyClients(msg) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage(msg);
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
    <h1>Turn on internet to get details</h1>
    <p>This page isn&apos;t saved on your device yet. Reconnect and try again.</p>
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
          if (response && (response.ok || response.type === "opaque")) {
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

  // 3. Page HTML navigations: one canonical template per route type,
  //    Stale-While-Revalidate so saved designs load immediately across all rooms.
  if (request.mode === "navigate" && url.origin === self.location.origin) {
    const pageKey = url.origin + canonicalPagePath(url.pathname);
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
                await notifyClients({ type: "BDAP_UPDATE_READY" });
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

// --- Background Sync for offline mutations (works even when browser is closed) ---

function openOutboxDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(OUTBOX_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function flushOutboxInWorker() {
  const db = await openOutboxDb();
  try {
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, "readonly");
      const req = tx.objectStore(OUTBOX_STORE).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => a.createdAt - b.createdAt));
      req.onerror = () => reject(req.error);
    });
    if (!items.length) return;

    const res = await fetch("/api/offline-sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ items }),
    });
    if (!res.ok) throw new Error("sync_http_" + res.status);
    const body = await res.json();
    const doneIds = (body.results || []).filter((r) => r.ok || r.permanent).map((r) => r.id);

    if (doneIds.length > 0) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE, "readwrite");
        const store = tx.objectStore(OUTBOX_STORE);
        for (const id of doneIds) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      await notifyClients({ type: "BDAP_SYNC_COMPLETE", count: doneIds.length });
    }
    const remaining = items.length - doneIds.length;
    if (remaining > 0) throw new Error("sync_incomplete");
  } finally {
    db.close();
  }
}

self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(flushOutboxInWorker());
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
