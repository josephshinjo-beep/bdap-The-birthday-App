"use client";
// The pink "next birthday" card: name, room and a live countdown; on the day it says
// "It's Riya's birthday!" with a button into the celebration. Callers only pass
// celebrations from upcomingCelebrations, which never includes the caller's own birthday,
// so the birthday person never sees this.
import Link from "next/link";
import { useId } from "react";
import { Countdown } from "./ui";
import { daysBetween, relativeDays, todayIST } from "@/lib/dates";
import type { Celebration } from "@/lib/types";

export function BirthdayCard({ celebration: c, roomName }: { celebration: Celebration; roomName?: string }) {
  const headingId = useId();
  const first = c.birthdayName.split(" ")[0];
  const days = daysBetween(todayIST(), c.date);
  const today = days === 0;
  const wishOnly = c.decision === "wish_only";
  return (
    <section aria-labelledby={headingId} className="tilt relative flex flex-col gap-2.5 overflow-hidden rounded-[20px] bg-accent p-4 text-white lg:gap-3.5 lg:p-6">
      <span className="pill pill-glass max-w-full truncate self-start">
        {roomName ? `${roomName} · ` : ""}
        {first} can&apos;t see this
      </span>
      <h2 id={headingId} className="font-display text-2xl font-extrabold leading-[1.05] text-white lg:text-[28px]">
        {today ? `It's ${first}'s birthday!` : `${first}'s birthday is ${relativeDays(days)}`}
      </h2>
      {!today && <Countdown date={c.date} tone="pink" />}
      <Link href={wishOnly ? `/rooms/${c.roomId}/wall/${c.id}` : `/rooms/${c.roomId}/surprise/${c.id}`} className="btn-on-pink">
        {wishOnly ? `Write on ${first}'s wall` : today ? "Go to the celebration" : "Open the surprise"}
      </Link>
    </section>
  );
}

/** Which celebrations to feature: everyone whose birthday is today, else the next one. */
export function featured(celebrations: Celebration[]): Celebration[] {
  const today = todayIST();
  const sorted = celebrations.filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const todays = sorted.filter((c) => c.date === today);
  return todays.length ? todays : sorted.slice(0, 1);
}
