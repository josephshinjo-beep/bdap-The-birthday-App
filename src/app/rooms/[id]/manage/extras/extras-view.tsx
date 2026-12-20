"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { CodeTicket } from "@/components/code-ticket";
import { RoomPlatePicker } from "@/components/room-plate";
import { UpiFields, ownerOptions, upiDraftValid, type UpiDraft } from "@/components/room-settings";
import { ChevronIcon } from "@/components/icons";
import { BackLink, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge, roleLabel } from "@/components/ui";
import { data } from "@/lib/data";
import { useSyncScope } from "@/lib/offline-outbox";
import type { RoomPlateThemeId } from "@/lib/room-plates";
import { autoPayersPerUpi } from "@/lib/upi";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import { isAdminRole, type Member, type Room, type Session, type UpiAccount } from "@/lib/types";

/**
 * Payments, code & plate hub. Each option is its own box; tapping one opens
 * a popup with ONLY that option (no long page with everything). Links like
 * /manage/extras#plate (from the dashboard / Edit-room box) open the matching
 * popup straight away.
 */
export function ExtrasView() {
  return <AuthGate>{(s) => <ExtrasLoader session={s} />}</AuthGate>;
}

function ExtrasLoader({ session }: { session: Session }) {
  const { id } = useRoomRouteParams();
  const room = useAsync(() => data.getRoom(id), [id, session.userId]);
  const members = useAsync(() => data.listMembers(id), [id]);
  const upis = useAsync(() => data.listUpiAccounts(id).catch(() => [] as UpiAccount[]), [id]);

  if (room.loading || members.loading || upis.loading)
    return (
      <Page>
        <Loading />
      </Page>
    );
  if ((room.error && !room.data) || (members.error && !members.data)) {
    return (
      <Page>
        <BackLink href={`/rooms/${id}/manage`}>Dashboard</BackLink>
        <OfflineDetails
          onRetry={() => {
            room.reload();
            members.reload();
            upis.reload();
          }}
        />
      </Page>
    );
  }
  if (!room.data || !isAdminRole(room.data.myRole) || room.data.myStatus !== "approved") {
    return (
      <Page>
        <EmptyState
          title="Moderators only"
          action={
            <Link href={`/rooms/${id}`} className="btn">
              Back to the room
            </Link>
          }
        />
      </Page>
    );
  }
  return <Extras room={room.data} members={members.data ?? []} upis={upis.data ?? []} session={session} reloadUpis={upis.reload} reloadMembers={members.reload} />;
}

type ExtraTab = "upis" | "code" | "plate" | "comods" | "danger";

const EXTRA_TABS: Record<ExtraTab, { title: string; body: string; danger?: boolean }> = {
  upis: { title: "UPI IDs", body: "Add, edit, pause or delete the UPI IDs that collect money." },
  code: { title: "Room code", body: "Copy, share or make a new code if it leaked." },
  plate: { title: "Room plate", body: "Pick how this room looks on everyone's home screen." },
  comods: { title: "Co-moderators", body: "Choose who helps run the room, and who decides on your birthday." },
  danger: { title: "Delete room", body: "Remove the room and everything in it for good.", danger: true },
};

function isExtraTab(v: string): v is ExtraTab {
  return v in EXTRA_TABS;
}

function Extras({
  room,
  members,
  upis,
  session,
  reloadUpis,
  reloadMembers,
}: {
  room: Room;
  members: Member[];
  upis: UpiAccount[];
  session: Session;
  reloadUpis: () => void;
  reloadMembers: () => void;
}) {
  const [code, setCode] = useState(room.code ?? "");
  const [confirmCode, setConfirmCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<ExtraTab | null>(null);
  const router = useRouter();
  const owners = ownerOptions(members, session.userId);
  const isModerator = room.myRole === "moderator";
  const approvedCount = members.filter((m) => m.status === "approved").length;
  const activeUpiCount = upis.filter((u) => u.active).length;
  const perUpi = autoPayersPerUpi(Math.max(1, approvedCount - 1), activeUpiCount);
  const coMods = members.filter((m) => m.status === "approved" && m.role !== "moderator");
  const upisSyncing = useSyncScope(`upis:${room.id}`);

  // Deep links (#upis, #plate, ...) open just that option's popup.
  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.slice(1);
      if (isExtraTab(h)) setOpenTab(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  // Closing a popup returns to the dashboard Settings page it was opened
  // from (the Settings tab), not to this hub page.
  const closeTab = useCallback(() => {
    setOpenTab(null);
    router.push(`/rooms/${room.id}/manage?tab=settings`);
  }, [router, room.id]);

  // Popup behaviour: Escape closes (back to Settings), page behind doesn't scroll.
  useEffect(() => {
    if (!openTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTab();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = prevOverflow;
    };
  }, [openTab, closeTab]);

  function open(id: ExtraTab) {
    setOpenTab(id);
    window.history.replaceState(null, "", `#${id}`);
  }

  async function newCode() {
    try {
      setCode(await data.regenerateCode(room.id));
      setConfirmCode(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make a new code.");
    }
  }

  const options = (Object.keys(EXTRA_TABS) as ExtraTab[]).filter(
    (id) => (id !== "comods" && id !== "danger") || isModerator,
  );

  return (
    <Page size="wide">
      <BackLink href={`/rooms/${room.id}/manage`}>Dashboard</BackLink>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="a-h text-[24px] md:text-[34px]">Payments, code &amp; plate</h1>
        <Link href={`/rooms/${room.id}/manage/edit`} className="btn-secondary btn-sm">
          Room details &amp; reminders
        </Link>
      </div>
      <p className="hint -mt-1">
        Pick an option — it opens on its own, nothing else mixed in. Room name, college and reminders are on the{" "}
        <Link href={`/rooms/${room.id}/manage/edit`} className="font-bold text-plum underline underline-offset-2">
          Edit room
        </Link>{" "}
        page.
      </p>
      <ErrorNote>{error}</ErrorNote>

      <div className="grid gap-3.5 sm:grid-cols-2 lg:max-w-3xl">
        {options.map((id) => {
          const o = EXTRA_TABS[id];
          return (
            <button
              key={id}
              type="button"
              onClick={() => open(id)}
              className="card pop-in flex items-center justify-between gap-3 text-left transition-colors hover:border-accent"
            >
              <span className="min-w-0">
                <b className={`block font-display text-lg ${o.danger ? "text-danger" : "text-plum"}`}>{o.title}</b>
                <span className="hint block">{o.body}</span>
              </span>
              <ChevronIcon className={`shrink-0 text-2xl ${o.danger ? "text-danger" : "text-muted"}`} />
            </button>
          );
        })}
      </div>

      {openTab && (
        <div className="pay-scrim" onClick={closeTab}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={EXTRA_TABS[openTab].title}
            className="pay-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-3 p-5">
              <div className="flex items-start justify-end">
                <button
                  type="button"
                  aria-label="Close"
                  className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 text-base font-bold text-plum transition-colors hover:bg-surface"
                  onClick={closeTab}
                >
                  ✕
                </button>
              </div>

              {openTab === "upis" && (
                <section aria-labelledby="upis" className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 id="upis" className="label">
                      UPI IDs
                    </h2>
                    <SyncBadge active={upisSyncing} label="Syncing UPIs when online" />
                  </div>
                  <p className="hint -mt-1.5">
                    {activeUpiCount > 0
                      ? `Payers are divided automatically across active UPI IDs (${perUpi} per UPI ID right now for ${approvedCount} members). Paused IDs get no new payers.`
                      : "Add 2–3 UPI IDs so no single account hits its limit, and so there's a backup on the owner's own birthday."}
                  </p>
                  {upis.map((u, i) => (
                    <ExistingUpi key={u.id} roomId={room.id} account={u} index={i} owners={owners} onChanged={reloadUpis} />
                  ))}
                  <NewUpi roomId={room.id} owners={owners} index={upis.length} onAdded={reloadUpis} />
                </section>
              )}

              {openTab === "plate" && <PlateBox room={room} />}

              {openTab === "code" && (
                <section aria-labelledby="code" className="card card-danger flex flex-col gap-2">
                  <h2 id="code" className="label !text-danger">
                    Room code
                  </h2>
                  <p className="text-[13px]">Make a new code if the old one leaked. Members already in stay in.</p>
                  {code && <CodeTicket code={code} roomName={room.name} />}
                  {confirmCode ? (
                    <div className="flex flex-col gap-2">
                      <p className="text-[13px] font-bold">The old code stops working right away. Make a new one?</p>
                      <div className="flex gap-2">
                        <button type="button" className="btn btn-sm" onClick={newCode}>
                          Make a new code
                        </button>
                        <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmCode(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="btn-secondary btn-sm self-start" onClick={() => setConfirmCode(true)}>
                      Make a new code
                    </button>
                  )}
                </section>
              )}

              {openTab === "comods" && isModerator && (
                <section aria-labelledby="comods" className="card">
                  <h2 id="comods" className="label">
                    Co-moderators
                  </h2>
                  <p className="hint">Run things when it&apos;s your own birthday. They can let people in, see who paid and edit the room.</p>
                  <ul className="dashed-list mt-1">
                    {coMods.length === 0 && <li className="py-2.5 a-sub">No other members yet.</li>}
                    {coMods.map((m) => (
                      <li key={m.userId} className="flex items-center justify-between gap-2 py-2">
                        <span className="text-sm font-bold text-ink">
                          {m.fullName} <span className="font-normal text-muted">· {roleLabel(m.role)}</span>
                        </span>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={async () => {
                            await data.setMemberRole(room.id, m.userId, m.role === "co_moderator" ? "member" : "co_moderator").catch((e: Error) => setError(e.message));
                            reloadMembers();
                          }}
                        >
                          {m.role === "co_moderator" ? "Remove co-mod" : "Make co-mod"}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {openTab === "danger" && isModerator && <DeleteRoom room={room} />}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

/** The room plate theme picker, with its own save (details stay on Edit room). */
function PlateBox({ room }: { room: Room }) {
  const [plateTheme, setPlateTheme] = useState<RoomPlateThemeId>(room.plateTheme ?? "default");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = plateTheme !== (room.plateTheme ?? "default");

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await data.updateRoom(room.id, {
        name: room.name,
        college: room.college ?? "",
        amountMode: room.amountMode,
        amount: room.amount,
        payersPerUpi: room.payersPerUpi,
        remindWeekBefore: room.remindWeekBefore,
        remindDayBefore: room.remindDayBefore,
        remindOnDay: room.remindOnDay,
        remindWeekBeforeAt: room.remindWeekBeforeAt,
        remindDayBeforeAt: room.remindDayBeforeAt,
        remindOnDayAt: room.remindOnDayAt,
        sendBirthdayWish: room.sendBirthdayWish,
        autoCelebrate: room.autoCelebrate,
        allowLinkJoinRequests: room.allowLinkJoinRequests,
        plateTheme,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the plate.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="plate" className="card flex flex-col gap-2.5">
      <h2 id="plate" className="label">
        Room plate
      </h2>
      <p className="hint -mt-1.5">How this room looks on everyone&apos;s home screen.</p>
      <RoomPlatePicker value={plateTheme} onChange={setPlateTheme} roomName={room.name} />
      <ErrorNote>{error}</ErrorNote>
      <button type="button" className="btn self-start" disabled={!dirty || busy} onClick={() => void save()}>
        {busy ? "Saving…" : saved ? "Saved ✓" : "Save plate"}
      </button>
      <p className="sr-only" aria-live="polite">
        {saved ? "Plate saved" : ""}
      </p>
    </section>
  );
}

/** Moderator only: type the room name to delete it for good. */
function DeleteRoom({ room }: { room: Room }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === room.name.trim();

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await data.deleteRoom(room.id);
      router.replace("/rooms");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the room.");
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="danger" className="card card-danger flex flex-col gap-2">
      <h2 id="danger" className="label !text-danger">Delete room</h2>
      <p className="text-[13px]">Removes the room for everyone: members, birthdays, celebrations, the pool records and UPI IDs. This can&apos;t be undone.</p>
      {open ? (
        <>
          <label htmlFor="confirm-delete" className="text-[13px] font-bold">
            Type <span className="font-mono">{room.name}</span> to confirm
          </label>
          <input id="confirm-delete" className="field" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <div className="flex gap-2">
            <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" disabled={!matches || busy} onClick={remove}>
              {busy ? "Deleting…" : "Delete room forever"}
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => { setOpen(false); setTyped(""); }}>Cancel</button>
          </div>
        </>
      ) : (
        <button type="button" className="btn-secondary btn-sm self-start !border-danger !text-danger" onClick={() => setOpen(true)}>
          Delete this room
        </button>
      )}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

function ExistingUpi({
  roomId,
  account,
  index,
  owners,
  onChanged,
}: {
  roomId: string;
  account: UpiAccount;
  index: number;
  owners: { id: string | null; label: string }[];
  onChanged: () => void;
}) {
  const [draft, setDraft] = useState<UpiDraft>({
    key: account.id,
    upiId: account.upiId,
    payeeName: account.payeeName,
    ownerUserId: account.ownerUserId,
    qrImageUrl: account.qrImageUrl,
  });
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function remove() {
    setError(null);
    try {
      await data.deleteUpiAccount(roomId, account.id);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete it.");
    }
  }

  const dirty = draft.upiId !== account.upiId || draft.payeeName !== account.payeeName || draft.ownerUserId !== account.ownerUserId || draft.qrImageUrl !== account.qrImageUrl;
  const syncing = useSyncScope(`upi:${account.id}`) || account.id.startsWith("offline-");

  async function run(patch: Parameters<typeof data.updateUpiAccount>[2]) {
    setState("saving");
    setError(null);
    try {
      await data.updateUpiAccount(roomId, account.id, patch);
      setState("saved");
      onChanged();
      setTimeout(() => setState("idle"), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setState("idle");
    }
  }

  return (
    <div className={`${account.active ? "" : "opacity-70"} ${syncing ? "sync-pending" : ""}`}>
      {account.ownerUserId === null && <span className="pill pill-sun mb-2 inline-flex">Unlinked · pick a member below</span>}
      <UpiFields draft={draft} onChange={setDraft} owners={owners} roomId={roomId} index={index} savedQrUrl={account.qrImageUrl} />
      <div className="mt-2 flex flex-wrap gap-2">
        {dirty && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={!upiDraftValid(draft) || state === "saving"}
            onClick={() => run({ upiId: draft.upiId, payeeName: draft.payeeName, ownerUserId: draft.ownerUserId, qrImageUrl: draft.qrImageUrl })}
          >
            Save UPI ID
          </button>
        )}
        <button type="button" className="btn-secondary btn-sm" onClick={() => run({ active: !account.active })}>
          {account.active ? "Pause this UPI ID" : "Turn back on"}
        </button>
        {confirmDelete ? (
          <>
            <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" onClick={remove}>Delete for good</button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmDelete(false)}>Keep</button>
          </>
        ) : (
          <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" onClick={() => setConfirmDelete(true)} aria-label={`Delete UPI ID ${account.upiId}`}>
            Delete
          </button>
        )}
        {state === "saved" && (
          <span className="self-center text-sm font-bold text-ok" role="status">
            Saved ✓
          </span>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

function NewUpi({ roomId, owners, index, onAdded }: { roomId: string; owners: { id: string | null; label: string }[]; index: number; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const blank: UpiDraft = { key: "new", upiId: "", payeeName: "", ownerUserId: owners[0]?.id ?? null, qrImageUrl: null };
  const [draft, setDraft] = useState<UpiDraft>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open)
    return (
      <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
        + Add a UPI ID
      </button>
    );
  return (
    <div>
      <UpiFields draft={draft} onChange={setDraft} owners={owners} roomId={roomId} index={index} onRemove={() => setOpen(false)} />
      <button
        type="button"
        className="btn btn-sm mt-2"
        disabled={!upiDraftValid(draft) || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await data.addUpiAccount(roomId, { upiId: draft.upiId, payeeName: draft.payeeName, ownerUserId: draft.ownerUserId, qrImageUrl: draft.qrImageUrl });
            setDraft(blank);
            setOpen(false);
            onAdded();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't add it.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Adding…" : "Add UPI ID"}
      </button>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
