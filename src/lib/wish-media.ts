import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayIST } from "@/lib/dates";
import { WISH_MEDIA_BUCKET, wishMediaPath } from "@/lib/wish-media-url";

/** Keep birthday wall photos for 1.5 years (548 days) after the birthday. */
export const WISH_PHOTO_RETENTION_DAYS = 548;

interface SweepResult {
  expired: number;
  removed: number;
  orphans: number;
}

async function removeInChunks(admin: SupabaseClient, paths: string[]) {
  const removed = new Set<string>();
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { error } = await admin.storage.from(WISH_MEDIA_BUCKET).remove(chunk);
    if (!error) for (const path of chunk) removed.add(path);
  }
  return removed;
}

/**
 * Delete wall photos/stickers once 1.5 years (548 days) have passed since the
 * birthday, plus any files whose note was deleted. Runs from /api/cron/reminders;
 * safe to call repeatedly.
 */
export async function cleanupWishMedia(admin: SupabaseClient): Promise<SweepResult> {
  const result: SweepResult = { expired: 0, removed: 0, orphans: 0 };
  const cutoff = addDays(todayIST(), -WISH_PHOTO_RETENTION_DAYS);

  // 1. Pictures on walls older than 1.5 years.
  const { data: expired, error } = await admin
    .from("wishes")
    .select("id, image_url, celebrations!inner(celebration_date)")
    .not("image_url", "is", null)
    .lt("celebrations.celebration_date", cutoff);
  if (error) {
    // Before the wish-photos migration the column doesn't exist: nothing to do.
    if (error.code === "42703") return result;
    throw new Error(error.message);
  }

  const rows = (expired ?? []) as { id: string; image_url: string | null }[];
  const expiredPaths = rows.map((r) => r.image_url && wishMediaPath(r.image_url)).filter((p): p is string => Boolean(p));
  result.expired = rows.length;
  if (rows.length > 0) {
    const removed = await removeInChunks(admin, expiredPaths);
    result.removed += removed.size;
    // Only forget a URL once its file is actually gone, so a failed delete retries.
    const clearIds = rows
      .filter((r) => {
        const path = r.image_url && wishMediaPath(r.image_url);
        return !path || removed.has(path);
      })
      .map((r) => r.id);
    if (clearIds.length > 0) {
      const { error: clearError } = await admin.from("wishes").update({ image_url: null }).in("id", clearIds);
      if (clearError) throw new Error(clearError.message);
    }
  }

  // 2. Files under nobody's note (deleted while still on the wall). Give them a
  //    day's grace so an upload that is still in flight is never pulled away.
  const { data: live, error: liveError } = await admin.from("wishes").select("image_url").not("image_url", "is", null);
  if (liveError) {
    if (liveError.code === "42703") return result;
    throw new Error(liveError.message);
  }
  const referenced = new Set(
    ((live ?? []) as { image_url: string | null }[])
      .map((r) => r.image_url && wishMediaPath(r.image_url))
      .filter((p): p is string => Boolean(p)),
  );

  const { data: top } = await admin.storage.from(WISH_MEDIA_BUCKET).list("", { limit: 1000 });
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const orphanPaths: string[] = [];
  for (const folder of (top ?? []).filter((x) => !x.id)) {
    const { data: files } = await admin.storage.from(WISH_MEDIA_BUCKET).list(folder.name, { limit: 1000 });
    for (const file of files ?? []) {
      const path = `${folder.name}/${file.name}`;
      if (referenced.has(path)) continue;
      if (file.created_at && Date.parse(file.created_at) > dayAgo) continue;
      orphanPaths.push(path);
    }
  }
  result.orphans = orphanPaths.length;
  result.removed += (await removeInChunks(admin, orphanPaths)).size;

  return result;
}
