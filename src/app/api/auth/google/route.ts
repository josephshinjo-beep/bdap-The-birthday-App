// Gate the Google sign-in start behind Cloudflare Turnstile.
//
// Supabase's own CAPTCHA setting doesn't cover OAuth, so the login page solves
// the widget first and posts the token here. A pass also leaves a short-lived
// signed cookie that /auth/callback requires, which keeps junk OAuth codes from
// turning into Supabase round-trips.
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_PASS_COOKIE, authPassRequired, issueAuthPass } from "@/lib/auth-pass";
import { verifyTurnstile } from "@/lib/turnstile";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = 20;
const MAX_BODY = 4096;

// Best effort only: a serverless app may run several instances, so this slows a
// single script down rather than enforcing a global quota. Cloudflare and
// Supabase apply the real limits.
const attempts = new Map<string, number[]>();

function clientIp(request: NextRequest): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

function tooMany(ip: string, now: number): boolean {
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 5000) {
    for (const [key, list] of attempts) if (!list.some((t) => now - t < WINDOW_MS)) attempts.delete(key);
  }
  return recent.length > MAX_PER_IP;
}

async function readToken(request: NextRequest): Promise<string> {
  const text = await request.text();
  if (text.length > MAX_BODY) return "";
  try {
    const body = JSON.parse(text) as { token?: unknown };
    return typeof body.token === "string" ? body.token : "";
  } catch {
    return "";
  }
}

export async function POST(request: NextRequest) {
  const now = Date.now();
  const ip = clientIp(request);
  if (tooMany(ip, now)) {
    return NextResponse.json({ error: "Too many attempts. Wait a minute and try again." }, { status: 429 });
  }

  // Only this site may use the endpoint (browsers send Origin on POST).
  const origin = request.headers.get("origin");
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0];
  if (origin && host) {
    let sameSite = false;
    try {
      sameSite = new URL(origin).hostname === host;
    } catch {
      sameSite = false;
    }
    if (!sameSite) return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const token = await readToken(request);
  const result = await verifyTurnstile(token, ip);
  if (!result.ok) {
    return NextResponse.json({ error: "The quick check didn't pass. Please try again." }, { status: 403 });
  }

  const pass = authPassRequired() ? issueAuthPass(now) : null;
  const response = NextResponse.json({ ok: true });
  if (pass) {
    response.cookies.set(AUTH_PASS_COOKIE, pass.value, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: pass.maxAge,
    });
  }
  return response;
}
