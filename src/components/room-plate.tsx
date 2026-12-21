"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { ChevronIcon } from "@/components/icons";
import { RoomBadge, roleLabel } from "@/components/ui";
import {
  ROOM_PLATE_TEMPLATES,
  getPlateTemplate,
  type RoomPlateThemeId,
} from "@/lib/room-plates";
import { isAdminRole, type Celebration, type RoomSummary } from "@/lib/types";

function UsersMiniIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 shrink-0 ${className}`} fill="currentColor" aria-hidden="true">
      <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
    </svg>
  );
}

export function RoomPlateCard({
  room: r,
  nextBirthday,
}: {
  room: RoomSummary;
  nextBirthday?: Celebration;
}) {
  const href = r.myStatus === "pending" ? `/rooms/${r.id}/waiting` : `/rooms/${r.id}`;
  const tpl = getPlateTemplate(r.plateTheme);

  if (!tpl) {
    return (
      <Link href={href} className="card flex h-full items-center gap-2.5 lg:p-5">
        <RoomBadge name={r.name} />
        <span className="min-w-0 flex-1">
          <b className="block truncate text-plum">{r.name}</b>
          <span className="hint">
            {r.myStatus === "pending"
              ? "Waiting for approval"
              : nextBirthday
                ? `Next: ${nextBirthday.birthdayName.split(" ")[0]} · ${nextBirthday.date.slice(8, 10)}/${nextBirthday.date.slice(5, 7)}`
                : isAdminRole(r.myRole)
                  ? "No birthdays this week"
                  : roleLabel(r.myRole)}
          </span>
        </span>
        {r.myStatus === "pending" ? (
          <span className="pill pill-sun">Pending</span>
        ) : (r.pendingCount ?? 0) > 0 ? (
          <>
            <span className="pill pill-pink">
              {r.pendingCount} join {r.pendingCount === 1 ? "request" : "requests"}
            </span>
            <ChevronIcon className="text-plum" />
          </>
        ) : isAdminRole(r.myRole) ? (
          <>
            <span className="pill pill-sun">{roleLabel(r.myRole)}</span>
            <ChevronIcon className="text-plum" />
          </>
        ) : (
          <ChevronIcon className="text-plum" />
        )}
      </Link>
    );
  }

  const memberCount = r.memberCount ?? 0;
  const hasRequests = (r.pendingCount ?? 0) > 0;
  const badgeText =
    r.myStatus === "pending"
      ? "Pending"
      : hasRequests
        ? `${r.pendingCount} req`
        : roleLabel(r.myRole);

  return (
    <Link
      href={href}
      aria-label={`${r.name}, ${badgeText}`}
      className="relative block w-full drop-shadow-sm transition-transform hover:-translate-y-0.5 active:scale-[0.99]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={tpl.image}
        alt=""
        className="pointer-events-none block h-auto w-full select-none"
        decoding="async"
      />
      <span className="absolute inset-0 flex min-w-0 flex-col justify-center gap-0.5 pl-[22%] pr-[38%]">
        <span className="flex min-w-0 items-center gap-1.5">
          <b
            className={`truncate font-display text-[15px] font-extrabold leading-tight sm:text-[17px] ${
              tpl.dark ? "text-white" : "text-[#2a1f4f]"
            }`}
          >
            {r.name}
          </b>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold leading-none ${
              hasRequests
                ? "bg-accent text-white"
                : tpl.dark
                  ? "bg-white/20 text-white"
                  : "bg-[#e9d5ff]/90 text-[#2a1f4f]"
            }`}
          >
            {badgeText}
          </span>
        </span>
        <span
          className={`flex items-center gap-1 text-[11px] font-semibold sm:text-xs ${
            tpl.dark ? "text-white/85" : "text-[#5a4b7c]"
          }`}
        >
          {r.myStatus === "pending" ? (
            <span>Waiting for approval</span>
          ) : (
            <>
              <UsersMiniIcon />
              <span>
                {memberCount} {memberCount === 1 ? "member" : "members"}
              </span>
            </>
          )}
        </span>
      </span>
    </Link>
  );
}

export function RoomPlatePicker({
  value,
  onChange,
  roomName,
  collapsible = false,
  disabled = false,
  busyValue = null,
}: {
  value: RoomPlateThemeId;
  onChange: (id: RoomPlateThemeId) => void;
  roomName: string;
  /** Hide all plates under a dropdown (create-room page); clicking it shows them. */
  collapsible?: boolean;
  /** Lock the picker while a tapped plate is saving. */
  disabled?: boolean;
  /** Plate currently saving, shown with a Saving overlay. */
  busyValue?: RoomPlateThemeId | null;
}) {
  const previewName = roomName.trim() || "CSE-B";
  const [open, setOpen] = useState(false);
  const listId = useId();
  const showList = !collapsible || open;
  const selectedTpl = getPlateTemplate(value);

  function pick(id: RoomPlateThemeId) {
    if (disabled) return;
    onChange(id);
    if (collapsible) setOpen(false);
  }

  return (
    <fieldset>
      <legend className="label mb-1.5">Room plate theme</legend>

      {collapsible && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-3 rounded-[18px] border border-line bg-surface-2/60 p-2.5 text-left transition-colors hover:bg-surface"
        >
          {selectedTpl ? (
            <span className="relative block w-28 shrink-0 overflow-hidden rounded-[10px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selectedTpl.image} alt="" decoding="async" className="pointer-events-none block h-auto w-full select-none" />
              <span
                className={`absolute inset-0 flex min-w-0 flex-col justify-center truncate pl-[22%] pr-[38%] font-display text-[8px] font-extrabold leading-tight ${
                  selectedTpl.dark ? "text-white" : "text-[#2a1f4f]"
                }`}
              >
                {previewName}
              </span>
            </span>
          ) : (
            <RoomBadge name={previewName} />
          )}
          <span className="min-w-0 flex-1">
            <b className="block truncate text-sm text-plum">{selectedTpl ? selectedTpl.label : "Default"}</b>
            <span className="hint block text-[11px]">{open ? "Tap a plate to choose it" : "Tap to see all plates"}</span>
          </span>
          <ChevronIcon className={`shrink-0 text-xl text-muted transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
      )}

      {showList && (
        <div id={collapsible ? listId : undefined} className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${collapsible ? "mt-2" : ""}`}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => pick("default")}
            aria-pressed={value === "default"}
            className={`flex items-center gap-2.5 rounded-[18px] border p-2.5 text-left transition-colors ${
              value === "default" ? "border-2 border-accent bg-surface" : "border-line bg-surface-2/60 hover:bg-surface"
            }`}
          >
            <RoomBadge name={previewName} />
            <span className="min-w-0 flex-1">
              <b className="block truncate text-sm text-plum">Default</b>
              <span className="hint block text-[11px]">{busyValue === "default" ? "Saving…" : "Classic card"}</span>
            </span>
          </button>

          {ROOM_PLATE_TEMPLATES.map((tpl) => {
            const selected = value === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                disabled={disabled}
                onClick={() => pick(tpl.id)}
                aria-pressed={selected}
                className={`relative block w-full rounded-[18px] text-left transition-all ${
                  selected ? "ring-3 ring-accent ring-offset-1" : "opacity-90 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={tpl.image}
                  alt=""
                  decoding="async"
                  className="pointer-events-none block h-auto w-full select-none"
                />
                <span className="absolute inset-0 flex min-w-0 flex-col justify-center gap-0.5 pl-[22%] pr-[38%]">
                  <b
                    className={`truncate font-display text-[13px] font-extrabold leading-tight sm:text-sm ${
                      tpl.dark ? "text-white" : "text-[#2a1f4f]"
                    }`}
                  >
                    {previewName}
                  </b>
                  <span
                    className={`truncate text-[9px] font-semibold ${tpl.dark ? "text-white/80" : "text-[#5a4b7c]"}`}
                  >
                    {busyValue === tpl.id ? "Saving…" : tpl.label}
                  </span>
                </span>
                {busyValue === tpl.id && (
                  <span className="absolute inset-0 grid place-items-center rounded-[18px] bg-black/25 text-sm font-extrabold text-white">
                    Saving…
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
