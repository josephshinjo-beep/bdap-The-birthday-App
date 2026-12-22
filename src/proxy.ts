// Next.js 16 Proxy (formerly Middleware): refreshes the Supabase session cookie
// on every request and sends signed-out visitors on protected pages to /login.
// This is an optimistic check only; RLS and the RPCs are the real guard.
// It also tells search engines not to index any host but the canonical one
// (e.g. the vercel.app alias), whose pages point their canonical at app.bdap.surf.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SITE_HOST } from "@/lib/site";
import { withAuthCookieOptions } from "@/lib/supabase/cookies";

const PROTECTED = ["/rooms", "/create", "/me", "/onboarding", "/set-password"];

export async function proxy(request: NextRequest) {
  // Landing "Download now" arrives as /?install=1. The root page is a static
  // redirect to /rooms that would drop the query, so carry the install intent
  // here (per-request) instead of making the page dynamic.
  if (request.nextUrl.pathname === "/" && request.nextUrl.searchParams.get("install") === "1") {
    const dest = request.nextUrl.clone();
    dest.pathname = "/rooms";
    dest.search = "?install=1";
    return NextResponse.redirect(dest);
  }
  const response = await session(request);
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0]!.toLowerCase();
  if (host && host !== SITE_HOST && host !== "localhost" && host !== "127.0.0.1") {
    response.headers.set("X-Robots-Tag", "noindex");
  }
  return response;
}

async function session(request: NextRequest): Promise<NextResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Mock mode: pages handle the demo session themselves.
  if (!url || !key || process.env.NEXT_PUBLIC_DATA_MODE === "mock") return NextResponse.next();

  const isHttps =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https" ||
    process.env.NODE_ENV === "production";

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) {
          response.cookies.set(name, value, withAuthCookieOptions(options, isHttps));
        }
      },
    },
  });

  // getClaims() verifies the JWT locally via WebCrypto (refreshing only if needed)
  // instead of calling Supabase Auth over the network on every navigation.
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  // A present auth cookie means the browser may still hold a valid refresh
  // token even when this check fails (expired access token + a refresh race
  // with another tab/client on reopen). Redirecting then looks like a logout
  // on every reopen; instead let the page load and the client session check
  // (AuthGate) refresh or redirect to /login if truly signed out.
  const hasAuthCookie = request.cookies
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token") && c.value);
  if (!data?.claims?.sub && !hasAuthCookie && PROTECTED.some((p) => path === p || path.startsWith(p + "/"))) {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(login);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|api/cron|media/|icons/|\\.well-known/|sw.js|manifest.webmanifest|sitemap.xml|robots.txt|favicon.ico|.*\\.(?:png|svg|jpg|jpeg|webp|ico|mp3|woff2|css|js)$).*)"],
};
