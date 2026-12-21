"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { CodeTicket } from "@/components/code-ticket";
import { ExpensesPanel } from "@/components/expenses-panel";
import { Avatar, BackLink, Columns, DateBlock, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge, TabPanel, Tabs, roleLabel } from "@/components/ui";
import { data, dataMode } from "@/lib/data";
import { daysBetween, formatDayMonth, formatTime, parseISODate, relativeDays, todayIST } from "@/lib/dates";
import { onMockChange } from "@/lib/data/mock";
import { useSyncScope } from "@/lib/offline-outbox";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import { isAdminRole, type Celebration, type CelebrationDecision, type Member, type Room, type Session, type UpiAccount } from "@/lib/types";
import { CakeIcon, ChevronIcon } from "@/components/icons";

export function ManageView() {
  return <AuthGate>{(s) => <ManageLoader session={s} />}</AuthGate>;
}

function ManageLoader({ session }: { session: Session }) {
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
        <BackLink href={`/rooms/${id}`}>Room</BackLink>
        <OfflineDetails onRetry={room.reload} />
      </Page>
    );
  }
  if (!room.data || room.data.myStatus !== "approved" || !isAdminRole(room.data.myRole)) {
    return (
      <Page>
        <EmptyState
          title="Moderators only"
          action={
            <Link href={`/rooms/${id}`} className="btn">
              Back to the room
            </Link>
          }
        >
          This dashboard is for the room&apos;s moderator and co-moderators.
        </EmptyState>
      </Page>
    );
  }
  return <Manage room={room.data} session={session} />;
}

type AdminTab = "overview" | "birthdays" | "expenses" | "members" | "settings";
const TABS: AdminTab[] = ["overview", "birthdays", "expenses", "members", "settings"];

function Manage({ room, session }: { room: Room; session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const initial = params.get("tab") as AdminTab | null;
  const [tab, setTabState] = useState<AdminTab>(initial && TABS.includes(initial) ? initial : "overview");
  const members = useAsync(() => data.listMembers(room.id), [room.id]);
  const birthdays = useAsync(() => data.adminCelebrations(room.id), [room.id]);
  const expenses = useAsync(() => data.listExpenses(room.id), [room.id, tab]);
  const upis = useAsync(() => data.listUpiAccounts(room.id).catch(() => [] as UpiAccount[]), [room.id, tab]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const isModerator = room.myRole === "moderator";
  const reloadMembers = members.reload;
  const reloadBirthdays = birthdays.reload;
  const reloadUpis = upis.reload;

  function setTab(t: AdminTab) {
    setTabState(t);
    router.replace(`/rooms/${room.id}/manage${t === "overview" ? "" : `?tab=${t}`}`, { scroll: false });
  }

  // New join requests and decisions show up without a refresh.
  useEffect(() => {
    const offNotes = data.onNotification((n) => {
      if (n.roomId !== room.id) return;
      if (n.kind === "join_request") reloadMembers();
      if (n.kind === "decision_needed") reloadBirthdays();
    });
    const offMock =
      dataMode === "mock"
        ? onMockChange(() => {
            reloadMembers();
            reloadBirthdays();
            reloadUpis();
          })
        : () => {};
    return () => {
      offNotes();
      offMock();
    };
  }, [room.id, reloadMembers, reloadBirthdays, reloadUpis]);

  async function act(key: string, fn: () => Promise<void>, done: string, after: () => void = reloadMembers) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      setAnnounce(done);
      after();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  const pending = (members.data ?? []).filter((m) => m.status === "pending");
  const approved = (members.data ?? []).filter((m) => m.status === "approved");
  const unlinkedUpis = (upis.data ?? []).filter((u) => u.ownerUserId === null);
  const cels = birthdays.data ?? [];
  const undecided = cels.filter((c) => c.decision === "pending");
  const splitRequests = (expenses.data ?? []).filter((e) => e.status === "requested");
  const manageSyncing = useSyncScope([`settings:${room.id}`, `members:${room.id}`, `birthdays:${room.id}`]);

  return (
    <Page size="wide">
      <BackLink href={`/rooms/${room.id}`}>Room</BackLink>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span className="pill pill-sun">Admin dashboard · {roleLabel(room.myRole)}</span>
          <h1 className="a-h mt-2 truncate text-[24px] md:text-[34px]" title={room.name}>{room.name}</h1>
        </div>
        <SyncBadge active={manageSyncing} label="Syncing when online" />
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <ErrorNote>{error}</ErrorNote>

      <div className="lg:max-w-2xl">
        <Tabs<AdminTab>
          label="Dashboard sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "birthdays", label: undecided.length ? `Birthdays (${undecided.length})` : "Birthdays" },
            { id: "expenses", label: splitRequests.length ? `Expenses (${splitRequests.length})` : "Expenses" },
            { id: "members", label: pending.length ? `Members (${pending.length})` : "Members" },
            { id: "settings", label: "Settings" },
          ]}
        />
      </div>

      {tab === "overview" && (
        <TabPanel id="overview">
          <Columns
            stickySide={false}
            main={
              <>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:gap-4">
                  <Stat label="Members" value={members.data ? approved.length : "–"} />
                  <Stat label="Join requests" value={members.data ? pending.length : "–"} tone={pending.length ? "pink" : undefined} onClick={() => setTab("members")} />
                  <Stat label="Need a decision" value={birthdays.data ? undecided.length : "–"} tone={undecided.length ? "pink" : undefined} onClick={() => setTab("birthdays")} />
                  <Stat label="Celebrating" value={birthdays.data ? cels.filter((c) => c.decision === "celebrate").length : "–"} tone="mint" onClick={() => setTab("birthdays")} />
                </div>
                {undecided.length > 0 && (
                  <button type="button" onClick={() => setTab("birthdays")} className="card card-danger flex w-full items-center justify-between gap-3 text-left">
                    <span>
                      <b className="block text-plum">
                        {undecided.length === 1 ? `${undecided[0]!.birthdayName.split(" ")[0]}'s birthday needs a decision` : `${undecided.length} birthdays need a decision`}
                      </b>
                      <span className="hint">Nothing goes to the class until you choose Celebrate. Otherwise only a birthday wish goes out.</span>
                    </span>
                    <span aria-hidden="true" className="text-plum">
                      →
                    </span>
                  </button>
                )}
                {splitRequests.length > 0 && (
                  <button type="button" onClick={() => setTab("expenses")} className="card card-danger flex w-full items-center justify-between gap-3 text-left">
                    <span>
                      <b className="block text-plum">{splitRequests.length === 1 ? `Split request: ${splitRequests[0]!.title}` : `${splitRequests.length} split requests`}</b>
                      <span className="hint">Approve them before the class sees them.</span>
                    </span>
                    <span aria-hidden="true" className="text-plum">→</span>
                  </button>
                )}
                <JoinRequests room={room} pending={pending} loading={members.loading} busy={busy} act={act} isModerator={isModerator} />
                {unlinkedUpis.length > 0 && (
                  <UnlinkedUpisCard roomId={room.id} upis={unlinkedUpis} members={approved} meId={session.userId} onLinked={reloadUpis} />
                )}
              </>
            }
            side={
              <>
                {room.code && <CodeTicket code={room.code} roomName={room.name} />}
                <section className="card flex flex-col gap-1.5">
                  <h2 className="label">Reminders</h2>
                  <ReminderSummary room={room} />
                  <Link href={`/rooms/${room.id}/manage/edit`} className="btn-secondary btn-sm mt-1 self-start">
                    Change times
                  </Link>
                </section>
              </>
            }
          />
        </TabPanel>
      )}

      {tab === "birthdays" && (
        <TabPanel id="birthdays">
          <BirthdaysTab room={room} cels={cels} loading={birthdays.loading} busy={busy} act={act} reload={reloadBirthdays} />
        </TabPanel>
      )}

      {tab === "expenses" && (
        <TabPanel id="expenses">
          {members.loading ? <Loading /> : <ExpensesPanel room={room} memberCount={approved.length} meId={session.userId} />}
        </TabPanel>
      )}

      {tab === "members" && (
        <TabPanel id="members">
          <Columns
            stickySide={false}
            main={
              <section aria-labelledby="members-h" className="card">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 id="members-h" className="label">
                      Members
                    </h2>
                    {members.data && <b className="text-plum">{approved.length} approved</b>}
                  </div>
                  {approved
                    .filter((m) => m.role === "co_moderator")
                    .slice(0, 1)
                    .map((m) => (
                      <span key={m.userId} className="pill pill-mint">
                        Co-mod: {m.fullName.split(" ")[0]}
                      </span>
                    ))}
                </div>
                <ul className="dashed-list mt-1">
                  {approved.map((m) => (
                    <MemberRow
                      key={m.userId}
                      m={m}
                      me={session.userId}
                      isModerator={isModerator}
                      busy={busy === m.userId}
                      onRole={(role) => act(m.userId, () => data.setMemberRole(room.id, m.userId, role), `${m.fullName} is now ${roleLabel(role)}`)}
                      onRemove={() => act(m.userId, () => data.removeMember(room.id, m.userId), `${m.fullName} removed`)}
                      onBirthday={(b) =>
                        act(m.userId, () => data.setMemberBirthday(room.id, m.userId, b), b ? "Birthday saved" : "Birthday reset", () => {
                          reloadMembers();
                          reloadBirthdays();
                        })
                      }
                      onStart={() =>
                        act(m.userId, () => data.startBirthday(room.id, m.userId), `${m.fullName.split(" ")[0]}'s birthday started`, () => {
                          reloadMembers();
                          reloadBirthdays();
                        })
                      }
                    />
                  ))}
                </ul>
              </section>
            }
            side={<JoinRequests room={room} pending={pending} loading={members.loading} busy={busy} act={act} isModerator={isModerator} />}
          />
        </TabPanel>
      )}

      {tab === "settings" && (
        <TabPanel id="settings">
          <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
            <SettingsLink href={`/rooms/${room.id}/manage/edit`} title="Room settings" body="Name, college, amount, reminder times, approval and birthday wish." />
            <SettingsLink href={`/rooms/${room.id}/manage/extras#upis`} title="UPI IDs" body="Add, edit, pause or delete the UPI IDs that collect money." />
            <SettingsLink href={`/rooms/${room.id}/manage/extras#plate`} title="Room plate" body="Pick how this room looks on everyone's home screen." />
            {isModerator && (
              <SettingsLink href={`/rooms/${room.id}/manage/extras#comods`} title="Co-moderators" body="Choose who helps run the room, and who decides on your birthday." />
            )}
            {isModerator && <SettingsLink href={`/rooms/${room.id}/manage/extras#danger`} title="Delete room" body="Remove the room and everything in it for good." danger />}
          </div>
          <RoomCodeCard room={room} />
          <section className="card flex flex-col gap-1.5 lg:max-w-xl">
            <h2 className="label">Current reminders</h2>
            <ReminderSummary room={room} />
          </section>
        </TabPanel>
      )}
    </Page>
  );
}

function Stat({ label, value, tone, onClick }: { label: string; value: number | string; tone?: "pink" | "mint"; onClick?: () => void }) {
  const ring = tone === "pink" ? "border-accent" : tone === "mint" ? "border-mint" : "border-line";
  const body = (
    <>
      <span className="label">{label}</span>
      <b className={`block font-display text-3xl ${tone === "pink" ? "text-accent" : "text-plum"}`}>{value}</b>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={`card w-full text-left ${ring}`}>
      {body}
    </button>
  ) : (
    <div className={`card ${ring}`}>{body}</div>
  );
}

function SettingsLink({ href, title, body, danger = false }: { href: string; title: string; body: string; danger?: boolean }) {
  return (
    <Link href={href} className={`card flex items-start justify-between gap-3 ${danger ? "card-danger" : ""}`}>
      <span>
        <b className={`block ${danger ? "text-danger" : "text-plum"}`}>{title}</b>
        <span className="hint">{body}</span>
      </span>
      <ChevronIcon className="mt-1 text-plum" />
    </Link>
  );
}

/** Room code lives right in Settings (no popup): ticket + make-a-new-code. */
function RoomCodeCard({ room }: { room: Room }) {
  const [code, setCode] = useState(room.code ?? "");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function newCode() {
    setBusy(true);
    setError(null);
    try {
      setCode(await data.regenerateCode(room.id));
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't make a new code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="room-code" className="card card-danger flex flex-col gap-2 lg:max-w-xl">
      <h2 id="room-code" className="label !text-danger">
        Room code
      </h2>
      <p className="text-[13px]">Make a new code if the old one leaked. Members already in stay in.</p>
      {code && <CodeTicket code={code} roomName={room.name} />}
      {confirm ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-bold">The old code stops working right away. Make a new one?</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void newCode()}>
              {busy ? "Making…" : "Make a new code"}
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-secondary btn-sm self-start" onClick={() => setConfirm(true)}>
          Make a new code
        </button>
      )}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

function ReminderSummary({ room }: { room: Room }) {
  const rows: [string, boolean, string][] = [
    ["A week before", room.remindWeekBefore, room.remindWeekBeforeAt],
    ["The day before", room.remindDayBefore, room.remindDayBeforeAt],
    ["On the day", room.remindOnDay, room.remindOnDayAt],
  ];
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {rows.map(([label, on, time]) => (
        <li key={label} className="flex justify-between gap-2">
          <span>{label}</span>
          <span className={on ? "font-bold text-plum" : "text-muted"}>{on ? formatTime(time) : "Off"}</span>
        </li>
      ))}
      <li className="flex justify-between gap-2">
        <span>Approval</span>
        <span className="font-bold text-plum">{room.autoCelebrate ? "Automatic" : "Admin approves each"}</span>
      </li>
      <li className="flex justify-between gap-2">
        <span>Birthday wish</span>
        <span className={room.sendBirthdayWish ? "font-bold text-plum" : "text-muted"}>{room.sendBirthdayWish ? "On" : "Off"}</span>
      </li>
    </ul>
  );
}

type Act = (key: string, fn: () => Promise<void>, done: string, after?: () => void) => Promise<void>;

function JoinRequests({ room, pending, loading, busy, act, isModerator }: { room: Room; pending: Member[]; loading: boolean; busy: string | null; act: Act; isModerator: boolean }) {
  return (
    <section aria-labelledby="requests" className="card">
      <div className="flex items-center justify-between">
        <h2 id="requests" className="label">
          Join requests
        </h2>
        {pending.length > 0 && <span className="pill pill-pink">{pending.length} new</span>}
      </div>
      {loading ? (
        <Loading />
      ) : pending.length === 0 ? (
        <p className="a-sub mt-2">No one waiting. Share the code to get your class in.</p>
      ) : (
        <ul className="dashed-list">
          {pending.map((m) => (
            <JoinRequestRow key={m.userId} m={m} busy={busy} isModerator={isModerator} onDecide={(approve) => act(m.userId, () => data.decideRequest(room.id, m.userId, approve), `${m.fullName} ${approve ? "let in" : "declined"}`)} onBlock={(userId) => act(userId, () => data.blockUser(room.id, userId), `${m.fullName} blocked`)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function JoinRequestRow({ m, busy, isModerator, onDecide, onBlock }: { m: Member; busy: string | null; isModerator: boolean; onDecide: (approve: boolean) => void; onBlock: (userId: string) => void }) {
  const syncing = useSyncScope(`member:${m.userId}`);
  const blocked = m.requestBlocked;
  const source = m.requestSource === "link" ? "from a link" : m.requestSource === "code" ? "via code" : null;
  return (
    <li className={`pop-in grid grid-cols-[36px_1fr_auto_auto] items-center gap-2.5 py-2.5 ${syncing ? "sync-pending" : ""}`}>
      <Avatar name={m.fullName} url={m.avatarUrl} bannerTheme={m.bannerTheme} />
      <div className="min-w-0 text-sm font-bold text-ink">
        <span className="block truncate">{m.fullName}</span>
        <small className="block text-xs font-normal text-muted">
          @{m.username} · {formatDayMonth(m.birthMonth, m.birthDay)}{source && <span> · {source}</span>}
        </small>
        {m.requestMessage && <span className="block text-xs text-muted truncate">“{m.requestMessage}”</span>}
      </div>
      <div className="flex gap-1">
        {blocked ? (
          <span className="pill pill-sun text-[11px]">Blocked</span>
        ) : (
          <>
            <button type="button" className="btn-ok btn-sm" disabled={busy !== null} onClick={() => onDecide(true)}>
              Let in
            </button>
            <button type="button" className="btn-secondary btn-sm" aria-label={`Decline ${m.fullName}`} disabled={busy !== null} onClick={() => onDecide(false)}>
              ✕
            </button>
            {isModerator && (
              <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" aria-label={`Block ${m.fullName}`} disabled={busy !== null} onClick={() => onBlock(m.userId)}>
                Block
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

const DECISION_PILL: Record<CelebrationDecision, { label: string; cls: string }> = {
  pending: { label: "Needs a decision", cls: "pill-pink" },
  celebrate: { label: "Celebrating", cls: "pill-mint" },
  wish_only: { label: "Wish only", cls: "pill-sun" },
};

function decisionNote(c: Celebration, room: Room): string {
  const first = c.birthdayName.split(" ")[0];
  if (c.decision === "celebrate") {
    return `The class gets secret reminders and can chip in.${room.sendBirthdayWish ? ` ${first} gets a birthday wish on the day.` : ""}`;
  }
  if (c.decision === "wish_only") {
    return `No reminders or collection. On the day the class is nudged to wish ${first}${room.sendBirthdayWish ? `, and ${first} gets a wish from the room` : ""}.`;
  }
  return "Nothing goes to the class yet. If no one decides, it becomes a wish only on the day.";
}

function BirthdaysTab({ room, cels, loading, busy, act, reload }: { room: Room; cels: Celebration[]; loading: boolean; busy: string | null; act: Act; reload: () => void }) {
  const router = useRouter();
  const today = todayIST();
  if (loading) return <Loading />;
  return (
    <Columns
      stickySide={false}
      main={
        cels.length === 0 ? (
          <EmptyState title="No birthdays in the next 30 days">They show up here a month ahead so you can decide early.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {cels.map((c) => {
              const planHref = `/rooms/${room.id}/manage/celebrations/${c.id}`;
              const decide = (d: CelebrationDecision, msg: string) =>
                act(c.id, () => data.setCelebrationDecision(c.id, d), msg, d === "celebrate" ? () => router.push(planHref) : reload);
              return <BirthdayDecisionCard key={c.id} room={room} c={c} today={today} busy={busy} planHref={planHref} decide={decide} />;
            })}
          </ul>
        )
      }
      side={
        <section className="card flex flex-col gap-2 text-[13px]">
          <h2 className="label">How approval works</h2>
          <p>
            <b className="text-plum">Celebrate</b> sends the secret reminders at your times and opens the surprise page and UPI collection.
          </p>
          <p>
            <b className="text-plum">Just wish</b> sends no reminders and collects nothing. On the day the class is nudged to wish them.
          </p>
          <p>
            <b className="text-plum">Not decided</b> works like Just wish on the day. You can change your mind any time before.
          </p>
          <p className="hint">The birthday person never sees this page or the decision. On your own birthday, your co-moderators decide.</p>
          <Link href={`/rooms/${room.id}/manage/edit`} className="btn-secondary btn-sm mt-1 self-start">
            Reminder times and auto-approve
          </Link>
        </section>
      }
    />
  );
}

function BirthdayDecisionCard({
  room,
  c,
  today,
  busy,
  planHref,
  decide,
}: {
  room: Room;
  c: Celebration;
  today: string;
  busy: string | null;
  planHref: string;
  decide: (d: CelebrationDecision, msg: string) => void;
}) {
  const { month, day } = parseISODate(c.date);
  const first = c.birthdayName.split(" ")[0];
  const pill = DECISION_PILL[c.decision];
  const syncing = useSyncScope(`celebration:${c.id}`);
  return (
    <li className={`card flex flex-col gap-3 ${c.decision === "pending" ? "border-accent" : ""} ${syncing ? "sync-pending" : ""}`}>
      <div className="grid grid-cols-[44px_1fr_auto] items-center gap-2.5">
        <DateBlock month={month} day={day} />
        <div className="min-w-0">
          <b className="block truncate text-plum">{c.birthdayName}</b>
          <span className="hint">{relativeDays(daysBetween(today, c.date))}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <SyncBadge active={syncing} label="Syncing" />
          <span className={`pill ${pill.cls}`}>{pill.label}</span>
        </div>
      </div>
      <p className="text-[13px] text-muted">{decisionNote(c, room)}</p>
      <div className="flex flex-wrap gap-2">
        {c.decision !== "celebrate" && (
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => decide("celebrate", `Celebrating ${first}'s birthday`)}>
            Celebrate
          </button>
        )}
        {c.decision !== "wish_only" && (
          <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => decide("wish_only", `${first}: wish only`)}>
            Just wish
          </button>
        )}
        {c.decision !== "pending" && (
          <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => decide("pending", `${first}: decision cleared`)}>
            Undo decision
          </button>
        )}
        <Link href={planHref} className="btn-secondary btn-sm">
          Plan, total &amp; vote →
        </Link>
      </div>
    </li>
  );
}

function MemberRow({
  m,
  me,
  isModerator,
  busy,
  onRole,
  onRemove,
  onBirthday,
  onStart,
}: {
  m: Member;
  me: string;
  isModerator: boolean;
  busy: boolean;
  onRole: (r: "co_moderator" | "member") => void;
  onRemove: () => void;
  onBirthday: (b: { month: number; day: number } | null) => void;
  onStart: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  // Admins can fix anyone's birthday in this room except their own (it's a surprise).
  const canBirthday = m.userId !== me;
  const canRemove = m.userId !== me && m.role !== "moderator" && (m.role === "member" || isModerator);
  const canRole = isModerator && m.userId !== me && m.role !== "moderator";
  const syncing = useSyncScope(`member:${m.userId}`);

  return (
    <li className={`py-2.5 ${syncing ? "sync-pending" : ""}`}>
      <div className="grid grid-cols-[36px_1fr_auto] items-center gap-2.5">
        <Avatar name={m.fullName} url={m.avatarUrl} bannerTheme={m.bannerTheme} />
        <div className="min-w-0 text-sm font-bold text-ink">
          <span className="block truncate">
            {m.fullName}
            {m.userId === me && " (you)"}
          </span>
          <small className="block truncate text-xs font-normal text-muted">
            <CakeIcon /> {formatDayMonth(m.birthMonth, m.birthDay)}
            {m.birthdayEdited && (
              <span title="Edited by an admin">
                {" "}✎<span className="sr-only"> edited</span>
              </span>
            )}{" "}
            · @{m.username} · {roleLabel(m.role)}
          </small>
        </div>
        <div className="flex gap-1">
          {canBirthday && (
            <button
              type="button"
              className={`btn-secondary btn-sm ${editing ? "!border-plum" : ""}`}
              aria-expanded={editing}
              aria-label={`Birthday for ${m.fullName}`}
              onClick={() => setEditing((v) => !v)}
            >
              <CakeIcon className="text-lg" />
            </button>
          )}
          {canRole && (
            <>
              <label htmlFor={`role-${m.userId}`} className="sr-only">Role for {m.fullName}</label>
              <select
                id={`role-${m.userId}`}
                className="field !min-h-10 !w-auto !py-1.5 !pl-2 !pr-7 text-[13px] font-bold text-plum"
                value={m.role}
                disabled={busy}
                onChange={(e) => onRole(e.target.value as "co_moderator" | "member")}
              >
                <option value="member">Member</option>
                <option value="co_moderator">Co-mod</option>
              </select>
            </>
          )}
          {canRemove && !confirm && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirm(true)} aria-label={`Remove ${m.fullName}`}>
              ✕
            </button>
          )}
        </div>
      </div>
      {editing && canBirthday && (
        <BirthdayEditor
          m={m}
          busy={busy}
          onSave={(b) => {
            setEditing(false);
            onBirthday(b);
          }}
          onStart={() => {
            setEditing(false);
            onStart();
          }}
        />
      )}
      {confirm && (
        <div className="card card-danger mt-2 flex flex-wrap items-center gap-2">
          <span className="flex-1 text-[13px] font-bold">Remove {m.fullName} from the room?</span>
          <button type="button" className="btn-secondary btn-sm !border-danger !text-danger" disabled={busy} onClick={onRemove}>
            Remove
          </button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirm(false)}>
            Cancel
          </button>
        </div>
      )}
    </li>
  );
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Day + month picker (no year) and "start today", for a member's birthday in this room. */
function BirthdayEditor({
  m,
  busy,
  onSave,
  onStart,
}: {
  m: Member;
  busy: boolean;
  onSave: (b: { month: number; day: number } | null) => void;
  onStart: () => void;
}) {
  const [month, setMonth] = useState(m.birthMonth);
  const [day, setDay] = useState(m.birthDay);
  const [confirmStart, setConfirmStart] = useState(false);
  const daysInMonth = new Date(Date.UTC(2000, month, 0)).getUTCDate(); // 2000 is a leap year: 29 Feb is allowed
  const first = m.fullName.split(" ")[0];
  const changed = month !== m.birthMonth || day !== m.birthDay;

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-[var(--radius-md)] bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`bday-d-${m.userId}`} className="sr-only">Day</label>
        <select
          id={`bday-d-${m.userId}`}
          className="field !min-h-10 !w-auto !py-1.5 !pl-2 !pr-7 text-[13px] font-bold text-plum"
          value={day}
          disabled={busy}
          onChange={(e) => setDay(Number(e.target.value))}
        >
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <label htmlFor={`bday-m-${m.userId}`} className="sr-only">Month</label>
        <select
          id={`bday-m-${m.userId}`}
          className="field !min-h-10 !w-auto !py-1.5 !pl-2 !pr-7 text-[13px] font-bold text-plum"
          value={month}
          disabled={busy}
          onChange={(e) => {
            const next = Number(e.target.value);
            setMonth(next);
            setDay((d) => Math.min(d, new Date(Date.UTC(2000, next, 0)).getUTCDate()));
          }}
        >
          {MONTH_NAMES.map((name, i) => (
            <option key={name} value={i + 1}>{name}</option>
          ))}
        </select>
        <button type="button" className="btn btn-sm" disabled={busy || !changed} onClick={() => onSave({ month, day })}>
          Save
        </button>
        {m.birthdayEdited && (
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => onSave(null)}>
            Reset
          </button>
        )}
      </div>
      {!confirmStart ? (
        <button type="button" className="btn-secondary btn-sm self-start" disabled={busy} onClick={() => setConfirmStart(true)}>
          Start birthday today
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-[13px] font-bold">Start {first}&apos;s birthday today?</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => {
              setConfirmStart(false);
              onStart();
            }}
          >
            Start
          </button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmStart(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/** Link UPI IDs that were added as "Someone else (link them later)" to a room member. */
function UnlinkedUpisCard({
  roomId,
  upis,
  members,
  meId,
  onLinked,
}: {
  roomId: string;
  upis: UpiAccount[];
  members: Member[];
  meId: string;
  onLinked: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function link(u: UpiAccount) {
    const ownerUserId = choices[u.id];
    if (!ownerUserId) return;
    setSavingId(u.id);
    setError(null);
    try {
      await data.updateUpiAccount(roomId, u.id, { ownerUserId });
      onLinked();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't link that UPI ID.");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section aria-labelledby="unlinked-upis-h" className="card">
      <div className="flex items-center justify-between gap-2">
        <h2 id="unlinked-upis-h" className="label">
          Unlinked UPI IDs ({upis.length})
        </h2>
        <Link href={`/rooms/${roomId}/manage/extras#upis`} className="text-xs font-bold text-plum">
          Edit all
        </Link>
      </div>
      <p className="hint mt-0.5">Link each UPI ID to its owner once they join so it&apos;s skipped on their own birthday.</p>
      <ErrorNote>{error}</ErrorNote>
      <ul className="dashed-list mt-1">
        {upis.map((u) => {
          const picked = choices[u.id] ?? "";
          return (
            <li key={u.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <b className="block truncate text-sm text-plum">{u.upiId}</b>
                <span className="hint">{u.payeeName}</span>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor={`link-upi-${u.id}`} className="sr-only">
                  Owner for {u.upiId}
                </label>
                <select
                  id={`link-upi-${u.id}`}
                  className="field !min-h-10 !py-1.5 text-[13px]"
                  value={picked}
                  disabled={savingId === u.id}
                  onChange={(e) => setChoices((c) => ({ ...c, [u.id]: e.target.value }))}
                >
                  <option value="">Pick a member…</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.userId === meId ? `Me (${m.fullName})` : m.fullName}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-sm" disabled={!picked || savingId === u.id} onClick={() => link(u)}>
                  {savingId === u.id ? "Linking…" : "Link"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
