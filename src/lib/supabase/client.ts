"use client";
import { createBrowserClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAuthCookieOptions } from "./cookies";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

let client: SupabaseClient | null = null;

function readDocumentCookies(): { name: string; value: string }[] {
  if (typeof document === "undefined" || !document.cookie) return [];
  const out: { name: string; value: string }[] = [];
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const raw = part.slice(eq + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // keep raw value if not valid percent-encoding
    }
    out.push({ name, value });
  }
  return out;
}

function writeDocumentCookies(list: { name: string; value: string; options?: CookieOptions }[]) {
  if (typeof document === "undefined") return;
  const isHttps = window.location.protocol === "https:";
  for (const { name, value, options } of list) {
    const opts = withAuthCookieOptions(options, isHttps);
    const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path}`, `Max-Age=${Math.floor(opts.maxAge)}`];
    if (opts.domain) parts.push(`Domain=${opts.domain}`);
    parts.push("SameSite=Lax");
    if (opts.secure) parts.push("Secure");
    document.cookie = parts.join("; ");
  }
}

/** Browser client (anon key + the user's session cookie). RLS applies. */
export function getBrowserSupabase(): SupabaseClient {
  return (client ??= createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: readDocumentCookies,
      setAll: writeDocumentCookies,
    },
  }));
}
