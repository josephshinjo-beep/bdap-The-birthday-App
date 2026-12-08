import "server-only";

let warned = false;

/**
 * Check a Cloudflare Turnstile token with Cloudflare.
 *
 * The secret never reaches the browser. When it isn't configured (local dev,
 * mock mode) everything passes, so the app still runs without a Cloudflare
 * account; the widget is only shown when the public site key is set.
 */
export async function verifyTurnstile(token: string, remoteIp?: string): Promise<{ ok: boolean; reason?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // Site key in the browser but no secret here: sign-in stays open, but say so.
    if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && !warned) {
      warned = true;
      console.warn("Turnstile: NEXT_PUBLIC_TURNSTILE_SITE_KEY is set but TURNSTILE_SECRET_KEY is missing, so tokens are not verified.");
    }
    return { ok: true };
  }
  if (!token || token.length > 2048) return { ok: false, reason: "missing token" };

  const form = new URLSearchParams({ secret, response: token });
  const ip = remoteIp?.trim();
  if (ip) form.set("remoteip", ip);

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, reason: `siteverify ${res.status}` };
    const data = (await res.json()) as { success?: boolean };
    return data.success === true ? { ok: true } : { ok: false, reason: "not successful" };
  } catch {
    return { ok: false, reason: "siteverify unreachable" };
  }
}
