// bdap birthday-wall poster library — client-safe pure functions & types.
// The actual ImageResponse rendering lives in the API route (server-only).
//
// Layout rules:
//  * Header (top ~28%): cake icon, "Happy Birthday {name}!", "From {room} · {N} notes"
//  * Notes area: overlapping sticky notes, rotated -6°..+6°, names never covered
//  * Footer: "bdap · the birthday app" + app.bdap.surf inside safe zone
//  * Never covers a sender name; if layout would cover a name, draw fewer notes
//
// Cache key = wallId + theme + wishCount + hash of shown wish ids/text.

import type { Wish, WishColor } from "@/lib/types";

export const W = 1080;
export const H = 1920;

export type PosterThemeId =
  | "minimal-noir"
  | "dreamscape"
  | "pastel"
  | "pixel-party"
  | "comic-vibes"
  | "nature-sketch";

export interface PosterThemeDef {
  id: PosterThemeId;
  label: string;
  bg: string; // canvas background colour
  headerText: string;
  subText: string;
  notePalette: string[]; // pastel colours for notes (cycled, adjacent differ)
  accent: string;
  footerText: string;
}

export const POSTER_THEMES: Record<PosterThemeId, PosterThemeDef> = {
  "minimal-noir": {
    id: "minimal-noir",
    label: "Midnight Gold",
    bg: "#07112b",
    headerText: "#f4cb66",
    subText: "#dce2f0",
    notePalette: ["#ffe47a", "#ffb7cf", "#a6ebd4", "#d3b8ff"],
    accent: "#f2c14e",
    footerText: "#ffffff",
  },
  dreamscape: {
    id: "dreamscape",
    label: "Dreamscape",
    bg: "#1f1548",
    headerText: "#ffffff",
    subText: "#e8dcff",
    notePalette: ["#ffb7cf", "#ffe47a", "#b4ebd6", "#d4b8ff", "#b3dcff", "#ffd0a6"],
    accent: "#ff99b8",
    footerText: "#ffffff",
  },
  pastel: {
    id: "pastel",
    label: "Pastel",
    bg: "#fdf6ec",
    headerText: "#7b4397",
    subText: "#5a4a78",
    notePalette: ["#ffb9ce", "#d6bfff", "#ffe78c", "#b8eed8", "#ffd4b2", "#b7dcff"],
    accent: "#e85d92",
    footerText: "#45296b",
  },
  "pixel-party": {
    id: "pixel-party",
    label: "Pixel Party",
    bg: "#141630",
    headerText: "#ff6b8b",
    subText: "#ffe082",
    notePalette: ["#ffe47a", "#ffb7cf", "#a6ebd4", "#c5b8ff"],
    accent: "#7c5cff",
    footerText: "#ffffff",
  },
  "comic-vibes": {
    id: "comic-vibes",
    label: "Comic Vibes",
    bg: "#ff4d6d",
    headerText: "#ffffff",
    subText: "#fff0f3",
    notePalette: ["#fff199", "#b7f0dd", "#c7dbff", "#ffd2e2"],
    accent: "#ffe066",
    footerText: "#ffffff",
  },
  "nature-sketch": {
    id: "nature-sketch",
    label: "Nature Sketch",
    bg: "#f2f6ea",
    headerText: "#1f4739",
    subText: "#4d7062",
    notePalette: ["#d6f4e4", "#fff0b3", "#e1edd2", "#d0e8f2"],
    accent: "#16a374",
    footerText: "#1f4739",
  },
};

export const DEFAULT_THEME: PosterThemeId = "pastel";

export interface PosterInput {
  celebrationId: string;
  roomId: string;
  roomName: string;
  firstName: string;
  theme: PosterThemeId;
  wishCount: number; // true total (always shown in header)
  wishes: PosterNote[]; // already selected + sorted notes to draw
  revealed: boolean;
}

export interface PosterNote {
  id: string;
  message: string;
  senderName: string;
  imageUrl: string | null;
  color: WishColor;
  createdAt: string;
  // Deterministic placement hints (from hash of wish id)
  rot: number; // degrees -6..+6
  paletteIndex: number; // index into theme.notePalette
}

// ---------------------------------------------------------------------------
// Deterministic hash (djb2) for rotation / palette / jitter
// ---------------------------------------------------------------------------

function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash = hash & hash; // convert to 32bit int
  }
  return Math.abs(hash);
}

function wishRot(id: string): number {
  // -6..+6 degrees
  return (hashString(id) % 13) - 6;
}

function wishPaletteIndex(id: string, paletteLen: number): number {
  return hashString(id) % paletteLen;
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

// Escape text for safe insertion into JSX / HTML attributes.
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Simple word wrap by character count (Satori can't measure text, so we
// pre-wrap to a safe max chars per line for the given font size).
function wrapByChars(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    // Break overly long words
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

// Estimate lines needed for a given font size (px → approx chars per line).
// Rough heuristic: average char width ≈ 0.55 * fontSize.
function estimateCharsPerLine(fontSizePx: number, boxWidthPx: number): number {
  return Math.max(1, Math.floor(boxWidthPx / (fontSizePx * 0.55)));
}

// ---------------------------------------------------------------------------
// Note scoring / selection (shared with API route)
// ---------------------------------------------------------------------------

const GENERIC_WISHES = new Set(["hbd", "happy birthday", "happybirthday", "hbday", "bday"]);

function normalizeMessage(msg: string): string {
  return msg.toLowerCase().replace(/[^a-z0-9]/g, "").trim();
}

function isGenericWish(msg: string): boolean {
  const n = normalizeMessage(msg);
  return GENERIC_WISHES.has(n) || n.length <= 2;
}

/**
 * Score and select which wishes to draw when N exceeds tier capacity.
 * Score: has photo > substantive length > recency.
 * Dedupes near-identical generic wishes (max 2).
 * Returns selected notes re-sorted by original wall order.
 */
export function selectNotesForPoster(wishes: Wish[], capacity: number): PosterNote[] {
  const theme = POSTER_THEMES[DEFAULT_THEME];
  const paletteLen = theme.notePalette.length;

  // Score each wish
  const scored = wishes.map((w, idx) => {
    const msgLen = w.message.trim().length;
    const hasPhoto = Boolean(w.imageUrl);
    const isGeneric = isGenericWish(w.message);
    const recency = Date.parse(w.createdAt);
    let score = 0;
    if (hasPhoto) score += 1000;
    if (msgLen > 20) score += 50;
    if (msgLen > 50) score += 50;
    if (!isGeneric) score += 30;
    score += recency / 1e12; // tiny recency boost
    return { w, idx, score };
  });

  // Sort by score desc, then by original order asc for stability
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  // Dedup generic wishes: keep at most 2, then take up to capacity
  const kept: { w: Wish; idx: number; score: number }[] = [];
  let genericKept = 0;
  for (const s of scored) {
    if (isGenericWish(s.w.message)) {
      if (genericKept >= 2) continue;
      genericKept++;
    }
    kept.push(s);
    if (kept.length >= capacity) break;
  }

  // Re-sort by original wall order (idx asc)
  kept.sort((a, b) => a.idx - b.idx);

  return kept.map((s) => ({
    id: s.w.id,
    message: s.w.message,
    senderName: s.w.authorName,
    imageUrl: s.w.imageUrl,
    color: s.w.color,
    createdAt: s.w.createdAt,
    rot: wishRot(s.w.id),
    paletteIndex: wishPaletteIndex(s.w.id, paletteLen),
  }));
}

// ---------------------------------------------------------------------------
// Tier selection
// ---------------------------------------------------------------------------

export interface TierSpec {
  minN: number;
  maxN: number;
  noteW: number;
  noteH: number;
  wishFontPx: number;
  senderFontPx: number;
  maxWishChars: number;
  maxWishLines: number;
  drawCapacity: number; // how many notes to draw max
  cols: number;
  label: string;
}

export function tierForN(n: number): TierSpec | null {
  if (n === 0) return null;
  if (n <= 4) {
    return {
      minN: 1, maxN: 4, noteW: 440, noteH: 430, wishFontPx: 44, senderFontPx: 30,
      maxWishChars: 84, maxWishLines: 4, drawCapacity: n, cols: 2,
      label: "hero",
    };
  }
  if (n <= 9) {
    return {
      minN: 5, maxN: 9, noteW: 306, noteH: 306, wishFontPx: 25, senderFontPx: 22,
      maxWishChars: 75, maxWishLines: 5, drawCapacity: n, cols: 3,
      label: "medium",
    };
  }
  if (n <= 19) {
    return {
      minN: 10, maxN: 19, noteW: 228, noteH: 232, wishFontPx: 22, senderFontPx: 38,
      maxWishChars: 30, maxWishLines: 2, drawCapacity: n, cols: 4,
      label: "mosaic",
    };
  }
  if (n <= 39) {
    return {
      minN: 20, maxN: 39, noteW: 228, noteH: 214, wishFontPx: 22, senderFontPx: 20,
      maxWishChars: 28, maxWishLines: 2, drawCapacity: 16, cols: 4,
      label: "dense",
    };
  }
  // N >= 40
  return {
    minN: 40, maxN: 999, noteW: 294, noteH: 230, wishFontPx: 22, senderFontPx: 20,
    maxWishChars: 54, maxWishLines: 4, drawCapacity: 12, cols: 3,
    label: "count",
  };
}

// ---------------------------------------------------------------------------
// Position layout for notes (deterministic, overlapping, names never covered)
// ---------------------------------------------------------------------------

export interface PlacedNote extends PosterNote {
  x: number; // center x
  y: number; // center y
  w: number;
  h: number;
}

/**
 * Compute positions for notes within a tier.
 * Rows are centered horizontally so odd counts (e.g., 3, 5, 8, 15) stay balanced.
 */
export function placeNotes(
  notes: PosterNote[],
  tier: TierSpec,
  notesAreaTop: number,
  notesAreaBottom: number,
): PlacedNote[] {
  const { noteW, noteH, cols, drawCapacity } = tier;
  const toDraw = notes.slice(0, drawCapacity);
  const areaW = W - 96; // 48px outer margins
  const areaH = notesAreaBottom - notesAreaTop;
  const placed: PlacedNote[] = [];

  const rows = Math.ceil(toDraw.length / cols);
  const rowStep = Math.min(noteH + 22, areaH / Math.max(1, rows));
  const totalBlockH = rows * rowStep;
  const startY = notesAreaTop + Math.max(0, (areaH - totalBlockH) / 2);

  toDraw.forEach((note, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const itemsInRow = Math.min(cols, toDraw.length - row * cols);
    const gapX = Math.min(24, Math.max(10, (areaW - itemsInRow * noteW) / Math.max(1, itemsInRow)));
    const rowW = itemsInRow * noteW + (itemsInRow - 1) * gapX;
    const rowStartX = (W - rowW) / 2;

    const cx = rowStartX + col * (noteW + gapX) + noteW / 2;
    const cy = startY + row * rowStep + rowStep / 2;

    // Gentle deterministic jitter so notes look naturally pinned without clipping
    const jitterX = (hashString(note.id + "x") % 18) - 9;
    const jitterY = (hashString(note.id + "y") % 18) - 9;

    placed.push({
      ...note,
      x: cx + jitterX,
      y: cy + jitterY,
      w: noteW,
      h: noteH,
    });
  });

  return placed;
}
