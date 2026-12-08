// A short-lived, signed "you passed the bot check" cookie.
//
// The Google button first calls /api/auth/google, which verifies the Cloudflare
// Turnstile token and sets this cookie. /auth/callback then refuses to exchange
// an OAuth code without it, so strangers can't hammer the callback with junk
// codes. Unsigned/legacy cookies are simply refused.
//
// Kept free of "server-only" so the signing rule can be unit tested; only the
// route handlers and the OAuth callback import it.
import { createHmac, timingSafeEqual } from "node:crypto";

export const AUTH_PASS_COOKIE = "bdap-auth-pass";
/** Long enough to finish a Google sign-in, short enough to not be a free pass. */
export const AUTH_PASS_TTL_SECONDS = 15 * 60;

function signingKey(): string | null {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  // Half-configured (secret without the public key) must not lock anyone out:
  // the browser would never show a widget, so no pass could ever be issued.
  if (!secret || !siteKey) return null;
  return `bdap-auth-pass:${secret}`;
}

/** Turnstile gates sign-in only when both keys are configured. */
export function authPassRequired(): boolean {
  return signingKey() !== null;
}

function sign(key: string, expiresAt: number): string {
  return createHmac("sha256", key).update(String(expiresAt)).digest("hex");
}

/** `expiry.signature`, or null when Turnstile isn't configured. */
export function issueAuthPass(now = Date.now()): { value: string; maxAge: number } | null {
  const key = signingKey();
  if (!key) return null;
  const expiresAt = now + AUTH_PASS_TTL_SECONDS * 1000;
  return { value: `${expiresAt}.${sign(key, expiresAt)}`, maxAge: AUTH_PASS_TTL_SECONDS };
}

export function hasAuthPass(value: string | undefined | null, now = Date.now()): boolean {
  const key = signingKey();
  if (!key) return true;
  if (!value) return false;
  const [rawExpiry, signature] = value.split(".");
  const expiresAt = Number(rawExpiry);
  if (!signature || !Number.isFinite(expiresAt) || expiresAt < now) return false;
  const expected = sign(key, expiresAt);
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
