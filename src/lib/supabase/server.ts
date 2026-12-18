import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { withAuthCookieOptions } from "./cookies";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

/** Server client acting as the signed-in user (route handlers, server components). */
export async function getServerSupabase() {
  const cookieStore = await cookies();
  const isHttps = process.env.NODE_ENV === "production";
  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) {
            cookieStore.set(name, value, withAuthCookieOptions(options, isHttps));
          }
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}
