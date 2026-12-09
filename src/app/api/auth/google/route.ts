// Gate the Google sign-in start behind Cloudflare Turnstile.
//
// Supabase's own CAPTCHA setting doesn't cover OAuth, so the login page solves
// the widget first and posts the token here. A pass also leaves a short-lived
// signed cookie that /auth/callback requires, which keeps junk OAuth codes from
// turning into Supabase round-trips.
import { NextResponse, type NextRequest } from "next/server";
import { attachAuthPass, guardAuthPost, readAuthJson } from "@/lib/auth-guard";

export async function POST(request: NextRequest) {
  const body = await readAuthJson<{ token?: unknown }>(request);
  const token = typeof body?.token === "string" ? body.token : "";

  const guard = await guardAuthPost(request, token);
  if (!guard.ok) return guard.response;

  return attachAuthPass(NextResponse.json({ ok: true }), guard.now);
}
