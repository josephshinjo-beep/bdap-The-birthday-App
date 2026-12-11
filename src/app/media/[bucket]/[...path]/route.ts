// Edge-cached proxy for private Supabase Storage buckets (upi-qr, wish-media, avatars).
// Buckets are private (public = false), so direct *.supabase.co/storage/v1/object/public/*
// requests fail; this route caches valid images at the Vercel Edge CDN and rejects
// query-string cache-busters and invalid paths before touching Supabase.
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedMediaPath, type MediaBucket } from "@/lib/media-url";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";

const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

const CACHE_SECONDS: Record<MediaBucket, number> = {
  "upi-qr": 31_536_000,
  avatars: 31_536_000,
  "wish-media": 2_592_000,
};

function mimeFor(path: string, blobType: string | undefined): string {
  if (blobType && ALLOWED_IMAGE_MIME.has(blobType)) return blobType;
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ bucket: string; path: string[] }> },
) {
  // Reject query strings (?cb=123) so attackers cannot bust the CDN cache.
  if (request.nextUrl.search) {
    return NextResponse.json(
      { error: "Invalid query" },
      { status: 400, headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600" } },
    );
  }

  const { bucket, path: segments } = await ctx.params;
  const objectPath = segments.join("/");
  if (!isAllowedMediaPath(bucket, objectPath)) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 400, headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600" } },
    );
  }

  if (!hasSupabase || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Not configured" }, { status: 404 });
  }

  try {
    const admin = getAdminSupabase();
    const { data, error } = await admin.storage.from(bucket).download(objectPath);
    if (error || !data) {
      return NextResponse.json(
        { error: "Not found" },
        { status: 404, headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
      );
    }

    const body = await data.arrayBuffer();
    const maxAge = CACHE_SECONDS[bucket];
    const cacheControl = `public, max-age=${maxAge}, s-maxage=${maxAge}, immutable`;

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": mimeFor(objectPath, data.type),
        "Content-Length": String(body.byteLength),
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("media proxy failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unavailable" }, { status: 502 });
  }
}
