"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronIcon } from "@/components/icons";
import { Avatar, EmptyState, Loading, OfflineDetails } from "@/components/ui";
import { data } from "@/lib/data";
import { parseISODate, todayIST } from "@/lib/dates";
import { useAsync } from "@/lib/use-async";
import {
  buildMonthGrid,
  CALENDAR_MONTHS,
  CALENDAR_WEEKDAYS,
  calendarYearOptions,
  clampMonthForYear,
  formatMemoryDate,
  groupWallsByDate,
  shiftMonth,
} from "@/lib/wishes-calendar";
import type { PastWall } from "@/lib/types";

/**
 * Month calendar of a room's past birthday walls (up to 1.5 years with photos;
 * written wishes kept). Tapping a marked day lists the walls on that date and
 * links directly to their Instant view.
 */
export function WishesCalendar({ roomId }: { roomId: string }) {
  const past = useAsync(() => data.roomPastWalls(roomId), [roomId]);

  if (past.loading && !past.data) {
    return (
      <div className="card p-4">
        <Loading label="Loading past wishes" />
      </div>
    );
  }
  if (past.error && !past.data) {
    return <OfflineDetails onRetry={past.reload} />;
  }
  return <CalendarBody roomId={roomId} walls={past.data ?? []} />;
}

function CalendarBody({ roomId, walls }: { roomId: string; walls: PastWall[] }) {
  const today = todayIST();
  const todayParts = parseISODate(today);
  const latestWall = walls[0];
  const initialDate = latestWall ? parseISODate(latestWall.date) : todayParts;

  const [view, setView] = useState({ year: initialDate.year, month: initialDate.month });
  const [selectedDate, setSelectedDate] = useState<string | null>(latestWall?.date ?? null);

  const byDate = useMemo(() => groupWallsByDate(walls), [walls]);
  const cells = useMemo(() => buildMonthGrid(view.year, view.month), [view.year, view.month]);

  const atCurrentMonth =
    view.year > todayParts.year || (view.year === todayParts.year && view.month >= todayParts.month);

  const earliestWallYear = useMemo(() => {
    let min = todayParts.year;
    for (const w of walls) {
      const y = Number(w.date.slice(0, 4));
      if (y < min) min = y;
    }
    return min;
  }, [walls, todayParts.year]);

  const yearOptions = useMemo(
    () => calendarYearOptions(todayParts.year, earliestWallYear),
    [todayParts.year, earliestWallYear],
  );

  const atEarliestMonth = view.year < earliestWallYear || (view.year === earliestWallYear && view.month <= 1);

  const monthWallCount = useMemo(() => {
    const prefix = `${view.year}-${String(view.month).padStart(2, "0")}-`;
    return walls.filter((w) => w.date.startsWith(prefix)).length;
  }, [walls, view.year, view.month]);

  const selectedWalls = selectedDate ? (byDate.get(selectedDate) ?? []) : [];

  function stepMonth(delta: number) {
    setView((prev) => shiftMonth(prev.year, prev.month, delta));
  }

  function handleMonthChange(nextMonth: number) {
    setView((prev) => ({
      year: prev.year,
      month: clampMonthForYear(prev.year, nextMonth, todayParts.year, todayParts.month),
    }));
  }

  function handleYearChange(nextYear: number) {
    setView((prev) => ({
      year: nextYear,
      month: clampMonthForYear(nextYear, prev.month, todayParts.year, todayParts.month),
    }));
  }

  if (walls.length === 0) {
    return (
      <EmptyState title="No past wishes yet">
        Once a birthday passes and has notes, it shows up on this calendar. Photos stay for 1.5 years after the birthday.
      </EmptyState>
    );
  }

  return (
    <section aria-label="Past wishes calendar" className="card flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => stepMonth(-1)}
            disabled={atEarliestMonth}
            aria-label="Previous month"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-lg font-bold text-plum transition-colors hover:bg-line disabled:opacity-35"
          >
            ‹
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            <select
              aria-label="Select month"
              value={view.month}
              onChange={(e) => handleMonthChange(Number(e.target.value))}
              className="min-h-9 min-w-0 cursor-pointer rounded-full border border-line bg-surface-2 px-2.5 text-center font-display text-sm font-extrabold text-plum transition-colors hover:bg-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky"
            >
              {CALENDAR_MONTHS.map((name, idx) => {
                const m = idx + 1;
                const disabled = view.year === todayParts.year && m > todayParts.month;
                return (
                  <option key={name} value={m} disabled={disabled}>
                    {name.slice(0, 3)}
                  </option>
                );
              })}
            </select>
            <select
              aria-label="Select year"
              value={view.year}
              onChange={(e) => handleYearChange(Number(e.target.value))}
              className="min-h-9 min-w-0 cursor-pointer rounded-full border border-line bg-surface-2 px-2.5 text-center font-display text-sm font-extrabold text-plum transition-colors hover:bg-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => stepMonth(1)}
            disabled={atCurrentMonth}
            aria-label="Next month"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-lg font-bold text-plum transition-colors hover:bg-line disabled:opacity-35"
          >
            ›
          </button>
        </div>
        <p className="text-center text-[11px] font-semibold text-muted">
          {CALENDAR_MONTHS[view.month - 1]} {view.year} ·{" "}
          {monthWallCount === 0
            ? "No walls this month"
            : `${monthWallCount} birthday ${monthWallCount === 1 ? "wall" : "walls"}`}
        </p>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center" role="row">
        {CALENDAR_WEEKDAYS.map((d, i) => (
          <span key={i} className="text-[11px] font-bold text-muted" aria-hidden="true">
            {d}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`${CALENDAR_MONTHS[view.month - 1]} ${view.year}`}>
        {cells.map((cell, i) => {
          if (!cell.date || cell.day === null) {
            return <div key={`blank-${i}`} className="aspect-square" aria-hidden="true" />;
          }
          const dayWalls = byDate.get(cell.date);
          const hasWalls = Boolean(dayWalls && dayWalls.length > 0);
          const hasMine = Boolean(dayWalls?.some((w) => w.isMe));
          const isSelected = selectedDate === cell.date;
          const isToday = cell.date === today;
          const isFuture = cell.date > today;

          const firstWall = dayWalls?.[0];
          const extraCount = dayWalls && dayWalls.length > 1 ? dayWalls.length - 1 : 0;
          const names = dayWalls?.map((w) => (w.isMe ? "Your birthday" : w.birthdayName)).join(", ");

          const label = hasWalls
            ? `${formatMemoryDate(cell.date)}: ${names}`
            : formatMemoryDate(cell.date);

          return (
            <button
              key={cell.date}
              type="button"
              disabled={!hasWalls}
              aria-label={label}
              aria-pressed={isSelected}
              title={hasWalls ? names : undefined}
              onClick={() => setSelectedDate(cell.date)}
              className={[
                "relative flex aspect-square min-h-10 items-center justify-center rounded-sm text-xs font-bold transition-transform active:scale-95",
                isSelected
                  ? "bg-plum text-on-plum shadow-sm"
                  : hasWalls
                    ? "bg-surface-2/60 text-ink hover:bg-surface-2"
                    : isFuture
                      ? "text-muted/40"
                      : "text-ink/70",
                isToday && !isSelected ? "ring-2 ring-plum/30" : "",
                hasWalls ? "cursor-pointer" : "cursor-default",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {hasWalls && firstWall ? (
                <>
                  <span
                    className={`inline-flex rounded-full ring-2 ${
                      isSelected
                        ? "ring-on-plum"
                        : hasMine
                          ? "ring-mint"
                          : "ring-accent"
                    }`}
                  >
                    <Avatar
                      name={firstWall.birthdayName}
                      url={firstWall.avatarUrl}
                      size={28}
                    />
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute top-0.5 left-0.5 rounded-full px-1 text-[9px] font-extrabold leading-[13px] shadow-sm ${
                      isSelected
                        ? "bg-on-plum text-plum"
                        : "bg-surface text-plum"
                    }`}
                  >
                    {cell.day}
                  </span>
                  {extraCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0.5 bottom-0.5 rounded-full bg-accent px-1 text-[9px] font-extrabold leading-[13px] text-white shadow-sm"
                    >
                      +{extraCount}
                    </span>
                  )}
                </>
              ) : (
                <span>{cell.day}</span>
              )}
            </button>
          );
        })}
      </div>

      {selectedWalls.length > 0 && (
        <ul className="dashed-list border-t border-line pt-1">
          {selectedWalls.map((w) => (
            <li key={w.celebrationId} className="py-2">
              <Link
                href={`/rooms/${roomId}/wall/${w.celebrationId}`}
                className="flex items-center justify-between gap-2.5 rounded-sm px-1 py-1 text-left transition-colors hover:bg-surface-2"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={w.birthdayName} url={w.avatarUrl} size={34} />
                  <span className="min-w-0">
                    <b className="flex items-center gap-1.5 truncate text-sm text-plum">
                      <span className="truncate">{w.isMe ? "Your birthday" : w.birthdayName}</span>
                      {w.isMe && <span className="pill pill-mint !px-1.5 !py-0 text-[10px]">You</span>}
                    </b>
                    <span className="text-xs text-muted">
                      {formatMemoryDate(w.date)} · {w.wishCount} {w.wishCount === 1 ? "wish" : "wishes"}
                    </span>
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-accent">
                  Open Instant <ChevronIcon className="text-base" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {latestWall && view.year !== parseISODate(latestWall.date).year && (
        <button
          type="button"
          onClick={() => {
            const p = parseISODate(latestWall.date);
            setView({ year: p.year, month: p.month });
            setSelectedDate(latestWall.date);
          }}
          className="self-start text-xs font-bold text-plum underline underline-offset-2"
        >
          Jump to latest ({formatMemoryDate(latestWall.date)})
        </button>
      )}

      <p className="hint text-[11px]">
        Tap a highlighted date to open its Instant. Photos stay for 1.5 years after each birthday; written wishes stay.
      </p>
    </section>
  );
}
