import { describe, expect, it } from "vitest";
import {
  aggregateWishReactions,
  clampStackIndex,
  estimateBoardNoteHeightPx,
  formatWishRelativeTime,
  isEndCard,
  layoutBoardNotes,
  nextStackIndex,
  prevStackIndex,
  sanitizeCardFilename,
  toggleReactionState,
} from "./bday-wall";
import type { WishReactionsMap } from "./types";

describe("Bday Wall stack navigation", () => {
  it("handles empty stacks cleanly", () => {
    expect(nextStackIndex(0, 0)).toBe(0);
    expect(prevStackIndex(0, 0)).toBe(0);
    expect(clampStackIndex(3, 0)).toBe(0);
    expect(isEndCard(0, 0)).toBe(false);
  });

  it("advances through wishes and stops on the end card", () => {
    expect(nextStackIndex(0, 3)).toBe(1);
    expect(nextStackIndex(1, 3)).toBe(2);
    expect(nextStackIndex(2, 3)).toBe(3); // end card
    expect(nextStackIndex(3, 3)).toBe(3); // stays on end card
    expect(isEndCard(2, 3)).toBe(false);
    expect(isEndCard(3, 3)).toBe(true);
  });

  it("steps backwards from the end card and clamps at 0", () => {
    expect(prevStackIndex(3, 3)).toBe(2);
    expect(prevStackIndex(2, 3)).toBe(1);
    expect(prevStackIndex(0, 3)).toBe(0);
    expect(clampStackIndex(-2, 3)).toBe(0);
    expect(clampStackIndex(9, 3)).toBe(3);
  });
});

describe("toggleReactionState", () => {
  it("adds a new reaction with count 1 and mine=true", () => {
    const next = toggleReactionState({}, "w1", "❤️");
    expect(next.w1).toEqual([{ emoji: "❤️", count: 1, mine: true }]);
  });

  it("removes the reaction when toggled off and drops empty counts", () => {
    const initial: WishReactionsMap = { w1: [{ emoji: "❤️", count: 1, mine: true }] };
    const next = toggleReactionState(initial, "w1", "❤️");
    expect(next.w1).toEqual([]);
  });

  it("decrements without deleting when others also reacted", () => {
    const initial: WishReactionsMap = { w1: [{ emoji: "🎂", count: 3, mine: true }] };
    const off = toggleReactionState(initial, "w1", "🎂");
    expect(off.w1).toEqual([{ emoji: "🎂", count: 2, mine: false }]);
    const backOn = toggleReactionState(off, "w1", "🎂");
    expect(backOn.w1).toEqual([{ emoji: "🎂", count: 3, mine: true }]);
  });

  it("does not mutate previous state or affect other wishes", () => {
    const initial: WishReactionsMap = { w2: [{ emoji: "🎉", count: 1, mine: false }] };
    const next = toggleReactionState(initial, "w1", "🔥");
    expect(initial.w1).toBeUndefined();
    expect(next.w2).toEqual([{ emoji: "🎉", count: 1, mine: false }]);
  });
});

describe("aggregateWishReactions", () => {
  it("groups reactions per wish, marks mine, and orders consistently", () => {
    const map = aggregateWishReactions(
      [
        { wishId: "w1", userId: "u-2", emoji: "🔥" },
        { wishId: "w1", userId: "u-1", emoji: "❤️" },
        { wishId: "w1", userId: "u-2", emoji: "❤️" },
        { wishId: "w1", userId: "u-2", emoji: "invalid" },
      ],
      "u-1",
    );
    expect(map.w1).toEqual([
      { emoji: "❤️", count: 2, mine: true },
      { emoji: "🔥", count: 1, mine: false },
    ]);
  });
});

describe("formatWishRelativeTime", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  it("formats recent timestamps as relative strings", () => {
    expect(formatWishRelativeTime("2026-12-18T11:59:30Z", now)).toBe("just now");
    expect(formatWishRelativeTime("2026-12-18T11:45:00Z", now)).toBe("15m ago");
    expect(formatWishRelativeTime("2026-12-18T10:00:00Z", now)).toBe("2h ago");
    expect(formatWishRelativeTime("2026-12-15T12:00:00Z", now)).toBe("3d ago");
  });

  it("falls back to day and month for older dates", () => {
    expect(formatWishRelativeTime("2026-11-05T12:00:00Z", now)).toBe("5 Nov");
  });

  it("returns empty string for invalid input", () => {
    expect(formatWishRelativeTime("not-a-date", now)).toBe("");
  });
});

describe("sanitizeCardFilename", () => {
  it("builds safe PNG filenames from sender first name and 1-based position", () => {
    expect(sanitizeCardFilename("Kabir Mehta", 3)).toBe("bday-wall-kabir-3.png");
    expect(sanitizeCardFilename("Riya!@#", 1)).toBe("bday-wall-riya-1.png");
    expect(sanitizeCardFilename("   ", 0)).toBe("bday-wall-friend-1.png");
  });
});

describe("layoutBoardNotes", () => {
  it("keeps well-spaced notes in their saved positions", () => {
    const pos = layoutBoardNotes(
      [
        { id: "a", x: 5, y: 5 },
        { id: "b", x: 50, y: 50 },
      ],
      { cols: 2, noteWidthPct: 46, noteHeightPct: 24, maxX: 52, maxY: 84 },
    );
    expect(pos.get("a")).toEqual({ x: 5, y: 5 });
    expect(pos.get("b")).toEqual({ x: 50, y: 50 });
  });

  it("nudges heavily overlapping default notes apart while respecting pinned drags", () => {
    const notes = [
      { id: "a", x: 10, y: 10 },
      { id: "b", x: 12, y: 11 },
      { id: "c", x: 11, y: 12 },
    ];
    const auto = layoutBoardNotes(notes, { cols: 2, noteWidthPct: 46, noteHeightPct: 24, maxX: 52, maxY: 84 });
    expect(auto.get("a")).toEqual({ x: 10, y: 10 });
    expect(auto.get("b")).not.toEqual({ x: 12, y: 11 });
    expect(auto.get("c")).not.toEqual({ x: 11, y: 12 });

    const pinned = layoutBoardNotes(notes, {
      cols: 2,
      noteWidthPct: 46,
      noteHeightPct: 24,
      maxX: 52,
      maxY: 84,
      pinnedIds: new Set(["b"]),
    });
    expect(pinned.get("b")).toEqual({ x: 12, y: 11 });
  });

  it("places notes cleanly below very tall 500-char notes", () => {
    const longMsg = "a".repeat(500);
    const tallPx = estimateBoardNoteHeightPx(longMsg, false, 2);
    const shortPx = estimateBoardNoteHeightPx("HBD!", false, 2);
    expect(tallPx).toBeGreaterThan(shortPx * 2);

    const canvas = 1200;
    const tallH = (tallPx / canvas) * 100;
    const shortH = (shortPx / canvas) * 100;
    const pos = layoutBoardNotes(
      [
        { id: "tall", x: 0, y: 2, heightPct: tallH },
        { id: "side", x: 2, y: 4, heightPct: shortH },
        { id: "below", x: 2, y: 6, heightPct: shortH },
      ],
      { cols: 2, noteWidthPct: 46, maxX: 52, maxY: 94 },
    );
    const tall = pos.get("tall")!;
    const below = pos.get("below")!;
    // Either placed in another column or far enough below the tall note.
    const sameCol = Math.abs(tall.x - below.x) < 46 * 0.85;
    if (sameCol) {
      expect(below.y).toBeGreaterThanOrEqual(tall.y + tallH * 0.9);
    }
  });
});
