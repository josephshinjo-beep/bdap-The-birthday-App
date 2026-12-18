// Helpers for serving private Supabase Storage media through /media/<bucket>/<path>.

export const MEDIA_BUCKETS = ["upi-qr", "wish-media", "avatars"] as const;
export type MediaBucket = (typeof MEDIA_BUCKETS)[number];

const MEDIA_BUCKET_SET = new Set<string>(MEDIA_BUCKETS);
const LEGACY_PUBLIC_RE = /^https?:\/\/[^/]+\/storage\/v1\/object\/public\/(upi-qr|wish-media|avatars)\/([^?#]+)(?:[?#].*)?$/;
const SAFE_MEDIA_PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9._-]+\.(?:png|jpg|jpeg|webp)$/i;

export function isMediaBucket(value: string): value is MediaBucket {
  return MEDIA_BUCKET_SET.has(value);
}

/** Build the edge-cached same-origin media URL for a stored bucket object. */
export function mediaUrl(bucket: MediaBucket, path: string): string {
  const clean = path.replace(/^\/+/, "");
  return `/media/${bucket}/${clean}`;
}

/** Validate bucket + `<uuid>/<filename>.<ext>` path before hitting Supabase Storage. */
export function isAllowedMediaPath(bucket: string, path: string): bucket is MediaBucket {
  if (!isMediaBucket(bucket)) return false;
  if (!path || path.includes("..")) return false;
  return SAFE_MEDIA_PATH_RE.test(path);
}

/** Validate a stored/submitted `/media/<bucket>/<uuid>/<filename>.<ext>` URL. */
export function isAllowedMediaUrl(url: string | null | undefined, expectedBucket?: MediaBucket): url is string {
  if (!url || typeof url !== "string" || url.length > 300 || url.includes("..")) return false;
  if (!url.startsWith("/media/")) return false;
  const rest = url.slice("/media/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return false;
  const bucket = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  if (expectedBucket && bucket !== expectedBucket) return false;
  return isAllowedMediaPath(bucket, path);
}

/** Rewrite legacy Supabase public bucket URLs to `/media/<bucket>/<path>`. */
export function toProxyMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = LEGACY_PUBLIC_RE.exec(url);
  if (m && m[1] && m[2]) {
    let decoded = m[2];
    try {
      decoded = decodeURIComponent(m[2]);
    } catch {
      // keep raw path segment if malformed encoding
    }
    return `/media/${m[1]}/${decoded}`;
  }
  return url;
}
