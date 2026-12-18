// Pure helpers for the Bday Wall card stack, reactions, relative timestamps, and filenames.
import { WISH_REACTION_EMOJIS, type WishReactionEmoji, type WishReactionsMap, type WishReactionSummary } from "@/lib/types";

export { WISH_REACTION_EMOJIS };

/** Next index in the Bday Wall stack. Index `total` represents the end card. */
export function nextStackIndex(current: number, total: number): number {
  if (total <= 0) return 0;
  if (current < 0) return 0;
  if (current >= total) return total;
  return current + 1;
}

/** Previous index in the Bday Wall stack (moves back from the end card to the last wish). */
export function prevStackIndex(current: number, total: number): number {
  if (total <= 0) return 0;
  if (current <= 0) return 0;
  if (current > total) return total - 1;
  return current - 1;
}

/** Keep a stack index inside `[0, total]` (or `0` when the wall is empty). */
export function clampStackIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(index, total));
}

/** True when the viewer is on the "That's all N wishes" end card. */
export function isEndCard(index: number, total: number): boolean {
  return total > 0 && index >= total;
}

/** Immutable toggle of the current user's reaction on a wish. */
export function toggleReactionState(
  state: WishReactionsMap,
  wishId: string,
  emoji: WishReactionEmoji,
): WishReactionsMap {
  const existing = state[wishId] ?? [];
  const found = existing.find((r) => r.emoji === emoji);
  let next: WishReactionSummary[];

  if (found) {
    next = existing
      .map((r) =>
        r.emoji === emoji
          ? { ...r, mine: !r.mine, count: Math.max(0, r.count + (r.mine ? -1 : 1)) }
          : r,
      )
      .filter((r) => r.count > 0);
  } else {
    next = [...existing, { emoji, count: 1, mine: true }];
  }

  return { ...state, [wishId]: next };
}

/** Short relative timestamp for a wish card ("just now", "5m ago", "2h ago", "3d ago", "14 Mar"). */
export function formatWishRelativeTime(isoDate: string, nowMs: number = Date.now()): string {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date(ms);
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

/** Safe PNG download filename: `bday-wall-<sender>-<n>.png`. */
export function sanitizeCardFilename(senderName: string, indexOneBased: number): string {
  const first = (senderName.trim().split(/\s+/)[0] ?? "friend").toLowerCase();
  const slug = first.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "friend";
  const n = Math.max(1, Math.floor(indexOneBased));
  return `bday-wall-${slug}-${n}.png`;
}

/** Aggregate raw reaction rows into a per-wish summary map ordered by WISH_REACTION_EMOJIS. */
export function aggregateWishReactions(
  rows: { wishId: string; userId: string; emoji: string }[],
  meId: string,
): WishReactionsMap {
  const byWish = new Map<string, Map<WishReactionEmoji, { count: number; mine: boolean }>>();
  const valid = new Set<string>(WISH_REACTION_EMOJIS);

  for (const row of rows) {
    if (!valid.has(row.emoji)) continue;
    const emoji = row.emoji as WishReactionEmoji;
    let map = byWish.get(row.wishId);
    if (!map) {
      map = new Map();
      byWish.set(row.wishId, map);
    }
    const prev = map.get(emoji) ?? { count: 0, mine: false };
    prev.count += 1;
    if (row.userId === meId) prev.mine = true;
    map.set(emoji, prev);
  }

  const out: WishReactionsMap = {};
  for (const [wishId, map] of byWish.entries()) {
    const list: WishReactionSummary[] = [];
    for (const emoji of WISH_REACTION_EMOJIS) {
      const entry = map.get(emoji);
      if (entry && entry.count > 0) list.push({ emoji, count: entry.count, mine: entry.mine });
    }
    if (list.length > 0) out[wishId] = list;
  }
  return out;
}

export interface BoardNotePosition {
  id: string;
  x: number;
  y: number;
  /** Optional estimated note height as a percentage of the canvas height. */
  heightPct?: number;
}

export interface BoardLayoutOptions {
  cols?: number;
  noteWidthPct?: number;
  noteHeightPct?: number;
  maxX?: number;
  maxY?: number;
  /** IDs manually dragged this session — keep them exactly where placed. */
  pinnedIds?: Set<string>;
}

/** Estimate a Board sticky note's rendered height in pixels (handles 500-char words & photos). */
export function estimateBoardNoteHeightPx(message: string, hasImage: boolean, cols = 2): number {
  const trimmed = message.trim();
  const isLong = trimmed.length > 220;
  const charsPerLine = isLong ? (cols >= 4 ? 27 : 22) : cols >= 4 ? 22 : 18;
  let lines = 0;
  if (trimmed.length > 0) {
    for (const para of trimmed.split(/\r?\n/)) {
      lines += Math.max(1, Math.ceil(para.length / charsPerLine));
    }
  }
  const textHeight = lines * (isLong ? 16 : 19);
  const photoHeight = hasImage ? 216 : 0;
  // Base accounts for top padding/tape, bottom author line, and subtle rotation margin.
  return Math.max(110, 66 + photoHeight + textHeight);
}

/**
 * Keeps Board notes readable by gently nudging heavily overlapping default
 * notes apart using each note's height. Small playful corner overlaps are
 * allowed, well-spaced notes keep their saved coordinates, and manually
 * dragged notes stay put.
 */
export function layoutBoardNotes(
  notes: BoardNotePosition[],
  options: BoardLayoutOptions = {},
): Map<string, { x: number; y: number }> {
  const cols = Math.max(1, options.cols ?? 2);
  const noteW = options.noteWidthPct ?? (cols >= 4 ? 21 : 46);
  const defaultH = options.noteHeightPct ?? 24;
  const maxX = options.maxX ?? (cols >= 4 ? 78 : 52);
  const maxY = options.maxY ?? 94;
  const pinned = options.pinnedIds;

  // Allow slight edge/corner kiss (~85% horizontal / ~90% vertical clearance)
  // while guaranteeing tall 500-char notes never cover notes below them.
  const minDx = noteW * 0.85;

  const placed: { id: string; x: number; y: number; h: number }[] = [];
  const result = new Map<string, { x: number; y: number }>();

  const overlapsHeavily = (x: number, y: number, h: number) =>
    placed.some(
      (p) =>
        Math.abs(p.x - x) < minDx &&
        y < p.y + p.h * 0.92 &&
        p.y < y + h * 0.92,
    );

  // Track bottom edge per column for compact masonry placement on collision.
  const colBottom = new Array<number>(cols).fill(2);
  const colStep = cols === 1 ? 0 : maxX / (cols - 1);

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    const h = Math.max(4, n.heightPct ?? defaultH);
    const localMaxY = Math.max(2, Math.min(maxY, 100 - Math.min(h, 45)));
    let x = Math.max(0, Math.min(maxX, n.x));
    let y = Math.max(2, Math.min(localMaxY, n.y));

    if (!pinned?.has(n.id) && overlapsHeavily(x, y, h)) {
      // Pick the shortest column so tall notes never push everything far away.
      let bestCol = 0;
      for (let c = 1; c < cols; c++) {
        if (colBottom[c]! < colBottom[bestCol]!) bestCol = c;
      }
      const jitterX = ((i * 5 + bestCol * 3) % 5) - 2; // -2%..+2%
      const candX = Math.max(0, Math.min(maxX, Math.round(bestCol * colStep + jitterX)));
      const candY = Math.max(2, Math.min(localMaxY, Math.round(colBottom[bestCol]!)));
      x = candX;
      y = candY;

      // In case a manually placed note occupies that exact slot, walk down.
      let guard = 0;
      while (overlapsHeavily(x, y, h) && y < localMaxY && guard < 20) {
        y = Math.min(localMaxY, y + Math.max(4, h * 0.45));
        guard++;
      }
    }

    // Update the column whose horizontal band holds this note.
    const colIdx = cols === 1 ? 0 : Math.max(0, Math.min(cols - 1, Math.round(x / colStep)));
    colBottom[colIdx] = Math.max(colBottom[colIdx]!, y + h * 0.96 + 1.5);

    placed.push({ id: n.id, x, y, h });
    result.set(n.id, { x, y });
  }

  return result;
}
