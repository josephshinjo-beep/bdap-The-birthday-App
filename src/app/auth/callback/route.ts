// Auth callback:
// - Email magic links and recovery links arrive with ?token_hash=…&type=…
// - Google OAuth returns with ?code=… (guarded by the Turnstile pass cookie)
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_PASS_COOKIE, hasAuthPass } from "@/lib/auth-pass";
import { safeNext } from "@/lib/safe-next";
import { getServerSupabase } from "@/lib/supabase/server";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>(["signup", "invite", "magiclink", "recovery", "email_change", "email"]);

async function afterVerify(supabase: Awaited<ReturnType<typeof getServerSupabase>>, next: string, origin: string) {
  if (next.startsWith("/set-password")) {
    const response = NextResponse.redirect(new URL(next, origin));
    response.cookies.delete(AUTH_PASS_COOKIE);
    return response;
  }
  const { data } = await supabase.auth.getUser();
  const { data: profile } = data.user
    ? await supabase.from("profiles").select("id").eq("id", data.user.id).maybeSingle()
    : { data: null };
  const dest = profile ? next : `/onboarding?next=${encodeURIComponent(next)}`;
  const response = NextResponse.redirect(new URL(dest, origin));
  response.cookies.delete(AUTH_PASS_COOKIE);
  return response;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (tokenHash && rawType && ALLOWED_OTP_TYPES.has(rawType as EmailOtpType)) {
    const supabase = await getServerSupabase();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: rawType as EmailOtpType });
    if (!error) return afterVerify(supabase, next, origin);
    return NextResponse.redirect(new URL("/login?error=link", origin));
  }

  if (!hasAuthPass(request.cookies.get(AUTH_PASS_COOKIE)?.value)) {
    return NextResponse.redirect(new URL("/login?error=check", origin));
  }

  if (code) {
    const supabase = await getServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return afterVerify(supabase, next, origin);
  }

  return NextResponse.redirect(new URL("/login?error=auth", origin));
}
