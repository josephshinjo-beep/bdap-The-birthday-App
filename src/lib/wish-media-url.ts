// Pure helpers for wish photos, kept apart from the server-only cleanup module
// so they can be used (and tested) anywhere.

export const WISH_MEDIA_BUCKET = "wish-media";

/** The storage path inside the bucket for a public wish-media URL. */
export function wishMediaPath(url: string): string | null {
  const marker = `/${WISH_MEDIA_BUCKET}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  const path = url.slice(at + marker.length).split("?")[0];
  if (!path) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
