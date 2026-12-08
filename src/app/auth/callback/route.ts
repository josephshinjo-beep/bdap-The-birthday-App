// Google OAuth returns here with ?code=…; exchange it for a session cookie.
// When Turnstile is on, a valid short-lived pass cookie is required first: it is
// only handed out by /api/auth/google after Cloudflare confirms the visitor, so
// junk `?code=` requests never reach Supabase.
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_PASS_COOKIE, hasAuthPass } from "@/lib/auth-pass";
import { safeNext } from "@/lib/safe-next";
import { getServerSupabase } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (!hasAuthPass(request.cookies.get(AUTH_PASS_COOKIE)?.value)) {
    return NextResponse.redirect(new URL("/login?error=check", origin));
  }

  if (code) {
    const supabase = await getServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const { data } = await supabase.auth.getUser();
      const { data: profile } = data.user
        ? await supabase.from("profiles").select("id").eq("id", data.user.id).maybeSingle()
        : { data: null };
      const dest = profile ? next : `/onboarding?next=${encodeURIComponent(next)}`;
      const response = NextResponse.redirect(new URL(dest, origin));
      // The pass is single sign-in: don't leave it lying around.
      response.cookies.delete(AUTH_PASS_COOKIE);
      return response;
    }
  }
  return NextResponse.redirect(new URL("/login?error=auth", origin));
}
