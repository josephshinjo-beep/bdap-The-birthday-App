// Google profile-photo URLs from Supabase user_metadata.
// Owner decision: the Google URL is stored in profiles.avatar_url and
// displayed directly from Google's host (no download, no storage copy, so
// avatars don't consume Supabase Storage). Only the exact
// lh3.googleusercontent.com host is allowlisted, in code, CSP img-src, and
// the DB check constraint; uploads still go through /media/avatars/.
import { isAllowedMediaUrl } from "./media-url";

export const GOOGLE_AVATAR_HOST = "lh3.googleusercontent.com";

/** True only for https URLs on exactly lh3.googleusercontent.com (no credentials, no custom port). */
export function isGoogleAvatarUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === GOOGLE_AVATAR_HOST &&
    !url.username &&
    !url.password &&
    !url.port
  );
}

/** The validated Google photo URL from auth user_metadata, or null. */
export function googleAvatarFromMetadata(
  meta: Record<string, unknown> | null | undefined,
): string | null {
  if (!meta) return null;
  for (const key of ["avatar_url", "picture"]) {
    const value = meta[key];
    if (isGoogleAvatarUrl(value)) return value;
  }
  return null;
}

/** Displayable avatar: an uploaded /media/avatars/ URL or a Google photo URL. */
export function isAllowedAvatarUrl(url: string | null | undefined): url is string {
  return isAllowedMediaUrl(url, "avatars") || isGoogleAvatarUrl(url);
}
