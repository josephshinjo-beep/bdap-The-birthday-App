import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_PASS_COOKIE, authPassRequired, hasAuthPass, issueAuthPass } from "@/lib/auth-pass";
import { SITE_URL } from "@/lib/site";
import { verifyTurnstile } from "@/lib/turnstile";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = 25;
const MAX_BODY = 4096;

// Best-effort per-instance limiter; Cloudflare and Supabase enforce global limits.
const attempts = new Map<string, number[]>();

export function clientIp(request: NextRequest): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

export function tooMany(key: string, now = Date.now(), max = MAX_PER_IP): boolean {
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  attempts.set(key, recent);
  if (attempts.size > 5000) {
    for (const [k, list] of attempts) if (!list.some((t) => now - t < WINDOW_MS)) attempts.delete(k);
  }
  return recent.length > max;
}

export function isSameSiteOrigin(request: NextRequest): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const rawHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
  const expectedHost = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  const expectedHostname = expectedHost.split(":")[0] ?? "";
  if (!expectedHost) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.protocol !== "https:" && u.protocol !== "http:") return false;
      return u.host.toLowerCase() === expectedHost || u.hostname.toLowerCase() === expectedHostname;
    } catch {
      return false;
    }
  }

  if (secFetchSite === "same-origin") return true;

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const u = new URL(referer);
      if (u.protocol !== "https:" && u.protocol !== "http:") return false;
      return u.host.toLowerCase() === expectedHost || u.hostname.toLowerCase() === expectedHostname;
    } catch {
      return false;
    }
  }

  return false;
}

export function requestOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https";
  if (forwardedHost) return `${forwardedProto}://${forwardedHost}`;
  return request.nextUrl.origin || process.env.NEXT_PUBLIC_SITE_URL || SITE_URL;
}

export async function readAuthJson<T extends Record<string, unknown>>(request: NextRequest): Promise<T | null> {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as T) : null;
  } catch {
    return null;
  }
}

/** Check Origin, IP rate limit, and Turnstile (or a previously issued signed auth pass cookie). */
export async function guardAuthPost(
  request: NextRequest,
  token: string,
  { allowExistingPass = false }: { allowExistingPass?: boolean } = {},
): Promise<{ ok: true; now: number } | { ok: false; response: NextResponse }> {
  const now = Date.now();
  const ip = clientIp(request);
  if (tooMany(`ip:${ip}`, now)) {
    return { ok: false, response: NextResponse.json({ error: "Too many attempts. Wait a minute and try again." }, { status: 429 }) };
  }
  if (!isSameSiteOrigin(request)) {
    return { ok: false, response: NextResponse.json({ error: "Bad origin." }, { status: 403 }) };
  }

  const cookiePass = request.cookies.get(AUTH_PASS_COOKIE)?.value;
  if (allowExistingPass && authPassRequired() && hasAuthPass(cookiePass, now)) {
    return { ok: true, now };
  }

  const result = await verifyTurnstile(token, ip);
  if (!result.ok) {
    return { ok: false, response: NextResponse.json({ error: "The quick check didn't pass. Please try again." }, { status: 403 }) };
  }
  return { ok: true, now };
}

export function attachAuthPass(response: NextResponse, now = Date.now()): NextResponse {
  const pass = authPassRequired() ? issueAuthPass(now) : null;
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
