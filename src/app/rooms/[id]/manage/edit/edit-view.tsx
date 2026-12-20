"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RoomSettingsFields, settingsValid } from "@/components/room-settings";
import { BackLink, Columns, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge } from "@/components/ui";
import { data } from "@/lib/data";
import { useSyncScope } from "@/lib/offline-outbox";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import { isAdminRole, type Room, type RoomSettingsInput, type Session } from "@/lib/types";

export function EditView() {
  return <AuthGate>{(s) => <EditLoader session={s} />}</AuthGate>;
}

function EditLoader({ session }: { session: Session }) {
  const { id } = useRoomRouteParams();
  const room = useAsync(() => data.getRoom(id), [id, session.userId]);

  if (room.loading)
    return (
      <Page>
        <Loading />
      </Page>
    );
  if (room.error && !room.data) {
    return (
      <Page>
        <BackLink href={`/rooms/${id}/manage`}>Dashboard</BackLink>
        <OfflineDetails onRetry={room.reload} />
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
  return <Edit room={room.data} />;
}

/**
 * Edit room holds only the room details: name, college, amount, reminders and
 * celebration switches. UPI IDs, the room code, the room plate, co-moderators
 * and delete-room live on their own page — linked from the box alongside.
 */
function Edit({ room }: { room: Room }) {
  const [settings, setSettings] = useState<RoomSettingsInput>({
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
    // Kept in state (untouched here) so saving details never resets the plate.
    plateTheme: room.plateTheme,
  });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const settingsSyncing = useSyncScope(`settings:${room.id}`);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!settingsValid(settings)) return setError("Check the room name and amount.");
    setSaving(true);
    setError(null);
    try {
      await data.updateRoom(room.id, settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page size="wide">
      <BackLink href={`/rooms/${room.id}/manage`}>Dashboard</BackLink>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="a-h text-[24px] md:text-[34px]">Edit room</h1>
        <SyncBadge active={settingsSyncing} label="Saving settings when online" />
      </div>

      <Columns
        stickySide={false}
        main={
          <form onSubmit={save} className={`flex flex-col gap-3.5 ${settingsSyncing ? "sync-pending" : ""}`} noValidate>
            <RoomSettingsFields value={settings} onChange={setSettings} showAmount showPlatePicker={false} />
            <ErrorNote>{error}</ErrorNote>
            <button type="submit" className="btn" disabled={saving}>
              {saving ? "Saving…" : saved ? "Saved ✓" : "Save changes"}
            </button>
            <p className="sr-only" aria-live="polite">
              {saved ? "Settings saved" : ""}
            </p>
          </form>
        }
        side={
          <section aria-labelledby="extras" className="card flex flex-col gap-2">
            <h2 id="extras" className="label">
              Payments, code &amp; more
            </h2>
            <p className="text-[13px]">
              UPI IDs, the room plate theme, co-moderators and deleting the room live on their own page — they&apos;re
              not edited here. The room code is on the dashboard Settings page itself.
            </p>
            <ul className="dashed-list text-sm">
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="font-bold text-ink">UPI IDs</span>
                <Link href={`/rooms/${room.id}/manage/extras#upis`} className="text-xs font-bold text-plum underline underline-offset-2">
                  Open
                </Link>
              </li>
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="font-bold text-ink">Room code</span>
                <Link href={`/rooms/${room.id}/manage?tab=settings`} className="text-xs font-bold text-plum underline underline-offset-2">
                  Open
                </Link>
              </li>
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="font-bold text-ink">Room plate</span>
                <Link href={`/rooms/${room.id}/manage/extras#plate`} className="text-xs font-bold text-plum underline underline-offset-2">
                  Open
                </Link>
              </li>
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="font-bold text-ink">Co-moderators</span>
                <Link href={`/rooms/${room.id}/manage/extras#comods`} className="text-xs font-bold text-plum underline underline-offset-2">
                  Open
                </Link>
              </li>
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="font-bold text-danger">Delete room</span>
                <Link href={`/rooms/${room.id}/manage/extras#danger`} className="text-xs font-bold text-danger underline underline-offset-2">
                  Open
                </Link>
              </li>
            </ul>
            <Link href={`/rooms/${room.id}/manage/extras`} className="btn w-full">
              Payments, code &amp; plate
            </Link>
          </section>
        }
      />
    </Page>
  );
}
