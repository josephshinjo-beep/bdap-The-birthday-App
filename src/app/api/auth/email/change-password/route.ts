// Change (or first-time set) the password for the currently signed-in account.
// Rate-limited per user (5 attempts / 15 minutes) and verifies the current
// password whenever the account already has one.
import { NextResponse, type NextRequest } from "next/server";
import { isSameSiteOrigin, readAuthJson, tooMany } from "@/lib/auth-guard";
import { passwordError } from "@/lib/password";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";

interface EmailStatusRow {
  user_exists: boolean;
  email_confirmed: boolean;
  has_password: boolean;
}

interface RateLimitRow {
  allowed: boolean;
  retry_after_seconds: number;
}

function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const mins = Math.ceil(s / 60);
  return `${mins} minute${mins === 1 ? "" : "s"}`;
}

async function checkHasPassword(email: string | null): Promise<boolean> {
  if (!email) return false;
  const admin = getAdminSupabase();
  const { data, error } = await admin.rpc("email_auth_status", { p_email: email });
  if (error) {
    console.error("email_auth_status failed", error.message);
    return true;
  }
  const row = ((data as EmailStatusRow[] | null) ?? [])[0];
  return row ? Boolean(row.has_password) : true;
}

export async function GET() {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
  }
  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  }
  const email = user.email?.trim().toLowerCase() ?? null;
  const hasPassword = await checkHasPassword(email);
  return NextResponse.json({ ok: true, email, hasPassword });
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Accounts aren't set up on this server." }, { status: 500 });
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in again to change your password." }, { status: 401 });
  }

  const body = await readAuthJson<{ oldPassword?: unknown; newPassword?: unknown; token?: unknown }>(request);
  const oldPassword = typeof body?.oldPassword === "string" ? body.oldPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  const token = typeof body?.token === "string" ? body.token.trim() : "";

  const problem = passwordError(newPassword);
  if (problem) {
    return NextResponse.json({ error: problem }, { status: 400 });
  }

  // Enforce per-user rate limit (durable in Postgres across serverless instances,
  // with an in-memory fallback if the database RPC isn't reachable yet).
  const admin = getAdminSupabase();
  const { data: limitRows, error: limitErr } = await admin.rpc("consume_password_change_attempt", {
    p_user_id: user.id,
    p_window_seconds: 900,
    p_max_attempts: 5,
  });

  if (limitErr) {
    console.error("consume_password_change_attempt failed", limitErr.message);
    if (tooMany(`pwchange:${user.id}`, Date.now(), 5)) {
      return NextResponse.json(
        { error: "Too many password change attempts. Wait a few minutes and try again." },
        { status: 429 },
      );
    }
  } else {
    const row = ((limitRows as RateLimitRow[] | null) ?? [])[0];
    if (row && !row.allowed) {
      const retry = Math.max(1, row.retry_after_seconds);
      return NextResponse.json(
        {
          error: `Too many password change attempts. Wait ${formatWait(retry)} and try again.`,
          retryAfterSeconds: retry,
        },
        { status: 429, headers: { "Retry-After": String(retry) } },
      );
    }
  }

  const email = user.email?.trim().toLowerCase() ?? null;
  const requiresOld = await checkHasPassword(email);

  if (requiresOld) {
    if (!email) {
      return NextResponse.json({ error: "Your account doesn't have an email address to verify." }, { status: 400 });
    }
    if (!oldPassword) {
      return NextResponse.json({ error: "Enter your current password." }, { status: 400 });
    }
    if (oldPassword === newPassword) {
      return NextResponse.json({ error: "Choose a new password that's different from your current one." }, { status: 400 });
    }
    if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && (!token || token.length > 2048)) {
      return NextResponse.json({ error: "Please finish the quick check below, then try again." }, { status: 403 });
    }
    const { data: verified, error: signInErr } = await supabase.auth.signInWithPassword({
      email,
      password: oldPassword,
      options: token ? { captchaToken: token } : undefined,
    });
    if (signInErr || !verified.user || verified.user.id !== user.id) {
      if (signInErr?.message && /captcha/i.test(signInErr.message)) {
        return NextResponse.json({ error: "The quick check didn't pass. Please try again." }, { status: 403 });
      }
      return NextResponse.json({ error: "Current password is incorrect." }, { status: 401 });
    }
  }

  const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
  if (updateErr) {
    return NextResponse.json({ error: "Couldn't update password. Try again." }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
