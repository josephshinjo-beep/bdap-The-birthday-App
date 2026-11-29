"use client";
// The home page's lock-screen clock, showing the visitor's own time (24-hour, like a
// phone lock screen). Before the page runs in the browser it reads 18:00, the moment
// the reminder goes out.
import { useSyncExternalStore } from "react";

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 1000);
  return () => clearInterval(id);
}

function now(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function LiveClock({ className = "" }: { className?: string }) {
  const time = useSyncExternalStore(subscribe, now, () => "18:00");
  const [h, m] = time.split(":");
  return (
    <time className={className} dateTime={time} aria-label={`The time is ${time}`}>
      {h}
      <span className="clock-colon" aria-hidden="true">
        :
      </span>
      {m}
    </time>
  );
}
