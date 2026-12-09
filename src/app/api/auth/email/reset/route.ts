// Send a password-reset magic link via Supabase + Resend.
import { NextResponse, type NextRequest } from "next/server";
import { attachAuthPass, clientIp, guardAuthPost, isSameSiteOrigin, readAuthJson, requestOrigin, tooMany } from "@/lib/auth-guard";
import { isValidEmail } from "@/lib/password";
import { sendAuthEmail } from "@/lib/resend";
import { safeNext } from "@/lib/safe-next";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";

interface EmailStatusRow {
  user_exists: boolean;
  email_confirmed: boolean;
  has_password: boolean;
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
  }

  const body = await readAuthJson<{ email?: unknown; next?: unknown; token?: unknown }>(request);
  const rawEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const next = safeNext(typeof body?.next === "string" ? body.next : null);
  const token = typeof body?.token === "string" ? body.token : "";

  const now = Date.now();
  const serverSupabase = await getServerSupabase();
  const { data: authData } = await serverSupabase.auth.getUser();
  const signedInUser = authData.user;
  const signedInEmail = signedInUser?.email?.trim().toLowerCase() ?? "";

  // Signed-in users resetting their own password from /me/password don't have a Turnstile widget.
  const isSelfReset = Boolean(signedInUser && signedInEmail && (!rawEmail || rawEmail === signedInEmail));
  const email = isSelfReset ? signedInEmail : rawEmail;

  let shouldAttachPass = false;
  if (isSelfReset && signedInUser) {
    if (!isSameSiteOrigin(request)) {
      return NextResponse.json({ error: "Bad origin." }, { status: 403 });
    }
    if (tooMany(`reset-user:${signedInUser.id}`, now, 4) || tooMany(`reset-ip:${clientIp(request)}`, now, 12)) {
      return NextResponse.json({ error: "We already sent a reset link recently. Check your inbox or wait a few minutes." }, { status: 429 });
    }
  } else {
    const guard = await guardAuthPost(request, token, { allowExistingPass: true });
    if (!guard.ok) return guard.response;
    shouldAttachPass = true;
  }

  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  if (tooMany(`reset:${email}`, now, 5)) {
    return NextResponse.json({ error: "We already sent a reset link recently. Check your inbox or wait a few minutes." }, { status: 429 });
  }

  const admin = getAdminSupabase();
  const { data: rows, error: lookupError } = await admin.rpc("email_auth_status", { p_email: email });
  if (lookupError) {
    console.error("email_auth_status failed", lookupError.message);
    return NextResponse.json({ error: "Couldn't check your account. Please try again." }, { status: 500 });
  }
  const row = ((rows as EmailStatusRow[] | null) ?? [])[0];
  if (!row?.user_exists) {
    return NextResponse.json({ error: "No account found with that email." }, { status: 404 });
  }

  const origin = requestOrigin(request);
  const resetPath = `/set-password?mode=reset&next=${encodeURIComponent(next)}`;
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(resetPath)}` },
  });

  const hashedToken = linkData?.properties?.hashed_token;
  const verificationType = linkData?.properties?.verification_type ?? "recovery";
  if (linkError || !hashedToken) {
    console.error("generateLink recovery failed", linkError?.message);
    return NextResponse.json({ error: "Couldn't create your reset link. Please try again." }, { status: 500 });
  }

  const actionUrl = `${origin}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=${encodeURIComponent(verificationType)}&next=${encodeURIComponent(resetPath)}`;
  try {
    await sendAuthEmail({ to: email, kind: "reset_password", actionUrl, siteUrl: origin });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't send the reset email." }, { status: 500 });
  }

  const response = NextResponse.json({ ok: true });
  return shouldAttachPass ? attachAuthPass(response, now) : response;
}
