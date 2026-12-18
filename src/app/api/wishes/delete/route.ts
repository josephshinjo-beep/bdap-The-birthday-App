// Delete a wall note together with its uploaded photo/sticker.
// The browser can't do the storage half itself: Supabase only lets a user delete
// an object if they can also SELECT it, and the public "wish-media" bucket has no
// listing policy (by design), so a client-side remove() silently deletes nothing.
// Here the service role removes the file, after the same check delete_wish uses:
// the note's author, or a moderator of the room (never its birthday person).
import { NextResponse, type NextRequest } from "next/server";
import { isSameSiteOrigin } from "@/lib/auth-guard";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { canDeleteWish } from "@/lib/wish-access";
import { WISH_MEDIA_BUCKET, wishMediaPath } from "@/lib/wish-media-url";
import type { MemberStatus, Role } from "@/lib/types";

const MAX_BODY = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function currentUser() {
  if (!hasSupabase) return null;
  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  return data.user;
}

async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export async function DELETE(request: NextRequest) {
  if (!isSameSiteOrigin(request)) return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in again to delete this note." }, { status: 401 });

  const body = await readJson(request);
  const wishId = typeof body?.wishId === "string" ? body.wishId : "";
  if (!UUID.test(wishId)) return NextResponse.json({ error: "That note couldn't be found." }, { status: 400 });

  let admin;
  try {
    admin = getAdminSupabase();
  } catch {
    console.error("wish delete: service role is not configured");
    return NextResponse.json({ error: "Deleting notes isn't set up on this server." }, { status: 500 });
  }

  try {
    const { data: wish } = await admin
      .from("wishes")
      .select("id, author_id, image_url, celebration_id")
      .eq("id", wishId)
      .maybeSingle();
    if (!wish) return NextResponse.json({ error: "That note is already gone." }, { status: 404 });

    if (wish.author_id !== user.id) {
      const { data: cel } = await admin
        .from("celebrations")
        .select("room_id, birthday_user_id")
        .eq("id", wish.celebration_id)
        .maybeSingle();
      const refusal = { error: "Only the note's author or a room moderator can delete it." };
      if (!cel) return NextResponse.json(refusal, { status: 403 });
      const { data: member } = await admin
        .from("memberships")
        .select("role, status")
        .eq("room_id", cel.room_id)
        .eq("user_id", user.id)
        .maybeSingle();
      const allowed = canDeleteWish({
        viewerId: user.id,
        authorId: wish.author_id,
        birthdayUserId: cel.birthday_user_id,
        role: (member?.role as Role | undefined) ?? null,
        status: (member?.status as MemberStatus | undefined) ?? null,
      });
      if (!allowed) return NextResponse.json(refusal, { status: 403 });
    }

    // Remove the file first: if storage fails, the note stays so it can be retried.
    const path = wish.image_url ? wishMediaPath(wish.image_url) : null;
    if (path) {
      const { error: storageError } = await admin.storage.from(WISH_MEDIA_BUCKET).remove([path]);
      if (storageError) {
        console.error("wish delete: storage remove failed", storageError.message);
        return NextResponse.json({ error: "The photo couldn't be removed, so the note was kept. Try again." }, { status: 500 });
      }
    }

    const { error } = await admin.from("wishes").delete().eq("id", wishId);
    if (error) throw new Error(error.message);

    return NextResponse.json({ ok: true, photo: Boolean(path) });
  } catch (err) {
    console.error("wish delete failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Couldn't delete the note. Try again." }, { status: 500 });
  }
}
