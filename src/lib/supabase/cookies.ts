// Shared Supabase session cookie defaults:
// - Secure on HTTPS (production)
// - SameSite=Lax
// - 30-day Max-Age instead of @supabase/ssr's 400-day default
export const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export interface AuthCookieOptions {
  domain?: string;
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: boolean | "lax" | "strict" | "none";
  secure?: boolean;
}

export function withAuthCookieOptions<T extends AuthCookieOptions>(
  options: T | undefined,
  isHttps: boolean,
): T & { path: string; sameSite: "lax"; secure: boolean; maxAge: number } {
  const deleting = options?.maxAge === 0;
  return {
    ...(options ?? ({} as T)),
    path: options?.path ?? "/",
    sameSite: "lax",
    secure: isHttps,
    maxAge: deleting ? 0 : SESSION_COOKIE_MAX_AGE,
  };
}
