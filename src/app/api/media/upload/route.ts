// Authenticated server-side upload proxy for user images (avatars, wish-media).
// UPI QR images are never saved: payment QRs are generated from the UPI ID.
// Validates CSRF origin, auth, bucket limits, and actual magic bytes before writing to Storage,
// preventing disguised HTML/SVG uploads even if a client fakes Content-Type.
import { NextResponse, type NextRequest } from "next/server";
import { isSameSiteOrigin } from "@/lib/auth-guard";
import { detectImageType } from "@/lib/image-bytes";
import { isAllowedMediaPath, isMediaBucket, mediaUrl, type MediaBucket } from "@/lib/media-url";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";

const MAX_BYTES: Record<MediaBucket, number> = {
  avatars: 2 * 1024 * 1024,
  "upi-qr": 2 * 1024 * 1024,
  "wish-media": 5 * 1024 * 1024,
};

const CACHE_CONTROL: Record<MediaBucket, string> = {
  avatars: "31536000",
  "upi-qr": "31536000",
  "wish-media": "2592000",
};

const SAFE_SCOPE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function POST(request: NextRequest) {
  if (!hasSupabase || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Uploads aren't set up on this server." }, { status: 500 });
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in again to upload." }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload payload." }, { status: 400 });
  }

  const bucketRaw = form.get("bucket");
  const scopeRaw = form.get("scope");
  const replaceRaw = form.get("replaceUrl");
  const file = form.get("file");

  if (typeof bucketRaw !== "string" || !isMediaBucket(bucketRaw)) {
    return NextResponse.json({ error: "Invalid upload target." }, { status: 400 });
  }
  if (bucketRaw === "upi-qr") {
    return NextResponse.json({ error: "QR images are not saved. Payment QRs are generated from the UPI ID." }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Choose an image to upload." }, { status: 400 });
  }

  const maxBytes = MAX_BYTES[bucketRaw];
  if (file.size <= 0 || file.size > maxBytes) {
    return NextResponse.json({ error: "That image is too large." }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > maxBytes) {
    return NextResponse.json({ error: "That image is too large." }, { status: 400 });
  }

  const detected = detectImageType(bytes);
  if (!detected) {
    return NextResponse.json({ error: "Only valid PNG, JPG, or WebP images are allowed." }, { status: 400 });
  }

  const scope =
    typeof scopeRaw === "string" && SAFE_SCOPE_RE.test(scopeRaw)
      ? scopeRaw
      : bucketRaw === "avatars"
        ? "avatar"
        : "upload";
  const path = `${user.id}/${scope}-${crypto.randomUUID()}.${detected.ext}`;

  const admin = getAdminSupabase();
  const { error: uploadErr } = await admin.storage.from(bucketRaw).upload(path, bytes, {
    contentType: detected.mime,
    cacheControl: CACHE_CONTROL[bucketRaw],
    upsert: false,
  });
  if (uploadErr) {
    console.error("media upload failed", uploadErr.message);
    return NextResponse.json({ error: "Couldn't save that image. Try again." }, { status: 500 });
  }

  // Only allow deleting a previous file owned by this user in the same bucket.
  if (typeof replaceRaw === "string" && replaceRaw.startsWith(`/media/${bucketRaw}/`)) {
    const oldPath = replaceRaw.slice(`/media/${bucketRaw}/`.length);
    if (oldPath !== path && oldPath.startsWith(`${user.id}/`) && isAllowedMediaPath(bucketRaw, oldPath)) {
      await admin.storage.from(bucketRaw).remove([oldPath]).catch(() => {});
    }
  }

  return NextResponse.json({ url: mediaUrl(bucketRaw, path) });
}
