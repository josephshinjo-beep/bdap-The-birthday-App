// Check whether an email already has a verified password account.
// - If registered with a password: tell the UI to show ONLY the password box.
// - If first time (or unverified / passwordless): generate a Supabase magic link
//   and send it through Resend so the user verifies and sets a password.
import { NextResponse, type NextRequest } from "next/server";
import { attachAuthPass, guardAuthPost, readAuthJson, requestOrigin, tooMany } from "@/lib/auth-guard";
import { isValidEmail } from "@/lib/password";
import { sendAuthEmail } from "@/lib/resend";
import { safeNext } from "@/lib/safe-next";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";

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
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const next = safeNext(typeof body?.next === "string" ? body.next : null);
  const token = typeof body?.token === "string" ? body.token : "";

  const guard = await guardAuthPost(request, token, { allowExistingPass: true });
  if (!guard.ok) return guard.response;

  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const admin = getAdminSupabase();
  const { data: rows, error: lookupError } = await admin.rpc("email_auth_status", { p_email: email });
  if (lookupError) {
    console.error("email_auth_status failed", lookupError.message);
    return NextResponse.json({ error: "Couldn't check your account. Please try again." }, { status: 500 });
  }

  const row = ((rows as EmailStatusRow[] | null) ?? [])[0];
  if (row?.user_exists && row.email_confirmed && row.has_password) {
    return attachAuthPass(NextResponse.json({ status: "password" }), guard.now);
  }

  // Throttle magic-link emails per address so nobody can flood someone's inbox.
  if (tooMany(`magic:${email}`, guard.now, 5)) {
    return NextResponse.json({ error: "We already sent a link recently. Check your inbox or wait a few minutes." }, { status: 429 });
  }

  const origin = requestOrigin(request);
  const setPasswordPath = `/set-password?mode=setup&next=${encodeURIComponent(next)}`;
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(setPasswordPath)}` },
  });

  const hashedToken = linkData?.properties?.hashed_token;
  const verificationType = linkData?.properties?.verification_type ?? "magiclink";
  if (linkError || !hashedToken) {
    console.error("generateLink magiclink failed", linkError?.message);
    return NextResponse.json({ error: "Couldn't create your sign-in link. Please try again." }, { status: 500 });
  }

  const actionUrl = `${origin}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=${encodeURIComponent(verificationType)}&next=${encodeURIComponent(setPasswordPath)}`;
  try {
    await sendAuthEmail({ to: email, kind: "magic_link", actionUrl, siteUrl: origin });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't send the email." }, { status: 500 });
  }

  return attachAuthPass(NextResponse.json({ status: "magic_link_sent" }), guard.now);
}
