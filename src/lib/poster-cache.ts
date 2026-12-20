import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIST } from "@/lib/dates";

export const POSTER_CACHE_BUCKET = "poster-cache";
/** Delete cached posters if nobody opens them for 2 days. */
export const POSTER_IDLE_TTL_MS = 2 * 24 * 60 * 60 * 1000;

interface PosterCacheRow {
  celebration_id: string;
  theme: string;
  wish_hash: string;
  storage_path: string;
}

export async function readCachedPoster(
  admin: SupabaseClient,
  celebrationId: string,
  theme: string,
  wishHash: string,
): Promise<ArrayBuffer | null> {
  try {
    const { data: row, error } = await admin
      .from("poster_cache")
      .select("wish_hash, storage_path")
      .eq("celebration_id", celebrationId)
      .eq("theme", theme)
      .maybeSingle();

    if (error || !row) return null;
    const entry = row as Pick<PosterCacheRow, "wish_hash" | "storage_path">;
    if (entry.wish_hash !== wishHash) return null;

    const { data: blob, error: dlErr } = await admin.storage
      .from(POSTER_CACHE_BUCKET)
      .download(entry.storage_path);
    if (dlErr || !blob) return null;

    // Reset the 2-day inactivity clock when someone opens this poster.
    void admin
      .from("poster_cache")
      .update({ last_opened_at: new Date().toISOString() })
      .eq("celebration_id", celebrationId)
      .eq("theme", theme);

    return await blob.arrayBuffer();
  } catch {
    return null;
  }
}

export async function writeCachedPoster(
  admin: SupabaseClient,
  celebrationId: string,
  theme: string,
  wishHash: string,
  bytes: ArrayBuffer,
): Promise<void> {
  const storagePath = `${celebrationId}/${theme}.png`;
  const now = new Date().toISOString();
  try {
    const { error: upErr } = await admin.storage
      .from(POSTER_CACHE_BUCKET)
      .upload(storagePath, bytes, { contentType: "image/png", upsert: true });
    if (upErr) return;

    await admin.from("poster_cache").upsert(
      {
        celebration_id: celebrationId,
        theme,
        wish_hash: wishHash,
        storage_path: storagePath,
        last_opened_at: now,
      },
      { onConflict: "celebration_id,theme" },
    );
  } catch {
    // Cache write failure is non-fatal; caller still gets the rendered poster.
  }
}

async function removeInChunks(admin: SupabaseClient, paths: string[]): Promise<number> {
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { error } = await admin.storage.from(POSTER_CACHE_BUCKET).remove(chunk);
    if (!error) removed += chunk.length;
  }
  return removed;
}

/**
 * Remove cached posters once the birthday has passed (celebration_date < todayIST)
 * or when nobody has opened them within the last 2 days.
 */
export async function cleanupPosterCache(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ expired: number; removed: number }> {
  const result = { expired: 0, removed: 0 };
  const today = todayIST();
  const idleCutoff = new Date(now.getTime() - POSTER_IDLE_TTL_MS).toISOString();

  const [pastBirthdayRes, idleRes] = await Promise.all([
    admin
      .from("poster_cache")
      .select("celebration_id, theme, storage_path, celebrations!inner(celebration_date)")
      .lt("celebrations.celebration_date", today),
    admin
      .from("poster_cache")
      .select("celebration_id, theme, storage_path")
      .lt("last_opened_at", idleCutoff),
  ]);

  if (pastBirthdayRes.error) {
    if (pastBirthdayRes.error.code === "42P01") return result;
    throw new Error(pastBirthdayRes.error.message);
  }
  if (idleRes.error) {
    if (idleRes.error.code === "42P01") return result;
    throw new Error(idleRes.error.message);
  }

  const byKey = new Map<string, { celebration_id: string; theme: string; storage_path: string }>();
  for (const row of [...(pastBirthdayRes.data ?? []), ...(idleRes.data ?? [])] as Array<{
    celebration_id: string;
    theme: string;
    storage_path: string;
  }>) {
    byKey.set(`${row.celebration_id}:${row.theme}`, row);
  }

  const targets = [...byKey.values()];
  result.expired = targets.length;
  if (targets.length === 0) return result;

  result.removed = await removeInChunks(
    admin,
    targets.map((t) => t.storage_path),
  );

  for (const t of targets) {
    await admin
      .from("poster_cache")
      .delete()
      .eq("celebration_id", t.celebration_id)
      .eq("theme", t.theme);
  }

  return result;
}
