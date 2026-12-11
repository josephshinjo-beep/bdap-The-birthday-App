import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UPI_QR_BUCKET, qrStoragePath } from "@/lib/qr-url";

interface QrSweepResult {
  orphans: number;
  removed: number;
}

const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Remove uploaded UPI QR files that are no longer referenced by any room_upi_accounts
 * row (for example, replaced QRs uploaded by another admin or abandoned drafts).
 * Gives recent uploads a 24-hour grace window so in-flight room creation is safe.
 */
export async function cleanupQrMedia(admin: SupabaseClient): Promise<QrSweepResult> {
  const result: QrSweepResult = { orphans: 0, removed: 0 };

  const { data: live, error: liveError } = await admin
    .from("room_upi_accounts")
    .select("qr_image_url")
    .not("qr_image_url", "is", null);
  if (liveError) throw new Error(liveError.message);

  const referenced = new Set(
    ((live ?? []) as { qr_image_url: string | null }[])
      .map((r) => qrStoragePath(r.qr_image_url))
      .filter((p): p is string => Boolean(p)),
  );

  const { data: top } = await admin.storage.from(UPI_QR_BUCKET).list("", { limit: 1000 });
  const cutoff = Date.now() - ORPHAN_GRACE_MS;
  const orphanPaths: string[] = [];

  for (const folder of (top ?? []).filter((x) => !x.id)) {
    const { data: files } = await admin.storage.from(UPI_QR_BUCKET).list(folder.name, { limit: 1000 });
    for (const file of files ?? []) {
      const path = `${folder.name}/${file.name}`;
      if (referenced.has(path)) continue;
      if (file.created_at && Date.parse(file.created_at) > cutoff) continue;
      orphanPaths.push(path);
    }
  }

  result.orphans = orphanPaths.length;
  for (let i = 0; i < orphanPaths.length; i += 100) {
    const chunk = orphanPaths.slice(i, i + 100);
    const { error } = await admin.storage.from(UPI_QR_BUCKET).remove(chunk);
    if (!error) result.removed += chunk.length;
  }

  return result;
}
