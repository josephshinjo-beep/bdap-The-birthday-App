// Delete the signed-in person's account.
//
// The database half runs as the caller through delete_my_account() (SECURITY
// DEFINER), which erases the profile, memberships, notes, votes, notifications
// and push subscriptions while keeping payment rows for the rooms' records.
// The storage half purges every object owned by this user across avatars,
// wish-media, and any unreferenced upi-qr files, and verifies removal.
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AVATARS_BUCKET } from "@/lib/avatar-url";
import { isSameSiteOrigin } from "@/lib/auth-guard";
import { UPI_QR_BUCKET, qrStoragePath } from "@/lib/qr-url";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { WISH_MEDIA_BUCKET, wishMediaPath } from "@/lib/wish-media-url";

async function listFolderPaths(admin: SupabaseClient, bucket: string, folder: string): Promise<string[]> {
  const paths: string[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000, offset });
    if (error) {
      console.error(`account delete: list ${bucket}/${folder} failed`, error.message);
      break;
    }
    const batch = (data ?? []).filter((f) => f.name).map((f) => `${folder}/${f.name}`);
    paths.push(...batch);
    if (!data || data.length < 1000) break;
    offset += 1000;
  }
  return paths;
}

async function removeAndVerify(admin: SupabaseClient, bucket: string, paths: string[]): Promise<{ removed: number; remaining: number }> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return { removed: 0, remaining: 0 };
  let removed = 0;
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const { error } = await admin.storage.from(bucket).remove(chunk);
    if (error) {
      console.error(`account delete: ${bucket} remove failed`, error.message);
    } else {
      removed += chunk.length;
    }
  }
  return { removed, remaining: Math.max(0, unique.length - removed) };
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return NextResponse.json({ error: "Sign in again to delete your account." }, { status: 401 });

  const { data: urls, error } = await supabase.rpc("delete_my_account");
  if (error) {
    console.error("account delete: database failed", error.message);
    return NextResponse.json({ error: "Couldn't delete your account. Try again." }, { status: 500 });
  }

  const wishRowPaths = ((urls as string[] | null) ?? []).map(wishMediaPath).filter((p): p is string => Boolean(p));
  let storageVerified = true;
  let removedCount = 0;

  try {
    const admin = getAdminSupabase();

    // 1. Wish media: both rows returned by delete_my_account() and any unlinked files in user's folder.
    const wishFolderPaths = await listFolderPaths(admin, WISH_MEDIA_BUCKET, user.id);
    const wishRes = await removeAndVerify(admin, WISH_MEDIA_BUCKET, [...wishRowPaths, ...wishFolderPaths]);
    removedCount += wishRes.removed;
    const wishLeft = await listFolderPaths(admin, WISH_MEDIA_BUCKET, user.id);
    if (wishRes.remaining > 0 || wishLeft.length > 0) {
      storageVerified = false;
      console.error("account delete: wish-media files remain after delete", wishLeft.length);
    }

    // 2. Avatars: all files under user's folder.
    const avatarPaths = await listFolderPaths(admin, AVATARS_BUCKET, user.id);
    const avatarRes = await removeAndVerify(admin, AVATARS_BUCKET, avatarPaths);
    removedCount += avatarRes.removed;
    const avatarLeft = await listFolderPaths(admin, AVATARS_BUCKET, user.id);
    if (avatarRes.remaining > 0 || avatarLeft.length > 0) {
      storageVerified = false;
      console.error("account delete: avatar files remain after delete", avatarLeft.length);
    }

    // 3. UPI QRs: remove any files uploaded by this user that are no longer referenced by active rooms.
    const qrFolderPaths = await listFolderPaths(admin, UPI_QR_BUCKET, user.id);
    if (qrFolderPaths.length > 0) {
      const { data: liveQrs } = await admin
        .from("room_upi_accounts")
        .select("qr_image_url")
        .not("qr_image_url", "is", null);
      const referenced = new Set(
        ((liveQrs ?? []) as { qr_image_url: string | null }[])
          .map((r) => qrStoragePath(r.qr_image_url))
          .filter((p): p is string => Boolean(p)),
      );
      const orphanQrs = qrFolderPaths.filter((p) => !referenced.has(p));
      const qrRes = await removeAndVerify(admin, UPI_QR_BUCKET, orphanQrs);
      removedCount += qrRes.removed;
      if (qrRes.remaining > 0) {
        storageVerified = false;
        console.error("account delete: unreferenced upi-qr files remain after delete", qrRes.remaining);
      }
    }
  } catch (err) {
    storageVerified = false;
    console.error("account delete: service role unavailable", err instanceof Error ? err.message : err);
  }

  return NextResponse.json({ ok: true, photos: removedCount, storageVerified });
}
