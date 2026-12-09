// Delete the signed-in person's account.
//
// The database half runs as the caller through delete_my_account() (SECURITY
// DEFINER), which erases the profile, memberships, notes, votes, notifications
// and push subscriptions while keeping payment rows for the rooms' records.
// The storage half needs the service role: public wish photos can only be
// removed by a server, exactly like /api/wishes/delete.
import { NextResponse } from "next/server";
import { AVATARS_BUCKET } from "@/lib/avatar-url";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { WISH_MEDIA_BUCKET, wishMediaPath } from "@/lib/wish-media-url";

export async function POST() {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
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

  // Best effort: the rows are already gone, so a failed storage removal only
  // leaves an unlisted file behind. Never report the deletion as failed for it.
  const paths = ((urls as string[] | null) ?? []).map(wishMediaPath).filter((p): p is string => Boolean(p));
  try {
    const admin = getAdminSupabase();
    if (paths.length) {
      const { error: storageError } = await admin.storage.from(WISH_MEDIA_BUCKET).remove(paths);
      if (storageError) console.error("account delete: wish storage remove failed", storageError.message);
    }
    const { data: avatarFiles } = await admin.storage.from(AVATARS_BUCKET).list(user.id);
    const avatarPaths = (avatarFiles ?? []).map((f) => `${user.id}/${f.name}`).filter(Boolean);
    if (avatarPaths.length) {
      const { error: avatarErr } = await admin.storage.from(AVATARS_BUCKET).remove(avatarPaths);
      if (avatarErr) console.error("account delete: avatar storage remove failed", avatarErr.message);
    }
  } catch (err) {
    console.error("account delete: service role unavailable", err instanceof Error ? err.message : err);
  }

  return NextResponse.json({ ok: true, photos: paths.length });
}
