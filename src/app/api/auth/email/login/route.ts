// Sign in an existing email + password user and set SSR session cookies.
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_PASS_COOKIE } from "@/lib/auth-pass";
import { clientIp, isSameSiteOrigin, readAuthJson, tooMany } from "@/lib/auth-guard";
import { isValidEmail } from "@/lib/password";
import { safeNext } from "@/lib/safe-next";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
  }
  const now = Date.now();
  if (tooMany(`login:${clientIp(request)}`, now, 20)) {
    return NextResponse.json({ error: "Too many login attempts. Wait a minute and try again." }, { status: 429 });
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const body = await readAuthJson<{ email?: unknown; password?: unknown; next?: unknown; token?: unknown }>(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const next = safeNext(typeof body?.next === "string" ? body.next : null);
  const token = typeof body?.token === "string" ? body.token.trim() : "";

  if (!isValidEmail(email) || !password) {
    return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
  }
  if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && (!token || token.length > 2048)) {
    return NextResponse.json({ error: "The quick check didn't pass. Please try again." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: token ? { captchaToken: token } : undefined,
  });
  if (error || !data.user) {
    if (error?.message && /captcha/i.test(error.message)) {
      return NextResponse.json({ error: "The quick check didn't pass. Please try again." }, { status: 403 });
    }
    return NextResponse.json({ error: "Wrong password. Try again or reset it below." }, { status: 401 });
  }

  const { data: profile } = await supabase.from("profiles").select("id").eq("id", data.user.id).maybeSingle();
  const redirectTo = profile ? next : `/onboarding?next=${encodeURIComponent(next)}`;

  const response = NextResponse.json({ ok: true, redirectTo });
  response.cookies.delete(AUTH_PASS_COOKIE);
  return response;
}
