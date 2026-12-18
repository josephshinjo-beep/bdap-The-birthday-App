// Pure date/grid helpers for the past wishes calendar (unit-testable).
import { toISODate } from "@/lib/dates";
import type { PastWall } from "@/lib/types";

export const CALENDAR_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const CALENDAR_WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"] as const;

export interface MonthCell {
  /** ISO date YYYY-MM-DD, or null for leading/trailing blank padding cells. */
  date: string | null;
  day: number | null;
}

/** Shift a (year, month 1-12) pair by `delta` months. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12 + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

/** Build a Sunday-first calendar grid (multiples of 7) for a given month (1-12). */
export function buildMonthGrid(year: number, month: number): MonthCell[] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: MonthCell[] = [];
  for (let i = 0; i < firstDow; i++) cells.push({ date: null, day: null });
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: toISODate(year, month, d), day: d });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, day: null });
  return cells;
}

/** Group past birthday walls by ISO celebration date. */
export function groupWallsByDate(walls: PastWall[]): Map<string, PastWall[]> {
  const map = new Map<string, PastWall[]>();
  for (const w of walls) {
    const bucket = map.get(w.date);
    if (bucket) bucket.push(w);
    else map.set(w.date, [w]);
  }
  return map;
}

/** Format "2026-03-14" → "14 Mar 2026" (explicit year for historical memories). */
export function formatMemoryDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = CALENDAR_MONTHS[Number(m[2]) - 1]?.slice(0, 3) ?? m[2];
  return `${Number(m[3])} ${month} ${m[1]}`;
}

/** Years shown in the calendar year dropdown (newest first). */
export function calendarYearOptions(currentYear: number, earliestWallYear?: number): number[] {
  const minYear = Math.min(earliestWallYear ?? currentYear, currentYear);
  const years: number[] = [];
  for (let y = currentYear; y >= minYear; y--) years.push(y);
  return years;
}

/** Clamp a month (1-12) so selecting the current year never lands in a future month. */
export function clampMonthForYear(year: number, month: number, todayYear: number, todayMonth: number): number {
  if (year === todayYear && month > todayMonth) return todayMonth;
  return month;
}
