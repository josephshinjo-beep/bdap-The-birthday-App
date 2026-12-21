"use client";
import Link from "next/link";
import { AuthGate } from "@/components/auth-gate";
import { PushPrompt } from "@/components/push-prompt";
import { RoomPlateCard } from "@/components/room-plate";
import { EmptyState, ErrorNote, Loading, MemberBannerStrip, OfflineDetails, Page } from "@/components/ui";
import { data } from "@/lib/data";
import { isOfflineLikeError } from "@/lib/offline-outbox";
import { useAsync } from "@/lib/use-async";
import { todayIST } from "@/lib/dates";
import type { Session } from "@/lib/types";
import { ChevronIcon } from "@/components/icons";
import { BirthdayCard, featured } from "@/components/birthday-card";

export function RoomsView() {
  return <AuthGate>{(s) => <Rooms session={s} />}</AuthGate>;
}

function Rooms({ session }: { session: Session }) {
  const rooms = useAsync(() => data.myRooms(), [session.userId]);
  const first = session.profile?.fullName.split(" ")[0];
  // The next birthday across your rooms (never your own: upcomingCelebrations leaves it out).
  const approvedIds = (rooms.data ?? []).filter((r) => r.myStatus === "approved").map((r) => r.id).join(",");
  const upcoming = useAsync(
    // One room failing (left it elsewhere, flaky network) shouldn't hide the rest.
    async () => (approvedIds ? (await Promise.all(approvedIds.split(",").map((id) => data.upcomingCelebrations(id).catch(() => [])))).flat() : []),
    [approvedIds],
  );
  const myWalls = useAsync(() => data.myBirthdayWalls(), [session.userId]);
  // Only announce a wall once someone has actually written on it.
  const todayWalls = (myWalls.data ?? []).filter((w) => w.date === todayIST() && w.wishCount > 0);
  const roomName = (id: string) => rooms.data?.find((r) => r.id === id)?.name;
  const shown = featured(upcoming.data ?? []);

  return (
    <Page size="wide">
      <h1 className="a-h enter">
        Hey <span className="hl">{first}</span>
      </h1>
      <p className="a-sub enter-2">Your class, hostel and club rooms.</p>
      {todayWalls.map((w) => (
        <Link key={w.celebrationId} href={`/rooms/${w.roomId}/wall/${w.celebrationId}`} className="tilt pop-in flex items-center justify-between gap-3 rounded-[20px] bg-accent p-4 text-white lg:max-w-xl lg:p-6">
          <span className="min-w-0">
            <b className="block font-display text-2xl font-extrabold">Happy birthday, {first}!</b>
            <span className="block min-w-0 break-words text-sm text-white/90">
              {w.wishCount} {w.wishCount === 1 ? "note" : "notes"} from {w.roomName} {w.wishCount === 1 ? "is" : "are"} waiting.
            </span>
          </span>
          <ChevronIcon className="text-2xl" />
        </Link>
      ))}
      {session.profile?.bannerTheme && (
        <div className="lg:max-w-xl">
          <MemberBannerStrip
            name={session.profile.fullName}
            url={session.profile.avatarUrl}
            bannerTheme={session.profile.bannerTheme}
            sub={`@${session.profile.username}`}
          />
        </div>
      )}
      {shown.length > 0 && (
        <div className="grid gap-3 lg:max-w-xl">
          {shown.map((c) => (
            <BirthdayCard key={c.id} celebration={c} roomName={(rooms.data?.length ?? 0) > 1 ? roomName(c.roomId) : undefined} />
          ))}
        </div>
      )}
      <div className="lg:max-w-xl">
        <PushPrompt />
      </div>
      {rooms.loading ? (
        <Loading />
      ) : rooms.error && !rooms.data ? (
        <div className="lg:max-w-xl">
          {isOfflineLikeError(rooms.error) ? (
            <OfflineDetails title="Turn on internet to get your rooms" onRetry={rooms.reload} />
          ) : (
            <EmptyState
              title="Couldn't load your rooms"
              action={
                <button type="button" className="btn w-full" onClick={rooms.reload}>
                  Try again
                </button>
              }
            >
              <ErrorNote>{rooms.error.message}</ErrorNote>
            </EmptyState>
          )}
        </div>
      ) : !rooms.data?.length ? (
        <div className="lg:max-w-xl">
          <EmptyState
            title="No rooms yet"
            action={
              <div className="flex flex-col gap-2">
                <Link href="/join" className="btn">
                  Join your room
                </Link>
                <Link href="/create" className="btn-secondary">
                  Create a room
                </Link>
              </div>
            }
          >
            Join your class with the code your moderator shared, or start a room yourself.
          </EmptyState>
        </div>
      ) : (
        <>
          <span className="label">Your rooms</span>
          <ul className="grid gap-3 md:grid-cols-2 lg:gap-4">
            {rooms.data.map((r) => {
              const next = (upcoming.data ?? [])
                .filter((c) => c.roomId === r.id)
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              return (
                <li key={r.id}>
                  <RoomPlateCard room={r} nextBirthday={next} />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-3.5 md:flex-row">
            <Link href="/join" className="btn md:px-7">
              Join another room
            </Link>
            <Link href="/create" className="btn-secondary md:px-7">
              Create a room
            </Link>
          </div>
        </>
      )}
    </Page>
  );
}
