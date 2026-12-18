import { describe, expect, it } from "vitest";
import {
  buildMonthGrid,
  calendarYearOptions,
  clampMonthForYear,
  formatMemoryDate,
  groupWallsByDate,
  shiftMonth,
} from "./wishes-calendar";
import type { PastWall } from "./types";

const sampleWall = (id: string, date: string): PastWall => ({
  celebrationId: id,
  roomId: "r1",
  birthdayUserId: "u1",
  birthdayName: "Asha",
  avatarUrl: null,
  date,
  wishCount: 4,
  isMe: false,
});

describe("wishes calendar helpers", () => {
  it("shifts months across year boundaries cleanly", () => {
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 6, 3)).toEqual({ year: 2026, month: 9 });
  });

  it("builds a Sunday-first padded month grid", () => {
    const grid = buildMonthGrid(2026, 12); // Dec 1, 2026 is Tuesday (index 2)
    expect(grid.length % 7).toBe(0);
    expect(grid[0]).toEqual({ date: null, day: null });
    expect(grid[1]).toEqual({ date: null, day: null });
    expect(grid[2]).toEqual({ date: "2026-12-01", day: 1 });
    expect(grid.filter((c) => c.day !== null).length).toBe(31);
  });

  it("handles leap-year February correctly", () => {
    const leap = buildMonthGrid(2024, 2).filter((c) => c.day !== null);
    const nonLeap = buildMonthGrid(2026, 2).filter((c) => c.day !== null);
    expect(leap.length).toBe(29);
    expect(nonLeap.length).toBe(28);
  });

  it("groups multiple walls on the same date", () => {
    const grouped = groupWallsByDate([
      sampleWall("c1", "2026-03-14"),
      sampleWall("c2", "2026-03-14"),
      sampleWall("c3", "2026-02-01"),
    ]);
    expect(grouped.get("2026-03-14")?.map((w) => w.celebrationId)).toEqual(["c1", "c2"]);
    expect(grouped.get("2026-02-01")?.map((w) => w.celebrationId)).toEqual(["c3"]);
  });

  it("formats historical dates with the year", () => {
    expect(formatMemoryDate("2026-03-14")).toBe("14 Mar 2026");
  });

  it("builds year options newest first down to earliest wall year", () => {
    expect(calendarYearOptions(2026, 2024)).toEqual([2026, 2025, 2024]);
    expect(calendarYearOptions(2026)).toEqual([2026]);
  });

  it("clamps future months when switching back to the current year", () => {
    expect(clampMonthForYear(2026, 12, 2026, 5)).toBe(5);
    expect(clampMonthForYear(2025, 12, 2026, 5)).toBe(12);
    expect(clampMonthForYear(2026, 3, 2026, 5)).toBe(3);
  });
});
