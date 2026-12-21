"use client";
import { useId, useRef, useState } from "react";
import { data } from "@/lib/data";
import { isOfflineLikeError } from "@/lib/offline-outbox";
import { processQrImage } from "@/lib/qr-detect";
import { isValidUpiId } from "@/lib/upi";
import type { AmountMode, Member, RoomSettingsInput } from "@/lib/types";
import { formatTime } from "@/lib/dates";
import { RoomPlatePicker } from "./room-plate";
import { ROOM_NAME_MAX, isValidRoomName, roomNameError } from "@/lib/room-name";
import { ErrorNote, Toggle } from "./ui";

export const DEFAULT_SETTINGS: RoomSettingsInput = {
  name: "",
  college: "",
  amountMode: "any",
  amount: null,
  payersPerUpi: 20,
  remindWeekBefore: false,
  remindDayBefore: true,
  remindOnDay: true,
  remindWeekBeforeAt: "18:00",
  remindDayBeforeAt: "18:00",
  remindOnDayAt: "07:30",
  sendBirthdayWish: true,
  autoCelebrate: false,
  allowLinkJoinRequests: true,
  plateTheme: "default",
};

const MODES: { id: AmountMode; label: string; hint: string }[] = [
  { id: "fixed", label: "Fixed", hint: "Everyone pays the same amount." },
  { id: "suggested", label: "Suggested", hint: "A nudge. People can pay what they like." },
  { id: "any", label: "Any", hint: "No amount shown. People pay what they like." },
];

const AMOUNTS = [20, 50, 100];

export function settingsValid(s: RoomSettingsInput) {
  return isValidRoomName(s.name) && (s.amountMode === "any" || (s.amount != null && s.amount >= 1 && s.amount <= 100000));
}

/** Room name, college, optional amount mode, and reminder switches. */
export function RoomSettingsFields({
  value,
  onChange,
  showAmount = false,
  showPlatePicker = true,
  plateCollapsible = false,
}: {
  value: RoomSettingsInput;
  onChange: (v: RoomSettingsInput) => void;
  showAmount?: boolean;
  /** Edit-room page hides the picker; it lives on the extras page instead. */
  showPlatePicker?: boolean;
  /** Create-room page: hide the plates under a dropdown until tapped. */
  plateCollapsible?: boolean;
}) {
  const ids = { name: useId(), college: useId(), amount: useId() };
  const set = <K extends keyof RoomSettingsInput>(k: K, v: RoomSettingsInput[K]) => onChange({ ...value, [k]: v });
  // What's typed in "Other amount". Kept separately so typing 200 isn't wiped when it
  // passes through 20 (a chip value) on the way.
  const [custom, setCustom] = useState("");
  const customShown =
    custom !== "" && Number(custom) === value.amount ? custom : value.amount != null && !AMOUNTS.includes(value.amount) ? String(value.amount) : "";

  return (
    <div className="flex flex-col gap-3.5">
      <div>
        <label htmlFor={ids.name} className="label">Room name</label>
        <input id={ids.name} className="field" placeholder="CSE-B · 2nd Year" maxLength={ROOM_NAME_MAX} value={value.name} onChange={(e) => set("name", e.target.value)} aria-describedby={`${ids.name}-hint`} />
        <p id={`${ids.name}-hint`} className="hint mt-1">
          {value.name.trim().length > ROOM_NAME_MAX
            ? roomNameError(value.name)
            : `${value.name.trim().length}/${ROOM_NAME_MAX} characters`}
        </p>
      </div>

      <div>
        <label htmlFor={ids.college} className="label">Which college?</label>
        <input id={ids.college} className="field" placeholder="Your college name" maxLength={120} value={value.college} onChange={(e) => set("college", e.target.value)} />
      </div>

      {showAmount && (
        <>
          <fieldset>
            <legend className="label mb-[5px]">How people chip in</legend>
            <div className="seg">
              {MODES.map((m) => (
                <label key={m.id}>
                  <input type="radio" name="amount-mode" className="sr-only" checked={value.amountMode === m.id} onChange={() => set("amountMode", m.id)} />
                  {m.label}
                </label>
              ))}
            </div>
            <p className="hint mt-1">{MODES.find((m) => m.id === value.amountMode)?.hint}</p>
          </fieldset>

          {value.amountMode !== "any" && (
            <fieldset>
              <legend className="label mb-[5px]">{value.amountMode === "fixed" ? "Amount per person" : "Suggested amount"}</legend>
              <div className="seg">
                {AMOUNTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={value.amount === a && customShown === ""}
                    onClick={() => {
                      setCustom("");
                      set("amount", a);
                    }}
                  >
                    ₹{a}
                  </button>
                ))}
              </div>
              <label htmlFor={ids.amount} className="sr-only">Other amount in rupees</label>
              <input
                id={ids.amount}
                className="field mt-1.5"
                type="number"
                inputMode="numeric"
                placeholder="Other amount (₹)"
                min={1}
                max={100000}
                value={customShown}
                onChange={(e) => {
                  setCustom(e.target.value);
                  set("amount", e.target.value === "" ? null : Math.round(Number(e.target.value)));
                }}
              />
            </fieldset>
          )}
        </>
      )}

      <fieldset className="card">
        <legend className="sr-only">Reminders and their times</legend>
        <span className="label" aria-hidden="true">Reminders · India time</span>
        <p className="hint">Only sent for birthdays an admin approves. Times are when they go out (within 15 minutes).</p>
        <ReminderRow
          label="A week before (to plan)"
          on={value.remindWeekBefore}
          time={value.remindWeekBeforeAt}
          onToggle={(v) => set("remindWeekBefore", v)}
          onTime={(v) => set("remindWeekBeforeAt", v)}
        />
        <ReminderRow
          label="The day before"
          on={value.remindDayBefore}
          time={value.remindDayBeforeAt}
          onToggle={(v) => set("remindDayBefore", v)}
          onTime={(v) => set("remindDayBeforeAt", v)}
        />
        <ReminderRow
          label="On the day"
          hint="Also when the birthday wish goes out."
          on={value.remindOnDay}
          time={value.remindOnDayAt}
          onToggle={(v) => set("remindOnDay", v)}
          onTime={(v) => set("remindOnDayAt", v)}
        />
      </fieldset>

      <fieldset className="card">
        <legend className="sr-only">Celebration approval</legend>
        <span className="label" aria-hidden="true">Celebration approval</span>
        <Toggle
          label="Celebrate every birthday automatically"
          hint={value.autoCelebrate ? "Every birthday gets reminders and a UPI collection." : "An admin approves each birthday. Until then, nothing goes out except a birthday wish."}
          checked={value.autoCelebrate}
          onChange={(v) => set("autoCelebrate", v)}
        />
        <Toggle
          label="Send a birthday wish"
          hint="On the day, the birthday person gets a “Happy birthday” from the room."
          checked={value.sendBirthdayWish}
          onChange={(v) => set("sendBirthdayWish", v)}
        />
        <Toggle
          label="Allow join requests from links"
          hint={value.allowLinkJoinRequests ? "Anyone with the room link can ask to join." : "Only a room code lets someone ask to join."}
          checked={value.allowLinkJoinRequests}
          onChange={(v) => set("allowLinkJoinRequests", v)}
        />
      </fieldset>

      {showPlatePicker && (
        <RoomPlatePicker
          value={value.plateTheme ?? "default"}
          onChange={(id) => set("plateTheme", id)}
          roomName={value.name}
          collapsible={plateCollapsible}
        />
      )}
    </div>
  );
}

export interface UpiDraft {
  key: string;
  upiId: string;
  payeeName: string;
  ownerUserId: string | null;
  qrImageUrl: string | null;
}

export function upiDraftValid(d: UpiDraft) {
  return isValidUpiId(d.upiId) && d.payeeName.trim().length > 0;
}

function matchOwnerByName(
  payeeName: string | null,
  owners: { id: string | null; label: string }[],
): string | null | undefined {
  if (!payeeName) return undefined;
  const target = payeeName.toLowerCase().replace(/\s+/g, " ").trim();
  if (!target) return undefined;
  const matches = owners.filter((o) => {
    if (!o.id) return false;
    const raw = o.label.startsWith("Me (") && o.label.endsWith(")") ? o.label.slice(4, -1) : o.label;
    return raw.toLowerCase().replace(/\s+/g, " ").trim() === target;
  });
  return matches.length === 1 ? matches[0]!.id : undefined;
}

/** One UPI ID row: QR upload (auto-fills details), handle, payee and owner. */
export function UpiFields({
  draft,
  onChange,
  onRemove,
  owners,
  roomId,
  index,
  savedQrUrl = null,
}: {
  draft: UpiDraft;
  onChange: (d: UpiDraft) => void;
  onRemove?: () => void;
  owners: { id: string | null; label: string }[];
  roomId: string;
  index: number;
  /** Currently saved URL on the server so we don't delete it until changes are saved. */
  savedQrUrl?: string | null;
}) {
  const ids = { upi: useId(), payee: useId(), owner: useId(), qr: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrNote, setQrNote] = useState<string | null>(null);
  const badUpi = draft.upiId.length > 3 && !isValidUpiId(draft.upiId);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    setQrNote(null);
    try {
      const processed = await processQrImage(file);
      if (processed.file.size > 2 * 1024 * 1024) {
        setError("Keep the image under 2 MB.");
        return;
      }
      const replaceUrl = draft.qrImageUrl && draft.qrImageUrl !== savedQrUrl ? draft.qrImageUrl : null;
      const matchedOwner = matchOwnerByName(processed.payeeName, owners);
      let qrImageUrl: string;
      try {
        qrImageUrl = await data.uploadQrImage(roomId, processed.file, replaceUrl);
      } catch (uploadErr) {
        if (isOfflineLikeError(uploadErr)) {
          if (processed.upiId || processed.payeeName) {
            onChange({
              ...draft,
              upiId: processed.upiId ?? draft.upiId,
              payeeName: processed.payeeName ?? draft.payeeName,
              ownerUserId: matchedOwner !== undefined ? matchedOwner : draft.ownerUserId,
            });
            setError("You're offline — filled UPI details from the QR, but uploading the QR image needs internet. You can save the UPI ID offline.");
          } else {
            setError("You're offline — uploading the QR image needs internet. You can still type the UPI ID and save offline.");
          }
          return;
        }
        throw uploadErr;
      }
      onChange({
        ...draft,
        qrImageUrl,
        upiId: processed.upiId ?? draft.upiId,
        payeeName: processed.payeeName ?? draft.payeeName,
        ownerUserId: matchedOwner !== undefined ? matchedOwner : draft.ownerUserId,
      });
      if (processed.upiId && processed.payeeName) {
        setQrNote("QR cropped · filled UPI ID and payee name.");
      } else if (processed.upiId) {
        setQrNote("QR cropped · filled UPI ID.");
      } else if (processed.payeeName) {
        setQrNote("QR cropped · filled payee name.");
      } else {
        setQrNote("QR cropped · enter or check the UPI ID and payee name below.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
      setUploading(false);
    }
  }

  return (
    <fieldset className="card">
      <legend className="sr-only">UPI ID {index + 1}</legend>
      <div className="mb-2 flex items-center justify-between">
        <span className="pill" aria-hidden="true">UPI ID {index + 1}</span>
        {onRemove && (
          <button type="button" onClick={onRemove} className="min-h-10 px-1 text-[13px] font-bold text-danger">Remove</button>
        )}
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <span className="label" id={ids.qr}>Optional: upload UPI QR (auto-fills details)</span>
          <div className="flex items-center gap-2">
            {draft.qrImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={draft.qrImageUrl} alt={`Uploaded QR for ${draft.upiId || "this UPI ID"}`} className="h-12 w-12 rounded-sm border border-line object-cover" />
            )}
            <button type="button" className="btn-secondary btn-sm" aria-describedby={ids.qr} onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? "Scanning QR…" : draft.qrImageUrl ? "Replace QR" : "Upload QR"}
            </button>
            {draft.qrImageUrl && (
              <button
                type="button"
                className="min-h-11 px-2 text-sm font-bold text-muted"
                onClick={() => {
                  setQrNote(null);
                  onChange({ ...draft, qrImageUrl: null });
                }}
              >
                Remove
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </div>
          <p className="hint mt-1">Dynamic QRs with the bdap logo are generated automatically from your UPI ID — nothing is saved unless you upload a QR image.</p>
          {qrNote && <p className="mt-1 text-xs font-bold text-ok" role="status">{qrNote}</p>}
          <ErrorNote>{error}</ErrorNote>
        </div>
        <div>
          <label htmlFor={ids.upi} className="label">UPI ID that collects money</label>
          <input id={ids.upi} className="field" placeholder="name@okaxis" autoCapitalize="none" spellCheck={false} value={draft.upiId} aria-invalid={badUpi || undefined} onChange={(e) => onChange({ ...draft, upiId: e.target.value.trim() })} />
          {badUpi ? (
            <ErrorNote>That doesn&apos;t look like a UPI ID (name@bank).</ErrorNote>
          ) : (
            <p className="hint mt-1">Format: name@bank, e.g. abhinav@okaxis. Room members see this ID when they pay; only moderators see who has paid.</p>
          )}
        </div>
        <div>
          <label htmlFor={ids.payee} className="label">Payee name</label>
          <input id={ids.payee} className="field" placeholder="As shown in UPI apps" maxLength={80} value={draft.payeeName} onChange={(e) => onChange({ ...draft, payeeName: e.target.value })} />
        </div>
        <div>
          <label htmlFor={ids.owner} className="label">Whose account is this?</label>
          <select id={ids.owner} className="field" value={draft.ownerUserId ?? ""} onChange={(e) => onChange({ ...draft, ownerUserId: e.target.value || null })}>
            {owners.map((o) => (
              <option key={o.id ?? "none"} value={o.id ?? ""}>{o.label}</option>
            ))}
          </select>
          <p className="hint mt-1">On the owner&apos;s own birthday, payers get a different UPI ID.</p>
        </div>
      </div>
    </fieldset>
  );
}

export function ownerOptions(members: Member[], meId: string) {
  return [
    ...members.filter((m) => m.status === "approved").map((m) => ({ id: m.userId as string | null, label: m.userId === meId ? `Me (${m.fullName})` : m.fullName })),
    { id: null, label: "Someone else (link them later)" },
  ];
}

/** One reminder: on/off switch plus the time it goes out. */
function ReminderRow({ label, hint, on, time, onToggle, onTime }: { label: string; hint?: string; on: boolean; time: string; onToggle: (v: boolean) => void; onTime: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 border-t border-dashed border-line pt-1 first-of-type:border-0">
      <div className="min-w-0 flex-1">
        <Toggle label={label} hint={on ? `${hint ? hint + " " : ""}Sends at ${formatTime(time)}.` : hint ?? "Off"} checked={on} onChange={onToggle} />
      </div>
      <label htmlFor={id} className="sr-only">{label} time</label>
      <input
        id={id}
        type="time"
        step={900}
        className="field !min-h-10 w-[118px] shrink-0 !px-2 !py-1.5 text-sm disabled:opacity-40"
        value={time}
        disabled={!on}
        onChange={(e) => e.target.value && onTime(e.target.value.slice(0, 5))}
      />
    </div>
  );
}
