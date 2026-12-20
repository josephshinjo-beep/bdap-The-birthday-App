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
import { readCachedPoster, writeCachedPoster } from "@/lib/poster-cache";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";
import { isMockMode } from "@/lib/supabase/env";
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

function computeWishHash(
  wishCount: number,
  wishes: { id: string; message: string; imageUrl?: string | null }[],
): string {
  const raw = `${wishCount}|${wishes.map((w) => `${w.id}:${w.message}:${w.imageUrl ?? ""}`).join("|")}`;
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) {
    hash = (hash << 5) + hash + raw.charCodeAt(i);
    hash = hash & hash;
  }
  return `${wishes.length}:${Math.abs(hash)}`;
}

function cacheKey(celebrationId: string, theme: string, wishHash: string): string {
  return `poster:${celebrationId}:${theme}:${wishHash}`;
}

function evictCacheIfNeeded() {
  if (POSTER_CACHE.size > POSTER_CACHE_MAX) {
    const firstKey = POSTER_CACHE.keys().next().value;
    if (firstKey !== undefined) POSTER_CACHE.delete(firstKey);
  }
}

async function readJson(request: NextRequest, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > maxBytes) return null;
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
let displayFont: ArrayBuffer | null = null;
let handwritingFont: ArrayBuffer | null = null;
let emojiFont: ArrayBuffer | null = null;
let fontsLoaded = false;
const bgDataCache = new Map<PosterThemeId, string | null>();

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

async function loadFonts(): Promise<{
  inter: ArrayBuffer | null;
  display: ArrayBuffer | null;
  handwriting: ArrayBuffer | null;
  emoji: ArrayBuffer | null;
}> {
  if (fontsLoaded) {
    return { inter: interFont, display: displayFont, handwriting: handwritingFont, emoji: emojiFont };
  }
  const cwd = process.cwd();
  const publicDir = path.join(cwd, "public");
  const [interBuf, displayBuf, handwritingBuf, emojiBuf, geistBuf] = await Promise.all([
    readValidFont(path.join(publicDir, "fonts", "Inter-Regular.ttf")),
    readValidFont(path.join(publicDir, "fonts", "Display-Script.ttf")),
    readValidFont(path.join(publicDir, "fonts", "Handwriting.ttf")),
    readValidFont(path.join(publicDir, "fonts", "NotoSansEmoji-Regular.ttf")),
    readValidFont(path.join(cwd, "node_modules", "@vercel", "og", "dist", "Geist-Regular.ttf")),
  ]);
  interFont = interBuf ?? geistBuf;
  displayFont = displayBuf;
  handwritingFont = handwritingBuf;
  emojiFont = emojiBuf;
  fontsLoaded = true;
  return { inter: interFont, display: displayFont, handwriting: handwritingFont, emoji: emojiFont };
}

async function loadBackgroundDataUrl(themeId: PosterThemeId): Promise<string | null> {
  if (bgDataCache.has(themeId)) {
    return bgDataCache.get(themeId) ?? null;
  }
  const bgDir = path.join(process.cwd(), "public", "poster-bg");
  for (const ext of ["jpg", "png", "webp"] as const) {
    try {
      const buf = await fs.readFile(path.join(bgDir, `${themeId}.${ext}`));
      const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
      bgDataCache.set(themeId, dataUrl);
      return dataUrl;
    } catch {
      // try next extension
    }
  }
  bgDataCache.set(themeId, null);
  return null;
}

let logoDataCache: string | null | undefined;
async function loadLogoDataUrl(): Promise<string | null> {
  if (logoDataCache !== undefined) return logoDataCache;
  try {
    const buf = await fs.readFile(path.join(process.cwd(), "public", "icons", "icon-192.png"));
    logoDataCache = `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    logoDataCache = null;
  }
  return logoDataCache;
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
  bgDataUrl: string | null;
  logoDataUrl: string | null;
  displayFamily: string;
  handwritingFamily: string;
}

const INK_DARK = "#1e1738";
const INK_MUTED = "#413763";
const PIN_COLORS = ["#f46b8a", "#9b6dff", "#f2c14e", "#3cc49d", "#5fa8ff", "#ff8e6e"];

function PosterBackdrop({ theme }: { theme: (typeof POSTER_THEMES)[PosterThemeId] }) {
  const isDark = theme.id === "minimal-noir" || theme.id === "dreamscape" || theme.id === "pixel-party";
  const isGold = theme.id === "minimal-noir";
  const isDream = theme.id === "dreamscape";
  const isPastel = theme.id === "pastel" || theme.id === "nature-sketch";

  const glowBg = isGold
    ? "radial-gradient(circle at 50% 24%, rgba(30,58,125,0.68) 0%, rgba(11,22,55,0.45) 45%, rgba(4,9,24,0.92) 100%)"
    : isDream
      ? "radial-gradient(circle at 50% 22%, rgba(124,77,255,0.45) 0%, rgba(56,31,115,0.5) 48%, rgba(20,12,48,0.95) 100%)"
      : isPastel
        ? "radial-gradient(circle at 50% 18%, rgba(255,222,235,0.55) 0%, rgba(253,246,236,0.2) 55%, rgba(235,225,255,0.45) 100%)"
        : "radial-gradient(circle at 50% 22%, rgba(255,255,255,0.18) 0%, rgba(0,0,0,0.22) 100%)";

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: W,
        height: H,
        display: "flex",
        backgroundImage: glowBg,
      }}
    >
      {/* Ambient edge glows */}
      <div
        style={{
          position: "absolute",
          top: -120,
          left: -140,
          width: 460,
          height: 460,
          borderRadius: 999,
          display: "flex",
          backgroundColor: isDark ? "rgba(124, 92, 255, 0.16)" : "rgba(255, 182, 213, 0.32)",
        }}
      />
      <div
        style={{
          position: "absolute",
          bottom: 80,
          right: -140,
          width: 500,
          height: 500,
          borderRadius: 999,
          display: "flex",
          backgroundColor: isGold ? "rgba(242, 193, 78, 0.09)" : isDark ? "rgba(255, 133, 225, 0.14)" : "rgba(182, 232, 214, 0.34)",
        }}
      />

      {/* Bunting flags for pastel / nature / comic */}
      {(isPastel || theme.id === "comic-vibes") && (
        <svg width={W} height={220} viewBox="0 0 1080 220" style={{ position: "absolute", top: 0, left: 0 }}>
          <path d="M-10 35 Q160 115 360 55" stroke={theme.accent} strokeWidth="3" fill="none" opacity="0.55" />
          <polygon points="30,54 74,66 44,104" fill="#ffb9ce" />
          <polygon points="105,74 150,82 122,122" fill="#ffe47a" />
          <polygon points="182,82 228,82 204,124" fill="#b4ebd6" />
          <polygon points="258,76 302,68 286,112" fill="#d4b8ff" />
          <path d="M720 55 Q920 115 1090 35" stroke={theme.accent} strokeWidth="3" fill="none" opacity="0.55" />
          <polygon points="778,68 822,76 794,112" fill="#b3dcff" />
          <polygon points="852,82 898,82 876,124" fill="#ffb9ce" />
          <polygon points="930,82 975,74 958,122" fill="#ffe47a" />
          <polygon points="1006,66 1050,54 1036,104" fill="#d4b8ff" />
        </svg>
      )}

      {/* Balloons top-left for pastel / dreamscape */}
      {(isPastel || isDream || theme.id === "pixel-party") && (
        <svg width={240} height={360} viewBox="0 0 240 360" style={{ position: "absolute", top: 36, left: 16 }}>
          <path d="M62 162 Q68 245 108 320" stroke={isDark ? "#b9a8e8" : "#9b8ab8"} strokeWidth="2" fill="none" opacity="0.65" />
          <path d="M126 144 Q122 230 112 320" stroke={isDark ? "#b9a8e8" : "#9b8ab8"} strokeWidth="2" fill="none" opacity="0.65" />
          <path d="M158 192 Q144 256 116 320" stroke={isDark ? "#b9a8e8" : "#9b8ab8"} strokeWidth="2" fill="none" opacity="0.65" />
          <ellipse cx="62" cy="108" rx="44" ry="54" fill={isDark ? "#8b72e8" : "#d4b8ff"} opacity="0.88" />
          <ellipse cx="48" cy="88" rx="10" ry="18" fill="#ffffff" opacity="0.32" />
          <ellipse cx="126" cy="92" rx="42" ry="52" fill={isDark ? "#ff85b3" : "#ffb7cf"} opacity="0.92" />
          <ellipse cx="112" cy="74" rx="9" ry="16" fill="#ffffff" opacity="0.32" />
          <ellipse cx="158" cy="144" rx="34" ry="42" fill={isDark ? "#66b2ff" : "#ffe47a"} opacity="0.9" />
        </svg>
      )}

      {/* Crescent moon & stars for dreamscape */}
      {isDream && (
        <svg width={260} height={260} viewBox="0 0 260 260" style={{ position: "absolute", top: 44, right: 32 }}>
          <circle cx="168" cy="106" r="58" fill="#ffe799" />
          <circle cx="192" cy="94" r="52" fill="#231852" />
          <circle cx="66" cy="54" r="4" fill="#ffe799" />
          <circle cx="98" cy="138" r="3" fill="#ffffff" opacity="0.8" />
          <circle cx="128" cy="40" r="3" fill="#ff99b8" />
          <circle cx="226" cy="182" r="4" fill="#ffe799" />
        </svg>
      )}

      {/* Gold confetti sparkles & ribbons for dark/festive themes */}
      {(isGold || theme.id === "pixel-party" || theme.id === "comic-vibes") && (
        <svg width={W} height={H} viewBox="0 0 1080 1920" style={{ position: "absolute", top: 0, left: 0 }}>
          <path d="M-20 380 Q90 390 140 445" stroke={theme.accent} strokeWidth="7" strokeLinecap="round" fill="none" opacity="0.7" />
          <path d="M1100 350 Q985 385 950 450" stroke={theme.accent} strokeWidth="7" strokeLinecap="round" fill="none" opacity="0.7" />
          <circle cx="165" cy="160" r="5" fill={theme.accent} opacity="0.8" />
          <circle cx="240" cy="110" r="3" fill="#ffffff" opacity="0.65" />
          <circle cx="885" cy="135" r="5" fill={theme.accent} opacity="0.8" />
          <circle cx="945" cy="210" r="4" fill="#ffffff" opacity="0.6" />
          <circle cx="90" cy="540" r="4" fill={theme.accent} opacity="0.7" />
          <circle cx="995" cy="575" r="4" fill={theme.accent} opacity="0.7" />
          <circle cx="130" cy="1690" r="4" fill={theme.accent} opacity="0.65" />
          <circle cx="950" cy="1680" r="5" fill={theme.accent} opacity="0.65" />
          <rect x="120" y="270" width="14" height="7" rx="2" fill={theme.accent} opacity="0.75" />
          <rect x="935" y="295" width="14" height="7" rx="2" fill="#ffb7cf" opacity="0.75" />
        </svg>
      )}
    </div>
  );
}

function NoteDoodle({ index, color }: { index: number; color: string }) {
  const kind = index % 4;
  if (kind === 0) {
    // Heart
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
      </svg>
    );
  }
  if (kind === 1) {
    // Party hat / cone
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.8 11.3 2 22l10.7-3.79" />
        <path d="M4 3h.01" />
        <path d="M22 8h.01" />
        <path d="M15 2h.01" />
        <path d="M22 20h.01" />
        <path d="m22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10" />
        <path d="M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z" />
      </svg>
    );
  }
  if (kind === 2) {
    // Sparkle star
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" />
      </svg>
    );
  }
  // Double-star sparkle
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
    </svg>
  );
}

function Poster({
  input,
  placed,
  tier,
  theme,
  imageDataUrls,
  bgDataUrl,
  logoDataUrl,
  displayFamily,
  handwritingFamily,
}: PosterProps) {
  const { firstName, roomName, wishCount } = input;
  const t = theme;
  const isCountTier = tier.label === "count";
  const isMosaicTier = tier.label === "mosaic";
  const usePushpins = tier.label === "medium" || tier.label === "count";
  const isDark = t.id === "minimal-noir" || t.id === "dreamscape" || t.id === "pixel-party";
  const remaining = Math.max(0, wishCount - tier.drawCapacity);
  const hasBgImage = Boolean(bgDataUrl);

  // Background
  const bgStyle = {
    backgroundColor: t.bg,
    width: W,
    height: H,
    display: "flex",
    position: "relative" as const,
  };

  // Decorative top bdap logo emblem (only shown when no background artwork is loaded)
  const cakeIcon = !isCountTier && !hasBgImage && logoDataUrl ? (
    <div
      key="cake"
      style={{
        position: "absolute",
        top: 96,
        left: W / 2 - 44,
        width: 88,
        height: 88,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <img
        src={logoDataUrl}
        width={88}
        height={88}
        alt=""
        style={{ width: 88, height: 88, borderRadius: 20, boxShadow: "0 8px 20px rgba(0,0,0,0.22)" }}
      />
    </div>
  ) : null;

  const headerTop = !hasBgImage
    ? isCountTier
      ? 96
      : 204
    : t.id === "minimal-noir"
      ? 455
      : t.id === "pastel"
        ? 395
        : isCountTier
          ? 210
          : 230;

  // Header text
  const headerText = (
    <div
      key="header"
      style={{
        position: "absolute",
        top: headerTop,
        left: 56,
        right: 56,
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
          justifyContent: "center",
          fontFamily: displayFamily,
          fontSize: isCountTier ? 48 : 56,
          fontWeight: 400,
          color: isDark ? "#ffffff" : t.accent,
          lineHeight: 1.15,
        }}
      >
        Happy Birthday
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          fontFamily: displayFamily,
          fontSize: isCountTier ? 84 : 102,
          fontWeight: 400,
          color: t.headerText,
          lineHeight: 1.12,
          marginTop: 18,
        }}
      >
        {`${firstName}!`}
      </div>
      {/* Underline flourish */}
      <svg width="280" height="16" viewBox="0 0 280 16" style={{ marginTop: 12 }}>
        <path d="M16 10 Q140 2 264 10" stroke={t.accent} strokeWidth="3.5" strokeLinecap="round" fill="none" opacity="0.85" />
      </svg>

      {isCountTier ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            marginTop: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "center",
              fontFamily: displayFamily,
              fontSize: 90,
              fontWeight: 400,
              color: t.accent,
              lineHeight: 1.05,
            }}
          >
            {`${wishCount} wishes`}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 16,
              gap: 16,
            }}
          >
            <div style={{ display: "flex", width: 72, height: 2, backgroundColor: t.accent, opacity: 0.65 }} />
            <div
              style={{
                display: "flex",
                fontSize: 32,
                fontWeight: 700,
                color: t.subText,
              }}
            >
              {`From ${roomName}`}
            </div>
            <div style={{ display: "flex", width: 72, height: 2, backgroundColor: t.accent, opacity: 0.65 }} />
          </div>
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginTop: 18,
            paddingLeft: 28,
            paddingRight: 28,
            paddingTop: 10,
            paddingBottom: 10,
            borderRadius: 999,
            backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(123,67,151,0.09)",
            border: `2px solid ${isDark ? "rgba(255,255,255,0.22)" : "rgba(123,67,151,0.22)"}`,
            fontSize: 28,
            fontWeight: 600,
            color: t.subText,
          }}
        >
          {`From ${roomName} · ${wishCount} ${wishCount === 1 ? "note" : "notes"} on the wall`}
        </div>
      )}
    </div>
  );

  // Subtle background peek notes for the 40+ count collage (Image 4)
  const peekNotes = isCountTier
    ? [
        { left: 14, top: 690, rot: -8, bg: t.notePalette[2 % t.notePalette.length] },
        { left: 840, top: 710, rot: 7, bg: t.notePalette[0 % t.notePalette.length] },
        { left: 26, top: 1060, rot: 6, bg: t.notePalette[3 % t.notePalette.length] },
        { left: 830, top: 1120, rot: -7, bg: t.notePalette[1 % t.notePalette.length] },
        { left: 20, top: 1430, rot: -5, bg: t.notePalette[0 % t.notePalette.length] },
        { left: 820, top: 1410, rot: 8, bg: t.notePalette[2 % t.notePalette.length] },
      ].map((p, idx) => (
        <div
          key={`peek-${idx}`}
          style={{
            position: "absolute",
            left: p.left,
            top: p.top,
            width: 210,
            height: 190,
            borderRadius: 12,
            backgroundColor: p.bg,
            opacity: 0.42,
            transform: `rotate(${p.rot}deg)`,
            display: "flex",
          }}
        />
      ))
    : null;

  // Notes
  const notesEls = placed.map((note, idx) => {
    const tColor = t.notePalette[(idx + note.paletteIndex) % t.notePalette.length];
    const pinColor = PIN_COLORS[(idx + note.paletteIndex) % PIN_COLORS.length];
    const maxChars = estimateCharsPerLine(tier.wishFontPx, tier.noteW - 56);
    const wishLines = wrapByChars(note.message, Math.min(tier.maxWishChars, maxChars)).slice(
      0,
      tier.maxWishLines,
    );
    const senderFirst = (note.senderName ?? "").trim().split(/\s+/)[0] || "a friend";
    const hasImage = Boolean(note.imageUrl);
    const imageUrl = hasImage ? imageDataUrls.get(note.id) : null;
    const isNameOnlyMosaic = isMosaicTier && !imageUrl;

    // Alternate gentle tilt so adjacent notes look natural
    const tilt = note.rot === 0 ? (idx % 2 === 0 ? -3 : 3) : note.rot;

    return (
      <div
        key={note.id}
        style={{
          position: "absolute",
          left: note.x - tier.noteW / 2,
          top: note.y - tier.noteH / 2,
          width: tier.noteW,
          height: tier.noteH,
          display: "flex",
          flexDirection: "column",
          transform: `rotate(${tilt}deg)`,
        }}
      >
        {/* Note paper */}
        <div
          style={{
            width: tier.noteW,
            height: tier.noteH,
            backgroundColor: tColor,
            borderRadius: 14,
            boxShadow: "0 14px 32px rgba(0,0,0,0.26)",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            position: "relative",
          }}
        >
          {/* Subtle top paper fold/strip */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: 8,
              backgroundColor: "rgba(255,255,255,0.28)",
              display: "flex",
            }}
          />

          {hasImage && imageUrl ? (() => {
            const hasMsg = Boolean(note.message.trim());
            const imgBoxH = Math.round(tier.noteH * (hasMsg ? 0.62 : 0.78));
            const textBoxH = tier.noteH - imgBoxH;
            const imgW = tier.noteW - 24;
            const imgH = imgBoxH - 18;
            return (
              <div
                style={{
                  width: tier.noteW,
                  height: tier.noteH,
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <div
                  style={{
                    width: tier.noteW,
                    height: imgBoxH,
                    paddingTop: 14,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingBottom: 4,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={imageUrl}
                    width={imgW}
                    height={imgH}
                    alt={`Wish photo from ${note.senderName}`}
                    style={{
                      width: imgW,
                      height: imgH,
                      objectFit: "contain",
                      borderRadius: 8,
                    }}
                  />
                </div>
                <div
                  style={{
                    width: tier.noteW,
                    height: textBoxH,
                    paddingLeft: 18,
                    paddingRight: 18,
                    paddingTop: 4,
                    paddingBottom: 14,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: hasMsg ? "space-between" : "flex-end",
                  }}
                >
                  {hasMsg ? (
                    <div
                      style={{
                        fontFamily: handwritingFamily,
                        fontSize: Math.min(26, tier.wishFontPx),
                        fontWeight: 700,
                        color: INK_DARK,
                        lineHeight: 1.2,
                        overflow: "hidden",
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      {wishLines.slice(0, 2).map((l, i) => (
                        <span key={i}>{l}</span>
                      ))}
                    </div>
                  ) : null}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      width: tier.noteW - 36,
                    }}
                  >
                    <div style={{ display: "flex", opacity: 0.55 }}>
                      <NoteDoodle index={idx} color={INK_MUTED} />
                    </div>
                    <div
                      style={{
                        display: "flex",
                        fontFamily: handwritingFamily,
                        fontSize: Math.min(24, tier.senderFontPx),
                        fontWeight: 800,
                        color: INK_DARK,
                      }}
                    >
                      {`— ${senderFirst}`}
                    </div>
                  </div>
                </div>
              </div>
            );
          })() : isNameOnlyMosaic ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: 16,
                position: "relative",
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontFamily: handwritingFamily,
                  fontSize: tier.senderFontPx,
                  fontWeight: 800,
                  color: INK_DARK,
                  textAlign: "center",
                }}
              >
                {senderFirst}
              </div>
              <svg width="90" height="10" viewBox="0 0 90 10" style={{ marginTop: 6 }}>
                <path d="M8 6 Q45 1 82 6" stroke={INK_MUTED} strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.45" />
              </svg>
              <div style={{ position: "absolute", bottom: 14, right: 14, display: "flex", opacity: 0.6 }}>
                <NoteDoodle index={idx} color={INK_MUTED} />
              </div>
            </div>
          ) : (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                padding: tier.label === "hero" ? 28 : 18,
                paddingTop: tier.label === "hero" ? 36 : 26,
                position: "relative",
              }}
            >
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: handwritingFamily,
                  fontSize: tier.wishFontPx,
                  fontWeight: 700,
                  color: INK_DARK,
                  lineHeight: 1.24,
                  textAlign: "center",
                  overflow: "hidden",
                }}
              >
                {wishLines.map((l, i) => (
                  <span key={i}>{l}</span>
                ))}
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 8,
                }}
              >
                <div style={{ display: "flex", opacity: 0.55 }}>
                  <NoteDoodle index={idx} color={INK_MUTED} />
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    fontFamily: handwritingFamily,
                    fontSize: tier.senderFontPx,
                    fontWeight: 800,
                    color: INK_DARK,
                    lineHeight: 1.15,
                  }}
                >
                  {`— ${senderFirst}`}
                  <div style={{ display: "flex", width: 64, height: 2.5, backgroundColor: INK_MUTED, opacity: 0.45, marginTop: 3 }} />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pin or masking tape hardware on top of note */}
        {usePushpins ? (
          <div
            style={{
              position: "absolute",
              top: -12,
              left: tier.noteW / 2 - 14,
              width: 28,
              height: 28,
              borderRadius: 999,
              backgroundColor: pinColor,
              boxShadow: "0 4px 10px rgba(0,0,0,0.32)",
              border: "2px solid rgba(255,255,255,0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                backgroundColor: "rgba(255,255,255,0.65)",
                display: "flex",
              }}
            />
          </div>
        ) : (
          <div
            style={{
              position: "absolute",
              top: -12,
              left: idx % 3 === 0 ? 22 : idx % 3 === 1 ? tier.noteW / 2 - 44 : tier.noteW - 110,
              width: 88,
              height: 26,
              borderRadius: 3,
              backgroundColor: "rgba(255,255,255,0.46)",
              transform: `rotate(${idx % 2 === 0 ? -4 : 4}deg)`,
              boxShadow: "0 2px 6px rgba(0,0,0,0.12)",
              display: "flex",
            }}
          />
        )}
      </div>
    );
  });

  // More-wishes pill (when not all wishes fit on the card)
  const morePill =
    remaining > 0 ? (
      <div
        key="morepill"
        style={{
          position: "absolute",
          bottom: 196,
          left: W / 2 - 250,
          width: 500,
          height: 52,
          backgroundColor: isDark ? "rgba(10,18,46,0.88)" : "rgba(255,255,255,0.92)",
          border: `2px solid ${t.accent}`,
          borderRadius: 999,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 8px 20px rgba(0,0,0,0.22)",
        }}
      >
        <span
          style={{
            fontFamily: "Inter",
            fontSize: 23,
            fontWeight: 800,
            color: isDark ? "#ffffff" : INK_DARK,
          }}
        >
          {`+${remaining} more wishes on the wall`}
        </span>
      </div>
    ) : null;

  // Footer
  const footer = (
    <div
      key="footer"
      style={{
        position: "absolute",
        bottom: 66,
        left: 60,
        right: 60,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        fontFamily: "Inter",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        }}
      >
        {logoDataUrl ? (
          <img
            src={logoDataUrl}
            width={42}
            height={42}
            alt=""
            style={{ width: 42, height: 42, borderRadius: 10 }}
          />
        ) : null}
        <div
          style={{
            display: "flex",
            fontSize: 38,
            fontWeight: 800,
            color: t.footerText,
            letterSpacing: -0.8,
          }}
        >
          bdap
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginTop: 8,
          gap: 12,
        }}
      >
        <div style={{ display: "flex", width: 42, height: 1.5, backgroundColor: t.subText, opacity: 0.4 }} />
        <div style={{ display: "flex", fontSize: 19, fontWeight: 500, color: t.subText, opacity: 0.85 }}>
          the birthday app · bdap.surf
        </div>
        <div style={{ display: "flex", width: 42, height: 1.5, backgroundColor: t.subText, opacity: 0.4 }} />
      </div>
    </div>
  );

  return (
    <div style={bgStyle}>
      {bgDataUrl ? (
        <img
          src={bgDataUrl}
          alt=""
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: W,
            height: H,
            objectFit: "cover",
          }}
        />
      ) : (
        <PosterBackdrop theme={t} />
      )}
      {cakeIcon}
      {headerText}
      {peekNotes}
      {notesEls}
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

  const [loadedFonts, bgDataUrl, logoDataUrl] = await Promise.all([
    loadFonts(),
    loadBackgroundDataUrl(theme.id),
    loadLogoDataUrl(),
  ]);
  const notesAreaTop = !bgDataUrl
    ? tier.label === "count"
      ? 660
      : 540
    : theme.id === "minimal-noir"
      ? tier.label === "count"
        ? 840
        : 760
      : theme.id === "pastel"
        ? tier.label === "count"
          ? 780
          : 700
        : tier.label === "count"
          ? 660
          : 560;
  const notesAreaBottom = tier.label === "count" || tier.label === "dense" ? 1630 : 1715;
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

  const fonts: NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"] = [];
  if (loadedFonts.inter) {
    fonts.push(
      { name: "Inter", data: loadedFonts.inter, style: "normal", weight: 400 },
      { name: "Inter", data: loadedFonts.inter, style: "normal", weight: 500 },
      { name: "Inter", data: loadedFonts.inter, style: "normal", weight: 700 },
      { name: "Inter", data: loadedFonts.inter, style: "normal", weight: 800 },
    );
  }
  if (loadedFonts.display) {
    fonts.push(
      { name: "DisplayScript", data: loadedFonts.display, style: "normal", weight: 400 },
      { name: "DisplayScript", data: loadedFonts.display, style: "normal", weight: 700 },
      { name: "DisplayScript", data: loadedFonts.display, style: "normal", weight: 800 },
    );
  }
  if (loadedFonts.handwriting) {
    fonts.push(
      { name: "Handwriting", data: loadedFonts.handwriting, style: "normal", weight: 400 },
      { name: "Handwriting", data: loadedFonts.handwriting, style: "normal", weight: 700 },
      { name: "Handwriting", data: loadedFonts.handwriting, style: "normal", weight: 800 },
    );
  }
  if (loadedFonts.emoji) {
    fonts.push({ name: "Noto Sans Emoji", data: loadedFonts.emoji, style: "normal", weight: 400 });
  }

  const displayFamily = loadedFonts.display ? "DisplayScript" : "Inter";
  const handwritingFamily = loadedFonts.handwriting ? "Handwriting" : "Inter";

  return new ImageResponse(
    <Poster
      input={input}
      placed={placed}
      tier={tier}
      theme={theme}
      imageDataUrls={imageDataUrls}
      bgDataUrl={bgDataUrl}
      logoDataUrl={logoDataUrl}
      displayFamily={displayFamily}
      handwritingFamily={handwritingFamily}
    />,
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
  if (url.startsWith("data:")) return url;
  if (url.startsWith("/") && !url.startsWith("//")) {
    try {
      const publicDir = path.resolve(process.cwd(), "public");
      const cleanPath = url.split("?")[0]!.replace(/^\/+/, "");
      const absPath = path.resolve(publicDir, cleanPath);
      if (!absPath.startsWith(publicDir + path.sep)) return null;
      const buf = await fs.readFile(absPath);
      const ext = path.extname(absPath).toLowerCase();
      const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      return `data:${mime};base64,${buf.toString("base64")}`;
    } catch {
      return null;
    }
  }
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
  if (!isSameSiteOrigin(request)) {
    return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  }

  const body = await readJson(request, isMockMode ? 65536 : 4096);
  const celebrationId = typeof body?.celebrationId === "string" ? body.celebrationId : "";
  const themeRaw = typeof body?.theme === "string" ? body.theme : "pastel";
  const theme: PosterThemeId =
    themeRaw in (POSTER_THEME_IDS as Record<string, unknown>) ? (themeRaw as PosterThemeId) : "pastel";
  if (!celebrationId) {
    return NextResponse.json({ error: "Invalid celebration." }, { status: 400 });
  }

  let wishes: Wish[];
  let wishCount: number;
  let firstName: string;
  let roomName: string;
  let roomId: string;

  if (isMockMode) {
    const mw = body?.mockWall as Record<string, unknown> | undefined;
    if (!mw || !mw.revealed) {
      return NextResponse.json({ error: "This wall hasn't been revealed yet." }, { status: 403 });
    }
    const rawWishes = Array.isArray(mw.wishes) ? mw.wishes : [];
    wishes = rawWishes.map((w, idx) => {
      const row = w as Record<string, unknown>;
      return {
        id: String(row.id ?? `mock-${idx}`),
        celebrationId,
        authorId: String(row.authorId ?? "mock-user"),
        authorName: String(row.authorName ?? "A friend"),
        message: String(row.message ?? ""),
        imageUrl: typeof row.imageUrl === "string" ? row.imageUrl : null,
        isPrivate: Boolean(row.isPrivate),
        color: (row.color as Wish["color"]) ?? "sun",
        x: Number(row.x ?? 0),
        y: Number(row.y ?? 0),
        rotation: Number(row.rotation ?? 0),
        createdAt: String(row.createdAt ?? new Date().toISOString()),
        mine: Boolean(row.mine),
      };
    });
    wishCount = Number(mw.wishCount ?? wishes.length);
    firstName = String(mw.firstName ?? "").split(" ")[0] || "Friend";
    roomName = String(mw.roomName ?? "Your room");
    roomId = String(mw.roomId ?? "");
  } else {
    const supabase = await getServerSupabase();
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user) {
      return NextResponse.json({ error: "Sign in again to create a poster." }, { status: 401 });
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

    wishes = ((wishRows as unknown[]) ?? []).map((w) => {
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

    wishCount = Number(info.wish_count ?? wishes.length);
    firstName = String(info.birthday_name ?? "").split(" ")[0] || "Friend";
    roomName = String(info.room_name ?? "");
    roomId = String(info.room_id ?? "");
  }

  // Check in-memory cache first, then persistent Supabase Storage cache.
  const wishHash = computeWishHash(wishCount, wishes);
  const key = cacheKey(celebrationId, theme, wishHash);
  const etag = `"${key.slice(0, 16)}"`;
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

  const canUseDbCache = !isMockMode && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const admin = canUseDbCache ? getAdminSupabase() : null;
  if (admin) {
    const dbBytes = await readCachedPoster(admin, celebrationId, theme, wishHash);
    if (dbBytes) {
      const dbBlob = new Blob([dbBytes], { type: "image/png" });
      POSTER_CACHE.set(key, { blob: dbBlob, etag });
      evictCacheIfNeeded();
      return new NextResponse(dbBlob, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=31536000, immutable",
          "ETag": etag,
          "X-Poster-Cache": "db-hit",
        },
      });
    }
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
  POSTER_CACHE.set(key, { blob, etag });
  evictCacheIfNeeded();

  if (admin) {
    const bytes = await blob.arrayBuffer();
    await writeCachedPoster(admin, celebrationId, theme, wishHash, bytes);
  }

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
