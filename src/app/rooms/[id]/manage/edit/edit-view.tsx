"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RoomSettingsFields, settingsValid } from "@/components/room-settings";
import { BackLink, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge } from "@/components/ui";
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
 * and delete-room live on the dashboard Settings page.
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

      <div className=\"lg:max-w-2xl\">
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
      </div>
    </Page>
  );
}
