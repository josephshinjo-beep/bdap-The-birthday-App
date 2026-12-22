"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { ExpensesPanel } from "@/components/expenses-panel";
import { NonMemberRoom } from "@/components/non-member-room";
import { Avatar, BackLink, Columns, DateBlock, EmptyState, ErrorNote, Loading, MemberBannerStrip, OfflineDetails, Page, SyncBadge, TabPanel, Tabs, roleLabel } from "@/components/ui";
import { data } from "@/lib/data";
import { getBannerTemplate } from "@/lib/member-banners";
import { daysBetween, nextBirthday, parseISODate, relativeDays, todayIST } from "@/lib/dates";
import { isOfflineLikeError, useSyncScope } from "@/lib/offline-outbox";
import { buildRoomInviteUrl } from "@/lib/room-invite";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import { isAdminRole, type Celebration, type Member, type Room, type Session, type UpiAccount } from "@/lib/types";
import { needsExtraUpi } from "@/lib/upi-capacity";
import { CalendarIcon, ChevronIcon, SettingsIcon, ShareIcon } from "@/components/icons";
import { BirthdayCard, featured } from "@/components/birthday-card";
import { WishesCalendar } from "@/components/wishes-calendar";

export function RoomView() {
  return <AuthGate>{(s) => <RoomLoader session={s} />}</AuthGate>;
}

function RoomLoader({ session }: { session: Session }) {
  const { id } = useRoomRouteParams();
  const router = useRouter();
  const room = useAsync(() => data.getRoom(id), [id, session.userId]);
  const access = useAsync(
    () => (!room.loading && !room.data && !room.error ? data.roomAccessState(id) : Promise.resolve(null)),
    [id, session.userId, room.loading, Boolean(room.data), Boolean(room.error)],
  );

  useEffect(() => {
    if (room.data?.myStatus === "pending") router.replace(`/rooms/${id}/waiting`);
  }, [room.data?.myStatus, id, router]);

  if (room.loading || (!room.data && !room.error && access.loading)) return <Page><Loading /></Page>;
  if (room.error && !room.data) {
    return (
      <Page>
        <BackLink href="/rooms">My rooms</BackLink>
        {isOfflineLikeError(room.error) ? (
          <OfflineDetails onRetry={room.reload} />
        ) : (
          <EmptyState
            title="Couldn't open this room"
            action={
              <button type="button" className="btn w-full" onClick={room.reload}>
                Try again
              </button>
            }
          >
            <ErrorNote>{room.error.message}</ErrorNote>
          </EmptyState>
        )}
      </Page>
    );
  }
  if (!room.data && access.data === "not_member") {
    return <NonMemberRoom roomId={id} originalPath={`/rooms/${id}`} />;
  }
  if (!room.data || room.data.myStatus !== "approved") {
    return (
      <Page>
        <EmptyState title="You're not in this room" action={<Link href="/join" className="btn w-full">Join with a code</Link>}>
          Ask the moderator for the room code.
        </EmptyState>
      </Page>
    );
  }
  return <RoomHome room={room.data} session={session} />;
}

type Tab = "upcoming" | "expenses" | "members" | "me";
const TABS: Tab[] = ["upcoming", "expenses", "members", "me"];

function RoomHome({ room, session }: { room: Room; session: Session }) {
  const params = useSearchParams();
  const initialTab = params.get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(initialTab && TABS.includes(initialTab) ? initialTab : "upcoming");
  const walls = useAsync(() => data.myBirthdayWalls(), [session.userId]);
  // Don't tell the birthday person their wall is "ready" while it's still empty or older than 30 days.
  const today = todayIST();
  const myWall = (walls.data ?? []).find((w) => w.roomId === room.id && w.wishCount > 0 && daysBetween(w.date, today) <= 30);
  const members = useAsync(() => data.listMembers(room.id), [room.id]);
  const celebrations = useAsync(() => data.upcomingCelebrations(room.id), [room.id]);
  const approved = useMemo(() => (members.data ?? []).filter((m) => m.status === "approved"), [members.data]);
  const pending = useMemo(() => (members.data ?? []).filter((m) => m.status === "pending"), [members.data]);
  const pendingCount = pending.length;
  const isAdmin = isAdminRole(room.myRole);
  // >20 approved members on a single UPI ID: warn admins (banner below) and
  // ask the server to send the deduped notification, so rooms that crossed
  // the threshold before this feature still get alerted.
  const upis = useAsync(
    () => (isAdmin && approved.length > 20 ? data.listUpiAccounts(room.id).catch(() => [] as UpiAccount[]) : Promise.resolve([] as UpiAccount[])),
    [room.id, isAdmin, approved.length > 20],
  );
  const activeUpiCount = (upis.data ?? []).filter((u) => u.active).length;
  const showUpiCapacityBanner = isAdmin && !upis.loading && needsExtraUpi(approved.length, activeUpiCount);
  const capacityChecked = useRef(false);
  useEffect(() => {
    if (!showUpiCapacityBanner || capacityChecked.current) return;
    capacityChecked.current = true;
    void data.checkUpiCapacityAlert(room.id).catch(() => {});
  }, [showUpiCapacityBanner, room.id]);

  const loaded = !members.loading && !celebrations.loading;
  // Never feature a surprise for someone who left/was removed, or my own.
  const approvedIds = useMemo(() => new Set(approved.map((m) => m.userId)), [approved]);
  const cels = (celebrations.data ?? []).filter(
    (c) => approvedIds.has(c.birthdayUserId) && c.birthdayUserId !== session.userId && c.date >= todayIST(),
  );
  const roomSyncing = useSyncScope([`room:${room.id}`, `settings:${room.id}`]);

  return (
    <Page size="wide">
      <div className="flex items-center justify-between gap-2">
        <BackLink href="/rooms">My rooms</BackLink>
        {isAdminRole(room.myRole) ? (
          <Link
            href={`/rooms/${room.id}/manage`}
            title="Manage room"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-sm font-bold text-plum transition-colors hover:bg-surface-2"
          >
            <SettingsIcon className="text-[18px]" />
            <span>Manage</span>
            {pendingCount > 0 && (
              <span className="pill pill-pink">
                {pendingCount > 9 ? "9+" : pendingCount} new<span className="sr-only"> join requests</span>
              </span>
            )}
          </Link>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`min-w-0 ${roomSyncing ? "sync-pending" : ""}`}>
          <h1 className="a-h enter truncate text-[24px] md:text-[34px]" title={room.name}>{room.name}</h1>
          {room.college && <p className="hint mt-0.5 truncate">{room.college}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <SyncBadge active={roomSyncing} label="Syncing changes" />
          {members.data && <span className="pill">{approved.length} {approved.length === 1 ? "member" : "members"}</span>}
          <ShareRoomButton room={room} />
        </div>
      </div>

      {isAdmin && pendingCount > 0 && tab !== "members" && (
        <button
          type="button"
          onClick={() => setTab("members")}
          className="pop-in flex w-full items-center justify-between gap-3 rounded-[20px] bg-accent p-4 text-left text-white"
        >
          <span>
            <b className="block font-display text-lg">
              {pendingCount} join {pendingCount === 1 ? "request" : "requests"} waiting
            </b>
            <span className="text-sm text-white/85">
              {pending.slice(0, 2).map((m) => m.fullName.split(" ")[0]).join(", ")}
              {pendingCount > 2 ? ` and ${pendingCount - 2} more` : ""} — tap to approve
            </span>
          </span>
          <ChevronIcon className="text-2xl" />
        </button>
      )}
      {showUpiCapacityBanner && (
        <Link
          href={`/rooms/${room.id}/manage/extras#upis`}
          className="pop-in flex w-full items-center justify-between gap-3 rounded-[20px] border border-line bg-surface p-4 text-left"
        >
          <span>
            <b className="block font-display text-lg text-plum">Add an extra UPI ID</b>
            <span className="text-sm text-muted">
              {approved.length} members, but only one UPI ID collects money. Many payments to a single UPI ID can
              get rejected or hit limits — add another so payments are spread out.
            </span>
          </span>
          <ChevronIcon className="shrink-0 text-2xl text-plum" />
        </Link>
      )}
      {myWall && (
        <Link href={`/rooms/${room.id}/wall/${myWall.celebrationId}`} className="pop-in flex items-center justify-between gap-3 rounded-[20px] bg-plum p-4 text-white">
          <span>
            <b className="block font-display text-xl">Happy birthday! Your wall is ready</b>
            <span className="block min-w-0 break-words text-sm text-plum-soft">
              {myWall.wishCount} {myWall.wishCount === 1 ? "note" : "notes"} from {room.name} {myWall.wishCount === 1 ? "is" : "are"} waiting for you.
            </span>
          </span>
          <ChevronIcon className="text-2xl" />
        </Link>
      )}
      <Columns
        main={
          <>
            <Tabs<Tab>
              label="Room sections"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "upcoming", label: "Upcoming" },
                { id: "expenses", label: "Expenses" },
                { id: "members", label: isAdmin && pendingCount ? `Members (${pendingCount})` : "Members" },
                { id: "me", label: "Me" },
              ]}
            />

            {tab === "upcoming" && (
              <TabPanel id="upcoming">
                {!loaded ? (
                  <Loading />
                ) : (members.error && !members.data) || (celebrations.error && !celebrations.data) ? (
                  <OfflineDetails
                    onRetry={() => {
                      members.reload();
                      celebrations.reload();
                    }}
                  />
                ) : (
                  <Upcoming room={room} members={approved} celebrations={cels} me={session.userId} />
                )}
              </TabPanel>
            )}
            {tab === "expenses" && (
              <TabPanel id="expenses">
                {members.loading ? <Loading /> : <ExpensesPanel room={room} memberCount={approved.length} meId={session.userId} />}
              </TabPanel>
            )}
            {tab === "members" && (
              <TabPanel id="members">
                {members.loading ? (
                  <Loading />
                ) : members.error && !members.data ? (
                  <OfflineDetails onRetry={members.reload} />
                ) : (
                  <>
                    {isAdmin && pendingCount > 0 && (
                      <JoinRequests room={room} pending={pending} onDecided={members.reload} isModerator={room.myRole === "moderator"} />
                    )}
                    <MemberList members={approved} me={session.userId} room={room} />
                  </>
                )}
              </TabPanel>
            )}
            {tab === "me" && (
              <TabPanel id="me">
                <MeTab room={room} session={session} />
              </TabPanel>
            )}
          </>
        }
        side={
          /* Laptop sidebar: the secret card stays in view while you browse the room. */
          <div className="hidden flex-col gap-5 lg:flex">
            {loaded && <NextCard room={room} members={approved} celebrations={cels} me={session.userId} />}
            {loaded && cels.length > 1 && (
              <section className="card">
                <h2 className="label">Also this week</h2>
                <ul className="dashed-list mt-1">
                  {cels.slice(1).map((c) => (
                    <li key={c.id} className="py-2">
                      <Link href={`/rooms/${room.id}/surprise/${c.id}`} className="flex items-center justify-between gap-2 text-sm font-bold text-plum hover:text-accent">
                        A gift for {c.birthdayName.split(" ")[0]} <span className="pill">{relativeDays(daysBetween(todayIST(), c.date))}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {loaded && <p className="hint px-1">Only day and month are shown. On your own birthday, your room goes quiet for you.</p>}
          </div>
        }
      />
    </Page>
  );
}

function ShareRoomButton({ room }: { room: Room }) {
  const [toast, setToast] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setToast(null), 2200);
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Invite link copied");
    } catch {
      showToast("Couldn't copy invite link");
    }
  }

  async function onShare() {
    let code = room.code;
    if (!code) {
      const fresh = await data.getRoom(room.id).catch(() => null);
      code = fresh?.code ?? null;
    }
    if (!code) {
      showToast("Invite link isn't ready yet");
      return;
    }
    const url = buildRoomInviteUrl(code);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${room.name} on bdap`,
          text: "Join our class birthday room on bdap 🎂",
          url,
        });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    await copyLink(url);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void onShare()}
        aria-label="Share room invite link"
        title="Share room"
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-bold text-plum transition-colors hover:bg-surface-2 active:scale-95"
      >
        <ShareIcon className="text-[15px]" />
        <span>Invite</span>
      </button>
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="bday-toast whitespace-nowrap rounded-full bg-plum px-4 py-2 text-xs font-bold text-on-plum shadow-pop"
        >
          {toast}
        </div>
      )}
    </>
  );
}

function Upcoming({ room, members, celebrations, me }: { room: Room; members: Member[]; celebrations: Celebration[]; me: string }) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const today = todayIST();
  const list = members
    .map((m) => ({ m, date: nextBirthday(m.birthMonth, m.birthDay, today) }))
    .filter(({ date }) => daysBetween(today, date) <= 30)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <>
      {/* On laptops this card lives in the sidebar instead. */}
      <div className="lg:hidden">
        <NextCard room={room} members={members} celebrations={celebrations} me={me} />
      </div>

      {members.length <= 1 && (
        <EmptyState
          title="It's just you here — for now"
          action={
            isAdminRole(room.myRole) ? (
              <Link href={`/rooms/${room.id}/manage`} className="btn w-full">Invite your class</Link>
            ) : undefined
          }
        >
          Share the room code from Manage so classmates can join. Greeting walls and gift polls appear here when a
          classmate&apos;s birthday is coming up — your own birthday stays hidden from you, so the surprise works.
        </EmptyState>
      )}
      <div className="flex items-center justify-between gap-2">
        <h2 className="label">Coming up · next 30 days</h2>
        <button
          type="button"
          onClick={() => setCalendarOpen((v) => !v)}
          aria-expanded={calendarOpen}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors ${
            calendarOpen
              ? "border-plum bg-plum text-on-plum"
              : "border-line bg-surface text-plum hover:bg-surface-2"
          }`}
        >
          <CalendarIcon className="text-[14px]" />
          <span>{calendarOpen ? "Hide calendar" : "Past wishes"}</span>
        </button>
      </div>
      {calendarOpen && <WishesCalendar roomId={room.id} />}
      {list.length === 0 ? (
        <EmptyState title={members.length === 0 ? "No birthdays yet" : "No birthdays in the next 30 days"}>
          {members.length === 0
            ? "Once classmates join, their birthdays show up here."
            : "Birthdays appear here once they are within 30 days."}
        </EmptyState>
      ) : (
        <ul className="card dashed-list py-0">
          {list.map(({ m, date }) => {
            const days = daysBetween(today, date);
            const isMe = m.userId === me;
            const { month, day } = parseISODate(date);
            const cel = celebrations.find((c) => c.birthdayUserId === m.userId && c.date === date);
            return (
              <li key={m.userId} className="grid grid-cols-[44px_1fr_auto] items-center gap-2.5 py-2.5">
                <DateBlock month={month} day={day} />
                <div className="min-w-0 text-sm font-bold text-ink">
                  <span className="block truncate">{isMe ? "You" : m.fullName}</span>
                  <small className="block truncate text-xs font-normal text-muted">{isMe ? "Your room goes quiet for you" : `@${m.username}`}</small>
                </div>
                {cel && !isMe ? (
                  <Link href={`/rooms/${room.id}/wall/${cel.id}`} className="pill pill-mint hover:underline" aria-label={`Write on ${m.fullName}'s birthday wall`}>
                    Wall · {days === 0 ? "today" : days === 1 ? "tomorrow" : `${days}d`}
                  </Link>
                ) : isMe ? (
                  <span className="pill pill-sun">That&apos;s you</span>
                ) : days === 0 ? (
                  <span className="pill pill-pink">Today</span>
                ) : days === 1 ? (
                  <span className="pill pill-pink">Tomorrow</span>
                ) : (
                  <span className="pill">{days} days</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** The pink "next secret celebration" card (or the next birthday if none is this week). */
function NextCard({ members, celebrations, me }: { room?: Room; members: Member[]; celebrations: Celebration[]; me: string }) {
  const today = todayIST();
  const shown = featured(celebrations);
  if (shown.length) {
    return (
      <div className="flex flex-col gap-3">
        {shown.map((c) => (
          <BirthdayCard key={c.id} celebration={c} />
        ))}
      </div>
    );
  }
  const other = members
    .filter((m) => m.userId !== me)
    .map((m) => ({ m, date: nextBirthday(m.birthMonth, m.birthDay, today) }))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!other) return null;
  return (
    <section className="card flex flex-col gap-1">
      <span className="label">Next birthday</span>
      <b className="font-display text-xl text-plum">{other.m.fullName}</b>
      <p className="a-sub">{relativeDays(daysBetween(today, other.date))}. The surprise opens a week before.</p>
    </section>
  );
}

function JoinRequests({ room, pending, onDecided, isModerator }: { room: Room; pending: Member[]; onDecided: () => void; isModerator: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(m: Member, approve: boolean) {
    setBusy(m.userId);
    setError(null);
    try {
      await data.decideRequest(room.id, m.userId, approve);
      onDecided();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function block(m: Member) {
    setBusy(m.userId);
    setError(null);
    try {
      await data.blockUser(room.id, m.userId);
      onDecided();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="room-requests" className="card">
      <div className="flex items-center justify-between">
        <h2 id="room-requests" className="label">Join requests</h2>
        <span className="pill pill-pink">{pending.length} new</span>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <ul className="dashed-list">
        {pending.map((m) => {
          const source = m.requestSource === "link" ? "from a link" : m.requestSource === "code" ? "via code" : null;
          return (
            <li key={m.userId} className={`pop-in grid grid-cols-[36px_1fr_auto_auto] items-center gap-2.5 py-2.5`}>
              <Avatar name={m.fullName} url={m.avatarUrl} bannerTheme={m.bannerTheme} />
              <div className="min-w-0 text-sm font-bold text-ink">
                <span className="block truncate">{m.fullName}</span>
                <small className="block text-xs font-normal text-muted">
                  @{m.username} · {m.birthDay} {["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m.birthMonth - 1]}{source && <span> · {source}</span>}
                </small>
                {m.requestMessage && <span className="block text-xs text-muted truncate">“{m.requestMessage}”</span>}
              </div>
              <div className="flex gap-1">
                {m.requestBlocked ? (
                  <span className="pill pill-sun text-[11px]">Blocked</span>
                ) : (
                  <>
                    <button type="button" className="btn-ok btn-sm" disabled={busy !== null} onClick={() => void decide(m, true)}>
                      Let in
                    </button>
                    <button type="button" className="btn-secondary btn-sm" aria-label={`Decline ${m.fullName}`} disabled={busy !== null} onClick={() => void decide(m, false)}>
                      ✕
                    </button>
                    {isModerator && (
                      <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" aria-label={`Block ${m.fullName}`} disabled={busy !== null} onClick={() => void block(m)}>
                        Block
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MemberList({ members, me, room }: { members: Member[]; me: string; room: Room }) {
  return (
    <>
    {members.length <= 1 && (
      <EmptyState
        title="No classmates yet"
        action={
          isAdminRole(room.myRole) ? (
            <Link href={`/rooms/${room.id}/manage`} className="btn w-full">Get the invite code</Link>
          ) : undefined
        }
      >
        {isAdminRole(room.myRole)
          ? "Share the 6-letter room code or invite link from Manage. Walls and gift polls unlock once classmates join and a birthday is near."
          : "Ask your moderator for the invite code to bring classmates in."}
      </EmptyState>
    )}
    <ul className="card dashed-list py-0">
      {members.map((m) => {
        const sub = `@${m.username} · ${m.birthDay} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m.birthMonth - 1]}`;
        const hasBanner = Boolean(getBannerTemplate(m.bannerTheme));
        const badge = m.role !== "member" ? (
          <span className={`pill ${hasBanner ? (m.role === "moderator" ? "pill-royal" : "pill-star") : m.role === "moderator" ? "" : "pill-mint"}`}>
            {roleLabel(m.role)}
          </span>
        ) : undefined;
        if (hasBanner) {
          return (
            <li key={m.userId} className="min-w-0 py-2.5">
              <MemberBannerStrip
                name={`${m.fullName}${m.userId === me ? " (you)" : ""}`}
                url={m.avatarUrl}
                sub={sub}
                bannerTheme={m.bannerTheme}
                badge={badge}
                compact
              />
            </li>
          );
        }
        return (
          <li key={m.userId} className="grid grid-cols-[36px_1fr_auto] items-center gap-2.5 py-2.5">
            <Avatar name={m.fullName} url={m.avatarUrl} bannerTheme={m.bannerTheme} />
            <div className="min-w-0 text-sm font-bold text-ink">
              <span className="block truncate">{m.fullName}{m.userId === me && " (you)"}</span>
              <small className="block text-xs font-normal text-muted">{sub}</small>
            </div>
            {badge ?? <span />}
          </li>
        );
      })}
    </ul>
    </>
  );
}

function MeTab({ room, session }: { room: Room; session: Session }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const p = session.profile!;
  const { month, day } = parseISODate(p.dob);

  async function leave() {
    try {
      await data.leaveRoom(room.id);
      router.replace("/rooms");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't leave the room.");
    }
  }

  return (
    <>
      {p.bannerTheme ? (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <MemberBannerStrip
              name={p.fullName}
              url={p.avatarUrl}
              bannerTheme={p.bannerTheme}
              sub={`@${p.username} · ${roleLabel(room.myRole)}`}
              compact
            />
          </div>
          <DateBlock month={month} day={day} />
        </div>
      ) : (
        <div className="card flex items-center gap-3">
          <Avatar name={p.fullName} url={p.avatarUrl} size={52} />
          <div className="min-w-0 flex-1">
            <b className="block font-display text-lg text-plum">{p.fullName}</b>
            <p className="hint">@{p.username} · {roleLabel(room.myRole)}</p>
          </div>
          <DateBlock month={month} day={day} />
        </div>
      )}
      <p className="hint">Classmates see your birthday as a day and month only. On your birthday, your room goes quiet for you.</p>
      <Link href="/me" className="btn-secondary">Edit profile and notifications</Link>
      {confirm ? (
          <div className="card card-danger flex flex-col gap-2">
            <span className="label !text-danger">Leave {room.name}?</span>
            <p className="text-[13px]">
              {room.myRole === "moderator"
                ? "Main admin control passes to your longest-serving co-moderator (or longest-serving member if there's no co-moderator). If you're the only approved member, the room is deleted. You can join again later with the code if the room still exists."
                : "You can join again later with the code."}
            </p>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary btn-sm flex-1 !border-danger !text-danger" onClick={leave}>Leave room</button>
              <button type="button" className="btn-secondary btn-sm flex-1" onClick={() => setConfirm(false)}>Stay</button>
            </div>
          </div>
        ) : (
        <button type="button" className="min-h-11 text-sm font-bold text-danger" onClick={() => setConfirm(true)}>Leave this room</button>
      )}
      <ErrorNote>{error}</ErrorNote>
    </>
  );
}
