"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { GiftArt } from "@/components/gift";
import { PaymentSheet } from "@/components/payment-sheet";
import { PayStatus } from "@/components/pay-status";
import { PayersList } from "@/components/payers-list";
import { WallTile } from "@/components/wall-tile";
import { PollCard } from "@/components/poll-card";
import { BackLink, Columns, Countdown, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge } from "@/components/ui";
import { data } from "@/lib/data";
import { burstFrom, celebrate } from "@/lib/confetti";
import { daysBetween, formatISODayMonth, relativeDays, todayIST } from "@/lib/dates";
import { useSyncScope } from "@/lib/offline-outbox";
import { checkContribution } from "@/lib/split";
import { formatRupees } from "@/lib/upi";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import { isAdminRole, type Celebration, type Room, type Session, type Surprise } from "@/lib/types";

export function SurpriseView() {
  return <AuthGate>{(s) => <SurpriseLoader session={s} />}</AuthGate>;
}

function SurpriseLoader({ session }: { session: Session }) {
  const { id, celebrationId } = useRoomRouteParams();
  const room = useAsync(() => data.getRoom(id), [id, session.userId]);
  const cel = useAsync(() => data.getCelebration(celebrationId), [celebrationId, session.userId]);

  if (room.loading || cel.loading)
    return (
      <Page>
        <Loading />
      </Page>
    );
  if ((room.error && !room.data) || (cel.error && !cel.data)) {
    return (
      <Page>
        <BackLink href={`/rooms/${id}`}>Room</BackLink>
        <OfflineDetails
          onRetry={() => {
            room.reload();
            cel.reload();
          }}
        />
      </Page>
    );
  }
  // The birthday person (and anyone outside the room) gets the same plain page: nothing to give it away.
  if (!room.data || room.data.myStatus !== "approved" || !cel.data || cel.data.roomId !== id) {
    return (
      <Page>
        <EmptyState
          title="Nothing here"
          action={
            <Link href={room.data ? `/rooms/${id}` : "/rooms"} className="btn w-full">
              Back to the room
            </Link>
          }
        >
          This page doesn&apos;t exist or has moved.
        </EmptyState>
      </Page>
    );
  }
  if (cel.data.decision === "wish_only") {
    // Wish only: board + Instants, no payment and no voting.
    const first = cel.data.birthdayName.split(" ")[0];
    return (
      <Page>
        <BackLink href={`/rooms/${id}`}>Room</BackLink>
        <div>
          <h1 className="a-h">{first}&apos;s wish wall</h1>
          <p className="a-sub">Wish only — add a note or photo. No collection, no vote. Don&apos;t tell {first}.</p>
        </div>
        <Countdown date={cel.data.date} />
        <WallTile href={`/rooms/${id}/wall/${cel.data.id}`} firstName={first} />
      </Page>
    );
  }
  if (cel.data.decision !== "celebrate") {
    const first = cel.data.birthdayName.split(" ")[0];
    return (
      <Page>
        <EmptyState
          title={`${first}'s birthday isn't approved yet`}
          action={
            <Link href={`/rooms/${id}/manage?tab=birthdays`} className="btn w-full">
              Decide in the dashboard
            </Link>
          }
        >
          Nothing goes out until an admin chooses Celebrate or Just wish.
        </EmptyState>
      </Page>
    );
  }
  return <SurpriseFlow room={room.data} celebration={cel.data} onChanged={cel.reload} />;
}

const UNWRAP_KEY = (id: string) => `bdap-unwrapped-${id}`;

function SurpriseFlow({ room, celebration, onChanged }: { room: Room; celebration: Celebration; onChanged?: () => void }) {
  const first = celebration.birthdayName.split(" ")[0]!;
  const router = useRouter();
  const [taps, setTaps] = useState(0);
  const [surprise, setSurprise] = useState<Surprise | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyOpened, setAlreadyOpened] = useState(false);
  const [amount, setAmount] = useState<number | null>(null);
  const [myPaid, setMyPaid] = useState<MyPayment>({ paidAt: null, claimedAt: null, rejectedAt: null });
  const [justUnwrapped, setJustUnwrapped] = useState(false);
  const [poolTick, setPoolTick] = useState(0);
  const routedToWall = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  }, []);

  function receive(s: Surprise) {
    setAmount(s.myAmount ?? s.splitAmount ?? (s.amountMode === "suggested" ? s.amount : null));
    setMyPaid({ paidAt: s.myPaidAt, claimedAt: s.myClaimedAt, rejectedAt: s.myRejectedAt });
    setSurprise(s);
  }
  const giftRef = useRef<HTMLButtonElement>(null);
  const isAdmin = isAdminRole(room.myRole);
  const isRep = isAdminRole(room.myRole);
  const days = daysBetween(todayIST(), celebration.date);
  const paySyncing = useSyncScope(`pay:${celebration.id}`);

  useEffect(() => {
    let saved = false;
    try {
      saved = localStorage.getItem(UNWRAP_KEY(celebration.id)) === "1";
    } catch {
      /* private mode */
    }
    if (!saved) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAlreadyOpened(true);
    data
      .openSurprise(celebration.id)
      .then(receive)
      .catch((e: Error) => setError(e.message));
  }, [celebration.id]);

  async function tapGift() {
    if (opening || surprise) return;
    const next = taps + 1;
    setTaps(next);
    try {
      navigator.vibrate?.(next === 1 ? 15 : next === 2 ? [25, 40, 25] : [40, 60, 90]);
    } catch {
      // Haptics are a bonus; never block the unwrap.
    }
    if (next === 2) burstFrom(giftRef.current, 35);
    if (next < 3) return;
    // Sync the big burst with the lid popping off.
    timersRef.current.push(setTimeout(() => burstFrom(giftRef.current, 170), 120));
    setOpening(true);
    try {
      const s = await data.openSurprise(celebration.id);
      try {
        localStorage.setItem(UNWRAP_KEY(celebration.id), "1");
      } catch {
        // Private mode / quota full: never block unwrapping.
      }
      // Keep `opening` true until the reveal completes so rapid taps don't re-fire.
      timersRef.current.push(
        setTimeout(() => {
          receive(s);
          setJustUnwrapped(true);
          setOpening(false);
        }, 600),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open the surprise.");
      setTaps(0);
      setOpening(false);
    }
  }

  return (
    <Page size="wide">
      <BackLink href={`/rooms/${room.id}`}>Room</BackLink>
      <Columns
        stickySide={!isAdmin}
        main={
          <>
            <span className="pill pill-pink self-start">Top secret · {first} can&apos;t see this</span>
            <h1 className="a-h">
              A gift for <span className="hl">{first}</span>
            </h1>
            <p className="a-sub -mt-2">
              {formatISODayMonth(celebration.date)} · {relativeDays(days)}
            </p>
            <WallTile href={`/rooms/${room.id}/wall/${celebration.id}`} firstName={first} />
            {days > 0 && <Countdown date={celebration.date} />}
            {(celebration.purpose || celebration.plan || celebration.splitAmount) && (
              <section aria-label="The plan" className="card flex flex-col gap-1.5 text-sm">
                {celebration.purpose && (
                  <p>
                    <span className="label inline">What for · </span>
                    <b className="text-plum">{celebration.purpose}</b>
                  </p>
                )}
                {celebration.totalExpense && celebration.splitAmount && (
                  <p>
                    <span className="label inline">Total · </span>
                    <b className="text-plum">{formatRupees(celebration.totalExpense)}</b>, split equally:{" "}
                    <b className="text-plum">{formatRupees(celebration.splitAmount)} each</b>
                  </p>
                )}
                {celebration.plan && (
                  <p>
                    <span className="label inline">The plan · </span>
                    {celebration.plan}
                  </p>
                )}
              </section>
            )}
            <div className={`flex flex-col gap-3 md:mx-auto md:w-full md:max-w-md lg:mx-0 ${paySyncing ? "sync-pending" : ""}`}>
              <SyncBadge active={paySyncing} label="Sending payment status when online" />
              {!surprise ? (
                alreadyOpened && !error ? (
                  <Loading label="Opening your surprise" />
                ) : error ? (
                  <OfflineDetails
                    title="Turn on internet to get details"
                    onRetry={() => {
                      setError(null);
                      setOpening(true);
                      data
                        .openSurprise(celebration.id)
                        .then(receive)
                        .catch((e: Error) => setError(e.message))
                        .finally(() => setOpening(false));
                    }}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2.5">
                    <button
                      ref={giftRef}
                      type="button"
                      onClick={tapGift}
                      disabled={opening}
                      aria-label={`Tap the gift to unwrap it, ${Math.max(0, 3 - taps)} taps left`}
                      className="rounded-lg"
                    >
                      <GiftArt size={170} stage={taps} />
                    </button>
                    <div className="flex items-center gap-2" aria-hidden="true">
                      {[1, 2, 3].map((n) => (
                        <span key={n} className={`gift-dot ${taps >= n ? "gift-dot--on" : ""}`} />
                      ))}
                    </div>
                    <p className="text-center text-[13px] font-semibold text-muted" aria-live="polite">
                      {taps === 0
                        ? "Tap the gift 3 times to unwrap 🎁"
                        : taps === 1
                          ? "It rattled! Two more taps…"
                          : taps === 2
                            ? "Something's glowing — one more!"
                            : "Ta-da! Unwrapping… ✨"}
                    </p>
                    <ErrorNote>{error}</ErrorNote>
                  </div>
                )
              ) : (
                <div className={justUnwrapped ? "gift-reveal" : undefined}>
                <PayArea
                  surprise={surprise}
                  firstName={first}
                  amount={amount}
                  onAmount={setAmount}
                  myPaid={myPaid}
                  autoOpen={justUnwrapped}
                  onClaim={async (paid) => {
                    const problem = paid && surprise.splitAmount != null ? checkContribution(amount ?? surprise.splitAmount, surprise.splitAmount) : null;
                    if (problem) throw new Error(problem);
                    await data.markPaid(
                      surprise.celebrationId,
                      paid,
                      surprise.splitAmount != null ? amount ?? surprise.splitAmount : surprise.amountMode === "fixed" ? null : amount,
                    );
                    setMyPaid({ paidAt: null, claimedAt: paid ? new Date().toISOString() : null, rejectedAt: null });
                    if (paid) {
                      celebrate();
                      // Let the "Sent for approval" tick land, then head to the wall to leave a note.
                      if (!routedToWall.current) {
                        routedToWall.current = true;
                        timersRef.current.push(
                          setTimeout(() => router.push(`/rooms/${room.id}/wall/${celebration.id}?paid=1`), 1800),
                        );
                      }
                    }
                    setPoolTick((t) => t + 1);
                  }}
                />
                </div>
              )}
            </div>
            <PollCard celebrationId={celebration.id} canManage={isAdmin && celebration.date >= todayIST()} onChanged={onChanged} />
          </>
        }
        side={<PoolCard celebrationId={celebration.id} isRep={isRep} surprise={surprise} tick={poolTick} />}
      />
    </Page>
  );
}

type MyPayment = { paidAt: string | null; claimedAt: string | null; rejectedAt: string | null };

/** Where the gift was: your payment's status, and the UPI checkout sheet. */
function PayArea({
  surprise,
  firstName,
  amount,
  onAmount,
  myPaid,
  autoOpen,
  onClaim,
}: {
  surprise: Surprise;
  firstName: string;
  amount: number | null;
  onAmount: (v: number | null) => void;
  myPaid: MyPayment;
  autoOpen: boolean;
  onClaim: (paid: boolean) => Promise<void>;
}) {
  const settled = Boolean(myPaid.paidAt || myPaid.claimedAt);
  const [sheet, setSheet] = useState(autoOpen && !settled);
  const closeSheet = useCallback(() => setSheet(false), []);

  if (!surprise.upi) {
    return (
      <div className="card text-center">
        <b className="text-plum">No UPI ID to pay yet</b>
        <p className="a-sub">The moderators haven&apos;t added a UPI ID that can take money for {firstName}. Check back soon.</p>
      </div>
    );
  }

  const split = surprise.splitAmount;
  const payAmount = split != null ? amount ?? split : surprise.amountMode === "fixed" ? surprise.amount : amount;

  return (
    <>
      <PayStatus
        paidAt={myPaid.paidAt}
        claimedAt={myPaid.claimedAt}
        rejectedAt={myPaid.rejectedAt}
        amount={payAmount}
        onPay={() => setSheet(true)}
        onUndo={() => onClaim(false)}
        onContact={() => data.contactAdmins({ celebrationId: surprise.celebrationId })}
      />
      <PaymentSheet
        open={sheet}
        onClose={closeSheet}
        payee={{ name: surprise.upi.payeeName, upiId: surprise.upi.upiId }}
        purpose={`Your share for ${firstName}'s birthday`}
        note={`${firstName} birthday`}
        amount={payAmount}
        minAmount={split}
        editable={split != null || surprise.amountMode !== "fixed"}
        onAmount={onAmount}
        onPaid={() => onClaim(true)}
      />
    </>
  );
}

function PoolCard({ celebrationId, isRep, surprise, tick }: { celebrationId: string; isRep: boolean; surprise: Surprise | null; tick: number }) {
  const pool = useAsync(() => data.getPool(celebrationId), [celebrationId, tick]);
  const payers = useAsync(() => (isRep ? data.getPayers(celebrationId) : Promise.resolve([])), [celebrationId, isRep, tick]);
  const reloadPool = pool.reload;
  const reloadPayers = payers.reload;

  useEffect(
    () =>
      data.onPoolChange(celebrationId, () => {
        reloadPool();
        reloadPayers();
      }),
    [celebrationId, reloadPool, reloadPayers],
  );

  const p = pool.data;
  if (!p) return null;
  const pct = p.eligibleCount ? Math.round((p.paidCount / p.eligibleCount) * 100) : 0;

  return (
    <>
      <section aria-labelledby="pool" className="card flex flex-col gap-2">
        <div className="flex justify-between gap-2 text-[13px]">
          <h2 id="pool" className="font-sans text-[13px] font-bold text-ink">
            Class pool
          </h2>
          <span>
            {p.paidCount} of {p.eligibleCount} chipped in · {formatRupees(p.totalAmount)}
          </span>
        </div>
        <div
          className="h-2.5 overflow-hidden rounded-full bg-surface-2"
          role="progressbar"
          aria-valuenow={p.paidCount}
          aria-valuemin={0}
          aria-valuemax={p.eligibleCount}
          aria-label="People who chipped in"
        >
          <i className="block h-full rounded-full bg-mint transition-transform duration-500" style={{ transform: `translateX(${pct - 100}%)` }} />
        </div>
      </section>

      {isRep && payers.data && payers.data.length > 0 && (
        <PayersList
          payers={payers.data}
          split={surprise?.splitAmount ?? null}
          title="Who paid (admins only)"
          onRecord={async (userId, paid) => {
            await data.recordCelebrationPayment(celebrationId, userId, paid);
            reloadPayers();
            reloadPool();
          }}
        />
      )}
    </>
  );
}
