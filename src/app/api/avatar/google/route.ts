// Seed a Google user's profile photo as their default avatar.
// Owner decision: store/display the Google URL directly — no download, no
// Supabase Storage copy. The URL comes only from the signed-in user's auth
// metadata (never the client) and must pass the exact-host allowlist
// (lh3.googleusercontent.com), mirrored in CSP img-src and the DB check
// constraint. Only fills an empty avatar; a custom upload (or a deliberate
// removal after seeding) is never replaced by this route within the same
// browser (client-side once-flag).
import { NextResponse, type NextRequest } from "next/server";
import { isSameSiteOrigin, tooMany } from "@/lib/auth-guard";
import { googleAvatarFromMetadata, isAllowedAvatarUrl } from "@/lib/google-avatar";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";

function noAvatar(reason: string) {
  // Not an error for the UI: email users and photo-less Google accounts land here.
  return NextResponse.json({ url: null, reason });
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return noAvatar("not_configured");
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }
  if (tooMany(`google-avatar:${user.id}`, Date.now(), 5)) {
    return NextResponse.json({ error: "Too many attempts. Wait a minute and try again." }, { status: 429 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("avatar_url, deleted_at")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || profile.deleted_at) return noAvatar("no_profile");
  if (profile.avatar_url) {
    return NextResponse.json({
      url: isAllowedAvatarUrl(profile.avatar_url) ? profile.avatar_url : null,
      reason: "avatar_already_set",
    });
  }

  const googleUrl = googleAvatarFromMetadata(user.user_metadata ?? {});
  if (!googleUrl) return noAvatar("no_google_photo");

  // Fill only if still empty: a custom upload racing this seed wins.
  const { data: updated, error: updateErr } = await supabase
    .from("profiles")
    .update({ avatar_url: googleUrl })
    .eq("id", user.id)
    .is("avatar_url", null)
    .select("avatar_url")
    .maybeSingle();
  if (updateErr) {
    console.error("google avatar profile update failed", updateErr.message);
    return noAvatar("update_failed");
  }
  if (!updated) {
    const { data: current } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    return NextResponse.json({
      url: current?.avatar_url && isAllowedAvatarUrl(current.avatar_url) ? current.avatar_url : null,
      reason: "avatar_already_set",
    });
  }

  return NextResponse.json({ url: googleUrl });
}
