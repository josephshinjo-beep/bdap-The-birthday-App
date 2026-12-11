"use client";
import { useEffect, useId, useState } from "react";
import { data } from "@/lib/data";
import { dobAllowed, maxDob, todayIST } from "@/lib/dates";
import { DataError, type ProfileInput, type ProfileUpdateStatus } from "@/lib/types";
import { ErrorNote } from "./ui";
import { LockIcon } from "@/components/icons";

const USERNAME = /^[a-z0-9._]{3,24}$/;

function suggestUsername(name: string) {
  return name.toLowerCase().trim().replace(/\s+/g, ".").replace(/[^a-z0-9._]/g, "").slice(0, 24);
}

type Availability = "idle" | "checking" | "free" | "taken" | "invalid";

function formatResetDate(iso: string | null): string {
  if (!iso) return "next month";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "next month";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** Full name, username (live availability) and date of birth. */
export function ProfileForm({
  initial,
  submitLabel,
  lockDob = false,
  updateStatus = null,
  onSaved,
}: {
  initial?: Partial<ProfileInput>;
  submitLabel: string;
  /** Show the date of birth read-only (it can't change once saved). */
  lockDob?: boolean;
  /** Monthly edit allowance when editing an existing profile. */
  updateStatus?: ProfileUpdateStatus | null;
  onSaved: (input: ProfileInput) => void | Promise<void>;
}) {
  const ids = { name: useId(), user: useId(), userHint: useId(), dob: useId(), dobHint: useId() };
  const [fullName, setFullName] = useState(initial?.fullName ?? "");
  const [username, setUsername] = useState(initial?.username ?? (initial?.fullName ? suggestUsername(initial.fullName) : ""));
  const [dob, setDob] = useState(initial?.dob ?? "");
  const [checked, setChecked] = useState<{ name: string; ok: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const original = initial?.username;

  const name = username.trim().toLowerCase();
  const needsCheck = Boolean(name) && USERNAME.test(name) && name !== original;
  const availability: Availability = !name
    ? "idle"
    : !USERNAME.test(name)
      ? "invalid"
      : name === original
        ? "free"
        : checked?.name === name
          ? checked.ok
            ? "free"
            : "taken"
          : "checking";

  useEffect(() => {
    if (!needsCheck) return;
    let live = true;
    const t = setTimeout(() => {
      data.usernameAvailable(name).then((ok) => live && setChecked({ name, ok })).catch(() => {});
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [name, needsCheck]);

  const today = todayIST();
  // Birth year has to be before the current year (and locked once saved).
  const dobValid = lockDob ? Boolean(dob) : dobAllowed(dob, today);
  const dobError = !lockDob && dob && !dobAllowed(dob, today) ? `Pick a date in ${Number(today.slice(0, 4)) - 1} or earlier.` : null;
  const limitReached = Boolean(lockDob && updateStatus && updateStatus.remaining <= 0);
  const changed = !lockDob || fullName.trim() !== (initial?.fullName ?? "").trim() || name !== (initial?.username ?? "").trim().toLowerCase();
  const canSubmit = !limitReached && changed && fullName.trim().length > 0 && availability === "free" && dobValid && !saving;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    const input = { fullName: fullName.trim(), username: username.trim().toLowerCase(), dob };
    try {
      await data.saveProfile(input);
      await onSaved(input);
    } catch (err) {
      if (err instanceof DataError && err.code === "username_taken") {
        setChecked({ name: input.username, ok: false });
        setError("That username was just taken. Try another.");
      } else if (err instanceof DataError && err.code === "profile_update_limit") {
        setError("You've already updated your profile twice this month. Try again next month.");
      } else setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setSaving(false);
    }
  }

  const userMsg: Record<Availability, string> = {
    idle: "3–24 characters: a–z, 0–9, dot or underscore.",
    checking: "Checking…",
    free: "✓ Available",
    taken: "✗ Already taken",
    invalid: "Use 3–24 characters: a–z, 0–9, dot or underscore.",
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
      {lockDob && updateStatus && (
        <div
          role={limitReached ? "alert" : "status"}
          className={`rounded-md border px-3.5 py-2.5 text-xs leading-relaxed ${
            limitReached
              ? "border-danger bg-surface text-danger font-bold"
              : updateStatus.remaining === 1
                ? "border-accent bg-[var(--pill-pink-bg)] text-plum font-bold"
                : "border-line bg-surface-2 text-muted"
          }`}
        >
          {limitReached
            ? `You have used both profile updates for this month (${updateStatus.usedCount}/${updateStatus.maxUpdates}). You can edit your name or username again on ${formatResetDate(updateStatus.nextAvailableAt)}.`
            : updateStatus.remaining === 1
              ? `Warning: You can only update your profile twice a month (1 update left). Check your name and username carefully before saving.`
              : `Note: You can update your name or username up to ${updateStatus.maxUpdates} times a month (${updateStatus.remaining} left).`}
        </div>
      )}
      <div>
        <label htmlFor={ids.name} className="label">Full name</label>
        <input
          id={ids.name}
          className="field"
          autoComplete="name"
          value={fullName}
          maxLength={80}
          disabled={limitReached}
          required
          onChange={(e) => {
            setFullName(e.target.value);
            if (!username || username === suggestUsername(fullName)) setUsername(suggestUsername(e.target.value));
          }}
        />
      </div>
      <div>
        <label htmlFor={ids.user} className="label">Username</label>
        <div className="relative">
          <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">@</span>
          <input
            id={ids.user}
            className="field pl-8"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            maxLength={24}
            disabled={limitReached}
            aria-describedby={ids.userHint}
            aria-invalid={availability === "taken" || availability === "invalid" || undefined}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ""))}
          />
        </div>
        <p
          id={ids.userHint}
          aria-live="polite"
          className={`mt-1 text-xs ${availability === "free" ? "font-bold text-ok" : availability === "taken" || availability === "invalid" ? "font-bold text-danger" : "text-muted"}`}
        >
          {userMsg[availability]}
        </p>
      </div>
      <div>
        <label htmlFor={ids.dob} className="label">Date of birth</label>
        {lockDob ? (
          <>
            <input id={ids.dob} type="date" className="field cursor-not-allowed bg-surface-2 text-muted" value={dob} readOnly aria-readonly="true" aria-describedby={ids.dobHint} />
            <p id={ids.dobHint} className="hint mt-1"><LockIcon /> Your birthday is locked once saved, so it can&apos;t be changed here. Classmates only see the day and month.</p>
          </>
        ) : (
          <>
            <input id={ids.dob} type="date" className="field" value={dob} max={maxDob(today)} min="1900-01-01" aria-describedby={ids.dobHint} aria-invalid={dobError ? true : undefined} onChange={(e) => setDob(e.target.value)} />
            <ErrorNote>{dobError}</ErrorNote>
            <p id={ids.dobHint} className="hint mt-1">Classmates only see the day and month, never the year. <b className="text-plum">Check it carefully: you can&apos;t change it later.</b></p>
          </>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <button type="submit" className="btn w-full" disabled={!canSubmit}>
        {saving ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
