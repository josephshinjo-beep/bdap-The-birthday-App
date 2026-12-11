// Pure helpers for UPI QR images stored in Supabase Storage.

export const UPI_QR_BUCKET = "upi-qr";

/** The storage path inside the bucket for a public upi-qr URL, or null for other URLs. */
export function qrStoragePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const marker = `/${UPI_QR_BUCKET}/`;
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
