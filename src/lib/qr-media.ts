import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UPI_QR_BUCKET, qrStoragePath } from "@/lib/qr-url";

interface QrSweepResult {
  orphans: number;
  removed: number;
}

const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Legacy cleanup: QR images are no longer saved (payment QRs are generated
 * from the UPI ID and qr_image_url was cleared), so every file left in the
 * upi-qr bucket is an orphan. The 24-hour grace window stays so nothing
 * in flight is removed early; once the bucket is empty this is a no-op.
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
