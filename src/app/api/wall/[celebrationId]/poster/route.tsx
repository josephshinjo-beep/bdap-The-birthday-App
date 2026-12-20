// POST /api/wall/[celebrationId]/poster
//
// Generates a 1080×1920 birthday-wall poster PNG for a revealed wall.
// Enforces server-side: only accessible when the wall is revealed to the
// requester (same check as viewing the wall). Never returns a poster for
// an unrevealed/secret wall.
//
// Cache: in-memory Map keyed by celebrationId + theme + wishCount +
// hash of shown wish ids/text. Regenerates only when wishes change.
// Returns immutable-cacheable PNG headers.
import { NextResponse, type NextRequest } from "next/server";
import { ImageResponse } from "next/og";
import fs from "fs/promises";
import path from "path";
import { isSameSiteOrigin } from "@/lib/auth-guard";
import { getServerSupabase } from "@/lib/supabase/server";
import { hasSupabase } from "@/lib/supabase/env";
import {
  POSTER_THEMES,
  type PosterThemeId,
  selectNotesForPoster,
  tierForN,
  placeNotes,
  type PosterInput,
  type PlacedNote,
  W,
  H,
} from "@/lib/poster-card";
import type { Wish } from "@/lib/types";

// In-memory poster cache (per server instance). Key → { blob, etag }.
const POSTER_CACHE = new Map<string, { blob: Blob; etag: string }>();
const POSTER_CACHE_MAX = 200;

function cacheKey(celebrationId: string, theme: string, wishes: { id: string; message: string }[]): string {
  const wishHash = wishes
    .map((w) => `${w.id}:${w.message}`)
    .join("|");
  let hash = 5381;
  for (let i = 0; i < wishHash.length; i++) {
    hash = ((hash << 5) + hash) + wishHash.charCodeAt(i);
    hash = hash & hash;
  }
  return `poster:${celebrationId}:${theme}:${wishes.length}:${Math.abs(hash)}`;
}

function evictCacheIfNeeded() {
  if (POSTER_CACHE.size > POSTER_CACHE_MAX) {
    const firstKey = POSTER_CACHE.keys().next().value;
    if (firstKey !== undefined) POSTER_CACHE.delete(firstKey);
  }
}

async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > 4096) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Fonts (loaded once, cached in module scope)
// ---------------------------------------------------------------------------

let interFont: ArrayBuffer | null = null;
let emojiFont: ArrayBuffer | null = null;
let fontsLoaded = false;

function isValidFontBuffer(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const tag = buf.subarray(0, 4).toString("ascii");
  const isTtf = buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00;
  return isTtf || tag === "OTTO" || tag === "ttcf" || tag === "true" || tag === "wOFF" || tag === "wOF2";
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

async function readValidFont(filePath: string): Promise<ArrayBuffer | null> {
  try {
    const buf = await fs.readFile(filePath);
    return isValidFontBuffer(buf) ? toArrayBuffer(buf) : null;
  } catch {
    return null;
  }
}

async function loadFonts(): Promise<[ArrayBuffer | null, ArrayBuffer | null]> {
  if (fontsLoaded) {
    return [interFont, emojiFont];
  }
  const cwd = process.cwd();
  const publicDir = path.join(cwd, "public");
  const [interBuf, emojiBuf, geistBuf] = await Promise.all([
    readValidFont(path.join(publicDir, "fonts", "Inter-Regular.ttf")),
    readValidFont(path.join(publicDir, "fonts", "NotoSansEmoji-Regular.ttf")),
    readValidFont(path.join(cwd, "node_modules", "@vercel", "og", "dist", "Geist-Regular.ttf")),
  ]);
  interFont = interBuf ?? geistBuf;
  emojiFont = emojiBuf;
  fontsLoaded = true;
  return [interFont, emojiFont];
}

// ---------------------------------------------------------------------------
// Poster HTML builder (Satori JSX)
// ---------------------------------------------------------------------------

interface PosterProps {
  input: PosterInput;
  placed: PlacedNote[];
  tier: NonNullable<ReturnType<typeof tierForN>>;
  theme: (typeof POSTER_THEMES)[PosterThemeId];
  imageDataUrls: Map<string, string>; // wishId → data URL for photos
}

function Poster({ input, placed, tier, theme, imageDataUrls }: PosterProps) {
  const { firstName, roomName, wishCount } = input;
  const t = theme;

  // Background
  const bgStyle = {
    backgroundColor: t.bg,
    width: W,
    height: H,
    display: "flex",
    position: "relative" as const,
  };

  // Cake icon (inline SVG, no external image or emoji CDN fetch)
  const cakeIcon = (
    <div
      key="cake"
      style={{
        position: "absolute",
        top: 130,
        left: W / 2 - 24,
        width: 48,
        height: 48,
        backgroundColor: t.accent,
        borderRadius: 8,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
      }}
    >
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" />
        <path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1" />
        <path d="M2 21h20" />
        <path d="M7 8v3" />
        <path d="M12 8v3" />
        <path d="M17 8v3" />
        <path d="M7 4h.01" />
        <path d="M12 4h.01" />
        <path d="M17 4h.01" />
      </svg>
    </div>
  );

  // Header text
  const headerText = (
    <div
      key="header"
      style={{
        position: "absolute",
        top: 190,
        left: 60,
        right: 60,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        fontFamily: "Inter",
        color: t.headerText,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          fontSize: 72,
          fontWeight: 800,
          lineHeight: 1.05,
          marginBottom: 14,
        }}
      >
        {`Happy Birthday ${firstName}!`}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          fontSize: 34,
          fontWeight: 500,
          color: t.subText,
          lineHeight: 1.3,
        }}
      >
        {`From ${roomName} · ${wishCount} ${wishCount === 1 ? "note" : "notes"} on the wall`}
      </div>
    </div>
  );

  // Count hero pill (for N ≥ 40)
  const countPill =
    wishCount >= 40 ? (
      <div
        key="countpill"
        style={{
          position: "absolute",
          top: 470,
          left: W / 2 - 260,
          width: 520,
          height: 64,
          backgroundColor: t.accent,
          borderRadius: 32,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 8px 24px rgba(0,0,0,0.2)",
        }}
      >
        <span
          style={{
            fontFamily: "Inter",
            fontSize: 34,
            fontWeight: 800,
            color: "#ffffff",
          }}
        >
          {`${wishCount} wishes for ${firstName}`}
        </span>
      </div>
    ) : null;

  // Notes
  const notesEls = placed.map((note) => {
    const tColor = theme.notePalette[note.paletteIndex % theme.notePalette.length];
    const maxChars = estimateCharsPerLine(tier.wishFontPx, tier.noteW - 60);
    const wishLines = wrapByChars(note.message, Math.min(tier.maxWishChars, maxChars)).slice(
      0,
      tier.maxWishLines,
    );
    const senderFirst = (note.senderName ?? "").trim().split(/\s+/)[0] || "a friend";

    const hasImage = Boolean(note.imageUrl);
    const imageUrl = hasImage ? imageDataUrls.get(note.id) : null;

    return (
      <div
        key={note.id}
        style={{
          position: "absolute",
          left: note.x - tier.noteW / 2,
          top: note.y - tier.noteH / 2,
          width: tier.noteW,
          height: tier.noteH,
          backgroundColor: tColor,
          borderRadius: 16,
          ...(hasImage ? {} : { border: `3px solid ${t.accent}` }),
          transform: `rotate(${note.rot}deg)`,
          boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {hasImage && imageUrl ? (
          <>
            <img
              src={imageUrl}
              alt={`Wish photo from ${note.senderName}`}
              style={{
                width: "100%",
                height: "58%",
                objectFit: "cover",
                backgroundColor: "#e8e4f0",
              }}
            />
            <div
              style={{
                padding: 12,
                flex: 1,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  fontFamily: "Inter",
                  fontSize: tier.wishFontPx,
                  fontWeight: 700,
                  color: t.headerText,
                  lineHeight: 1.25,
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {wishLines.map((l, i) => (
                  <span key={i}>{l}</span>
                ))}
              </div>
              <div
                style={{
                  display: "flex",
                  marginTop: 8,
                  fontFamily: "Inter",
                  fontSize: tier.senderFontPx,
                  fontWeight: 800,
                  color: t.subText,
                  lineHeight: 1.2,
                }}
              >
                {`— ${senderFirst}`}
              </div>
            </div>
          </>
        ) : (
          <>
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: 20,
              }}
            >
              <div
                style={{
                  fontFamily: "Inter",
                  fontSize: tier.wishFontPx,
                  fontWeight: 700,
                  color: t.headerText,
                  lineHeight: 1.25,
                  textAlign: "center",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  marginTop: note.message ? 10 : 0,
                }}
              >
                {wishLines.map((l, i) => (
                  <span key={i}>{l}</span>
                ))}
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  marginTop: 10,
                  fontFamily: "Inter",
                  fontSize: tier.senderFontPx,
                  fontWeight: 800,
                  color: t.subText,
                  lineHeight: 1.2,
                }}
              >
                {`— ${senderFirst}`}
              </div>
            </div>
          </>
        )}
      </div>
    );
  });

  // Names cloud (for N ≥ 40)
  const namesCloud =
    wishCount >= 40 && placed.length > 0 ? (
      <div
        key="namescloud"
        style={{
          position: "absolute",
          bottom: 230,
          left: 60,
          right: 60,
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          fontFamily: "Inter",
          fontSize: 20,
          color: t.subText,
          textAlign: "center",
          lineHeight: 1.4,
        }}
      >
        {placed.map((n, i) => {
          const first = (n.senderName ?? "").trim().split(/\s+/)[0] || "a friend";
          return (
            <span key={i} style={{ margin: "0 6px" }}>
              {`${first}${i < placed.length - 1 ? " · " : ""}`}
            </span>
          );
        })}
      </div>
    ) : null;

  // More-wishes pill
  const morePill =
    wishCount > tier.drawCapacity ? (
      <div
        key="morepill"
        style={{
          position: "absolute",
          bottom: 300,
          left: W / 2 - 180,
          width: 360,
          height: 40,
          backgroundColor: "rgba(255,255,255,0.15)",
          borderRadius: 20,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <span
          style={{
            fontFamily: "Inter",
            fontSize: 20,
            fontWeight: 700,
            color: t.headerText,
          }}
        >
          {`+${wishCount - tier.drawCapacity} more wishes on the wall`}
        </span>
      </div>
    ) : null;

  // Footer
  const footer = (
    <div
      key="footer"
      style={{
        position: "absolute",
        bottom: 90,
        left: 60,
        right: 60,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        fontFamily: "Inter",
      }}
    >
      <div
        style={{
          display: "flex",
          fontSize: 30,
          fontWeight: 800,
          color: t.footerText,
          marginBottom: 6,
        }}
      >
        bdap
      </div>
      <div style={{ display: "flex", fontSize: 18, fontWeight: 500, color: t.subText }}>
        the birthday app · app.bdap.surf
      </div>
    </div>
  );

  return (
    <div style={bgStyle}>
      {cakeIcon}
      {headerText}
      {countPill}
      {notesEls}
      {namesCloud}
      {morePill}
      {footer}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Text helpers (duplicated here since poster-card.ts is client-safe)
// ---------------------------------------------------------------------------

function wrapByChars(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const pieces = word.length > maxChars ? breakWord(word, maxChars) : [word];
    for (const piece of pieces) {
      const test = line ? `${line} ${piece}` : piece;
      if (test.length > maxChars && line) {
        lines.push(line);
        line = piece;
      } else {
        line = test;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function breakWord(word: string, maxChars: number): string[] {
  const parts: string[] = [];
  for (let i = 0; i < word.length; i += maxChars) {
    parts.push(word.slice(i, i + maxChars));
  }
  return parts;
}

function estimateCharsPerLine(fontSizePx: number, boxWidthPx: number): number {
  return Math.max(1, Math.floor(boxWidthPx / (fontSizePx * 0.55)));
}

// ---------------------------------------------------------------------------
// Main entry: build ImageResponse
// ---------------------------------------------------------------------------

interface PosterOptions {
  celebrationId: string;
  roomId: string;
  roomName: string;
  firstName: string;
  theme: PosterThemeId;
  wishCount: number;
  wishes: Wish[];
  revealed: boolean;
  cookieHeader?: string;
  sameOrigin?: string;
}

/**
 * Build a poster ImageResponse for a revealed wall.
 * Returns null if wishCount === 0 (no poster for empty walls).
 */
async function buildPosterResponse(opts: PosterOptions): Promise<Response | null> {
  if (opts.wishCount === 0 || !opts.revealed) return null;

  const tier = tierForN(opts.wishCount)!;
  const theme = POSTER_THEMES[opts.theme] ?? POSTER_THEMES["pastel"];

  // Select notes to draw
  const notesToDraw = selectNotesForPoster(opts.wishes, tier.drawCapacity);

  // Fetch wish photos as data URLs
  const imageDataUrls = new Map<string, string>();
  const photoPromises: Promise<void>[] = [];
  for (const note of notesToDraw) {
    const imageUrl = note.imageUrl;
    if (!imageUrl) continue;
    photoPromises.push(
      (async () => {
        try {
          const sendCookie = opts.sameOrigin && imageUrl.startsWith(opts.sameOrigin) ? opts.cookieHeader : undefined;
          const dataUrl = await fetchImageAsDataUrl(imageUrl, sendCookie);
          if (dataUrl) imageDataUrls.set(note.id, dataUrl);
        } catch {
          // skip photo on failure
        }
      })(),
    );
  }
  await Promise.all(photoPromises);

  const notesAreaTop = 600;
  const notesAreaBottom = 1620;
  const placed = placeNotes(notesToDraw, tier, notesAreaTop, notesAreaBottom);

  const input: PosterInput = {
    celebrationId: opts.celebrationId,
    roomId: opts.roomId,
    roomName: opts.roomName,
    firstName: opts.firstName,
    theme: opts.theme,
    wishCount: opts.wishCount,
    wishes: placed,
    revealed: opts.revealed,
  };

  const [loadedInter, loadedEmoji] = await loadFonts();

  const fonts: NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"] = loadedInter
    ? [
        { name: "Inter", data: loadedInter, style: "normal", weight: 400 },
        { name: "Inter", data: loadedInter, style: "normal", weight: 500 },
        { name: "Inter", data: loadedInter, style: "normal", weight: 700 },
        { name: "Inter", data: loadedInter, style: "normal", weight: 800 },
      ]
    : [];
  if (loadedEmoji) {
    fonts.push({ name: "Noto Sans Emoji", data: loadedEmoji, style: "normal", weight: 400 });
  }

  return new ImageResponse(
    <Poster input={input} placed={placed} tier={tier} theme={theme} imageDataUrls={imageDataUrls} />,
    {
      width: W,
      height: H,
      ...(fonts.length > 0 ? { fonts } : {}),
    },
  );
}

/**
 * Fetch an image URL and convert to a data URL (for Satori embedding).
 * Returns null on failure.
 */
async function fetchImageAsDataUrl(url: string, cookieHeader?: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      ...(cookieHeader ? { headers: { cookie: cookieHeader } } : {}),
    });
    if (!res.ok || !res.body) return null;
    const ab = await res.arrayBuffer();
    const ct = res.headers.get("content-type") ?? "image/png";
    const b64 = Buffer.from(ab).toString("base64");
    return `data:${ct};base64,${b64}`;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) {
    return NextResponse.json({ error: "Posters aren't set up on this server." }, { status: 500 });
  }
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in again to create a poster." }, { status: 401 });
  }

  const body = await readJson(request);
  const celebrationId = typeof body?.celebrationId === "string" ? body.celebrationId : "";
  const themeRaw = typeof body?.theme === "string" ? body.theme : "pastel";
  const theme: PosterThemeId =
    themeRaw in (POSTER_THEME_IDS as Record<string, unknown>) ? (themeRaw as PosterThemeId) : "pastel";
  if (!celebrationId) {
    return NextResponse.json({ error: "Invalid celebration." }, { status: 400 });
  }

  // wall_info enforces membership + access; raised not_found for non-members
  // or unrevealed walls. We treat any failure as "not available to you".
  const { data: infoRows, error: infoErr } = await supabase.rpc("wall_info", { p_celebration: celebrationId });
  if (infoErr || !Array.isArray(infoRows) || infoRows.length === 0) {
    return NextResponse.json({ error: "This wall isn't available to you yet." }, { status: 403 });
  }
  const info = infoRows[0] as Record<string, unknown>;
  if (!(info as { revealed?: boolean }).revealed) {
    return NextResponse.json({ error: "This wall hasn't been revealed yet." }, { status: 403 });
  }

  // wall_wishes returns only wishes visible to the caller (excludes other
  // people's private wishes unless the caller is the birthday person).
  const { data: wishRows, error: wishErr } = await supabase.rpc("wall_wishes", { p_celebration: celebrationId });
  if (wishErr) {
    return NextResponse.json({ error: "Couldn't load wishes for the poster." }, { status: 500 });
  }

  const wishes = ((wishRows as unknown[]) ?? []).map((w) => {
    const row = w as Record<string, unknown>;
    let imageUrl = (row.image_url as string | undefined) ?? null;
    // Resolve storage/proxy URLs to absolute so the poster renderer can fetch them.
    if (imageUrl && imageUrl.startsWith("/media/")) {
      imageUrl = `${request.nextUrl.origin}${imageUrl}`;
    }
    return {
      id: String(row.id),
      celebrationId,
      authorId: String(row.author_id),
      authorName: String(row.author_name ?? "A friend"),
      message: String(row.message ?? ""),
      imageUrl,
      isPrivate: Boolean(row.is_private),
      color: (row.color as "sun" | "pink" | "mint" | "sky" | "white") ?? "sun",
      x: Number(row.x ?? 0),
      y: Number(row.y ?? 0),
      rotation: Number(row.rotation ?? 0),
      createdAt: String(row.created_at ?? new Date().toISOString()),
      mine: String(row.author_id) === user.id,
    };
  });

  const wishCount = Number(info.wish_count ?? wishes.length);
  const firstName = String(info.birthday_name ?? "").split(" ")[0] || "Friend";
  const roomName = String(info.room_name ?? "");
  const roomId = String(info.room_id ?? "");

  // Check cache first
  const key = cacheKey(celebrationId, theme, wishes.map((w) => ({ id: w.id, message: w.message })));
  const cached = POSTER_CACHE.get(key);
  if (cached) {
    return new NextResponse(cached.blob, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
        "ETag": cached.etag,
        "X-Poster-Cache": "hit",
      },
    });
  }

  let blob: Blob;
  try {
    const response = await buildPosterResponse({
      celebrationId,
      roomId,
      roomName,
      firstName,
      theme,
      wishCount,
      wishes,
      revealed: true,
      cookieHeader: request.headers.get("cookie") ?? undefined,
      sameOrigin: request.nextUrl.origin,
    });

    if (!response) {
      return NextResponse.json({ error: "This wall has no wishes to put on a poster." }, { status: 400 });
    }

    blob = await response.blob();
  } catch (err) {
    console.error("poster generation failed", err);
    const detail = (err instanceof Error ? err.message : String(err)).slice(0, 200);
    return NextResponse.json({ error: detail ? `Couldn't generate poster: ${detail}` : "Couldn't generate poster." }, { status: 500 });
  }
  const etag = `"${key.slice(0, 16)}"`;
  POSTER_CACHE.set(key, { blob, etag });
  evictCacheIfNeeded();

  return new NextResponse(blob, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
      "ETag": etag,
      "X-Poster-Cache": "miss",
    },
  });
}

const POSTER_THEME_IDS: Record<string, boolean> = {
  "minimal-noir": true,
  dreamscape: true,
  pastel: true,
  "pixel-party": true,
  "comic-vibes": true,
  "nature-sketch": true,
};
