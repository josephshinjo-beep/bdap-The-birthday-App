/* bdap service worker: pushes its link when tapped, and keeps images on disk
   so avatars, QR codes and wall photos open instantly on a slow connection. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const IMAGE_CACHE = "bdap-images-v1";
/** Enough for a class's avatars, QR codes and a birthday wall; oldest go first. */
const MAX_IMAGES = 120;

function isCacheableImage(request, url) {
  if (request.destination === "image") return true;
  if (url.origin === self.location.origin) return url.pathname.startsWith("/icons/");
  // Supabase storage public objects (avatars, UPI QR codes, wish media).
  return url.pathname.includes("/storage/v1/object/public/");
}

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_IMAGES) return;
  await Promise.all(keys.slice(0, keys.length - MAX_IMAGES).map((key) => cache.delete(key)));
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
  if (!isCacheableImage(request, url)) return;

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
              .then(() => trim(cache))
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
