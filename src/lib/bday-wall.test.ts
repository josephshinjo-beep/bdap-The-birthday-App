import { describe, expect, it } from "vitest";
import {
  aggregateWishReactions,
  clampStackIndex,
  formatWishRelativeTime,
  isEndCard,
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
