// Helpers for user-uploaded avatars in Supabase Storage.

export const AVATARS_BUCKET = "avatars";

/** The storage path inside the bucket for a public avatar URL, or null for external URLs (e.g. Google). */
export function avatarStoragePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const marker = `/${AVATARS_BUCKET}/`;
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
