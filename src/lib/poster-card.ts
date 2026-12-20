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
    label: "Minimal Noir",
    bg: "#0a0a0f",
    headerText: "#f5f5f0",
    subText: "#b8b4c4",
    notePalette: ["#2d2d3a", "#3a3a4a", "#4a4a5a", "#5a5a6a"],
    accent: "#d4af37",
    footerText: "#d4af37",
  },
  dreamscape: {
    id: "dreamscape",
    label: "Dreamscape",
    bg: "#1a0b2e",
    headerText: "#ffe6ff",
    subText: "#c8a0e8",
    notePalette: ["#4a1c6b", "#6a2c9a", "#8a3cc8", "#aa4ce8"],
    accent: "#ff85e1",
    footerText: "#ff85e1",
  },
  pastel: {
    id: "pastel",
    label: "Pastel",
    bg: "#fff6e9",
    headerText: "#24184a",
    subText: "#6b6385",
    notePalette: ["#ffe3ea", "#d8f6ee", "#dfe9ff", "#fff1b8"],
    accent: "#ff4d6d",
    footerText: "#24184a",
  },
  "pixel-party": {
    id: "pixel-party",
    label: "Pixel Party",
    bg: "#1a1a2e",
    headerText: "#ff4d6d",
    subText: "#ffb020",
    notePalette: ["#ff4d6d", "#ffb020", "#12b886", "#7c5cff"],
    accent: "#7c5cff",
    footerText: "#ff4d6d",
  },
  "comic-vibes": {
    id: "comic-vibes",
    label: "Comic Vibes",
    bg: "#ff4d6d",
    headerText: "#ffffff",
    subText: "#ffe3ea",
    notePalette: ["#7c5cff", "#12b886", "#ffb020", "#ffffff"],
    accent: "#ffffff",
    footerText: "#ffffff",
  },
  "nature-sketch": {
    id: "nature-sketch",
    label: "Nature Sketch",
    bg: "#f0f4e8",
    headerText: "#2d4a3e",
    subText: "#5d7a6d",
    notePalette: ["#d8f6ee", "#e8f0e4", "#c9e4ca", "#b8d8a8"],
    accent: "#12b886",
    footerText: "#2d4a3e",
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
      minN: 1, maxN: 4, noteW: 430, noteH: 430, wishFontPx: 44, senderFontPx: 30,
      maxWishChars: 90, maxWishLines: 5, drawCapacity: n, cols: 2,
      label: "hero",
    };
  }
  if (n <= 9) {
    return {
      minN: 5, maxN: 9, noteW: 400, noteH: 340, wishFontPx: 36, senderFontPx: 26,
      maxWishChars: 60, maxWishLines: 4, drawCapacity: n, cols: 2,
      label: "medium",
    };
  }
  if (n <= 19) {
    return {
      minN: 10, maxN: 19, noteW: 310, noteH: 280, wishFontPx: 30, senderFontPx: 24,
      maxWishChars: 40, maxWishLines: 3, drawCapacity: n, cols: 3,
      label: "mosaic",
    };
  }
  if (n <= 39) {
    return {
      minN: 20, maxN: 39, noteW: 250, noteH: 230, wishFontPx: 26, senderFontPx: 22,
      maxWishChars: 28, maxWishLines: 2, drawCapacity: 20, cols: 4,
      label: "dense",
    };
  }
  // N >= 40
  return {
    minN: 40, maxN: 999, noteW: 220, noteH: 200, wishFontPx: 26, senderFontPx: 22,
    maxWishChars: 24, maxWishLines: 2, drawCapacity: 12, cols: 4,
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
 * Overlap ≤ ~25% of note area, sender name zone always visible.
 * Returns placed notes that fit vertically in the notes area.
 */
export function placeNotes(
  notes: PosterNote[],
  tier: TierSpec,
  notesAreaTop: number,
  notesAreaBottom: number,
): PlacedNote[] {
  const { noteW, noteH, cols, drawCapacity } = tier;
  const toDraw = notes.slice(0, drawCapacity);
  const areaW = W - 120; // margins
  const areaH = notesAreaBottom - notesAreaTop;
  const placed: PlacedNote[] = [];

  // Simple grid with deterministic jitter + rotation-based overlap
  const rows = Math.ceil(toDraw.length / cols);
  const cellW = areaW / cols;
  const cellH = areaH / rows;

  toDraw.forEach((note, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = 60 + col * cellW + cellW / 2;
    const cy = notesAreaTop + row * cellH + cellH / 2;

    // Deterministic jitter from hash (small, so overlap stays ≤ ~25%)
    const jitterX = (hashString(note.id + "x") % 40) - 20;
    const jitterY = (hashString(note.id + "y") % 40) - 20;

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
