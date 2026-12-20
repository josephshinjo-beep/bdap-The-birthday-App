"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { BdayWallPreview, BdayWallViewer } from "@/components/bday-wall";
import { SharePoster } from "@/components/share-poster";
import { BackLink, EmptyState, ErrorNote, Loading, OfflineDetails, Page, SyncBadge } from "@/components/ui";
import { clampStackIndex, estimateBoardNoteHeightPx, layoutBoardNotes } from "@/lib/bday-wall";
import { data } from "@/lib/data";
import { celebrate } from "@/lib/confetti";
import { formatISODayMonth } from "@/lib/dates";
import { compressImage } from "@/lib/image";
import { useSyncScope } from "@/lib/offline-outbox";
import { drawStoryCard, shareStoryCard, type CardTheme } from "@/lib/share-card";
import { useAsync } from "@/lib/use-async";
import { useRoomRouteParams } from "@/lib/use-route-params";
import type { Session, WallInfo, Wish, WishColor } from "@/lib/types";
import { LockIcon, ShareIcon } from "@/components/icons";

export function WallView() {
  return <AuthGate>{(s) => <WallLoader session={s} />}</AuthGate>;
}

function WallLoader({ session }: { session: Session }) {
  const { id, celebrationId } = useRoomRouteParams();
  const wall = useAsync(() => data.getWall(celebrationId), [celebrationId, session.userId]);
  if (wall.loading) return <Page><Loading /></Page>;
  if (wall.error && !wall.data) {
    return (
      <Page>
        <BackLink href={`/rooms/${id}`}>Room</BackLink>
        <OfflineDetails onRetry={wall.reload} />
      </Page>
    );
  }
  if (!wall.data) {
    // Also what the birthday person sees before the day: nothing to give the surprise away.
    return (
      <Page>
        <EmptyState title="Nothing here" action={<Link href="/rooms" className="btn w-full">Go to my rooms</Link>}>
          This page doesn&apos;t exist or has moved.
        </EmptyState>
      </Page>
    );
  }
  return <Wall info={wall.data.info} initialWishes={wall.data.wishes} reload={wall.reload} />;
}

const COLORS: { id: WishColor; label: string; bg: string }[] = [
  { id: "sun", label: "Yellow", bg: "#fff1b8" },
  { id: "pink", label: "Pink", bg: "#ffe3ea" },
  { id: "mint", label: "Mint", bg: "#d8f6ee" },
  { id: "sky", label: "Blue", bg: "#dfe9ff" },
  { id: "white", label: "White", bg: "#ffffff" },
];
const colorBg = (c: WishColor) => COLORS.find((x) => x.id === c)?.bg ?? "#fff1b8";

function Wall({ info, initialWishes, reload }: { info: WallInfo; initialWishes: Wish[]; reload: () => void }) {
  const [wishes, setWishes] = useState(initialWishes);
  const first = info.birthdayName.split(" ")[0];
  const isMe = info.isBirthdayPerson;
  const celebrated = useRef(false);
  const params = useSearchParams();
  const [paidOpen, setPaidOpen] = useState(params.get("paid") === "1" && !isMe);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"wall" | "board">("wall");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [composerModalOpen, setComposerModalOpen] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const pendingJumpIdsRef = useRef<Set<string> | null>(null);
  const deepLinkWishId = params.get("wish");
  const handledDeepLinkRef = useRef<string | null>(null);
  const closePaid = useCallback(() => setPaidOpen(false), []);
  const closeViewer = useCallback(() => setViewerOpen(false), []);
  const openAddWishModal = useCallback(() => {
    setComposerModalOpen(true);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWishes(initialWishes);
    // If the user just posted a wish, jump straight to the new card in Bday Wall.
    const prevIds = pendingJumpIdsRef.current;
    if (prevIds) {
      const newIdx = initialWishes.findIndex((w) => !prevIds.has(w.id));
      if (newIdx >= 0) {
        pendingJumpIdsRef.current = null;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerIndex(newIdx);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerOpen(true);
      } else if (initialWishes.length > prevIds.size) {
        pendingJumpIdsRef.current = null;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerIndex(initialWishes.length - 1);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerOpen(true);
      }
    } else if (deepLinkWishId && handledDeepLinkRef.current !== deepLinkWishId) {
      const targetIdx = initialWishes.findIndex((w) => w.id === deepLinkWishId);
      if (targetIdx >= 0) {
        handledDeepLinkRef.current = deepLinkWishId;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewMode("wall");
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerIndex(targetIdx);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setViewerOpen(true);
      }
    }
  }, [initialWishes, deepLinkWishId]);

  useEffect(() => {
    if (!composerModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setComposerModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerModalOpen]);

  const handleWishAddedFromModal = useCallback(() => {
    pendingJumpIdsRef.current = new Set(wishes.map((w) => w.id));
    setComposerModalOpen(false);
    setViewerOpen(true);
    reload();
  }, [wishes, reload]);

  useEffect(() => {
    if (isMe && info.revealed && !celebrated.current) {
      celebrated.current = true;
      celebrate();
    }
  }, [isMe, info.revealed]);

  useEffect(() => {
    if (!paidOpen) return;
    // Don't replay the "payment sent" celebration on refresh or back.
    window.history.replaceState(null, "", window.location.pathname);
  }, [paidOpen]);

  const canMove = (w: Wish) => !w.id.startsWith("offline-") && (w.mine || (isMe && info.revealed));
  // Same rule the server enforces: your own note, or any note as a moderator.
  const canDelete = (w: Wish) => w.mine || (info.canModerate && !isMe);
  const myWishIndex = wishes.findIndex((w) => w.mine);
  const myWish = myWishIndex >= 0 ? wishes[myWishIndex]! : null;
  const wallSyncing = useSyncScope(`wall:${info.celebrationId}`);

  return (
    <Page size="wide">
      {paidOpen && (
        <PaidOverlay
          info={info}
          firstName={first!}
          onClose={closePaid}
          onAdded={() => reload()}
        />
      )}
      {viewerOpen && (
        <BdayWallViewer
          wishes={wishes}
          index={clampStackIndex(viewerIndex, wishes.length)}
          onIndexChange={setViewerIndex}
          isMe={isMe}
          firstName={first!}
          roomId={info.roomId}
          celebrationId={info.celebrationId}
          onClose={closeViewer}
          onOpenAddWish={openAddWishModal}
          onDeleted={reload}
          composerOpen={composerModalOpen}
        />
      )}
      {composerModalOpen && !isMe && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-night/60 p-4 backdrop-blur-[2px]"
          onClick={() => setComposerModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Add a wish for ${first}`}
            className="pop-in relative my-8 w-full max-w-md rounded-xl border-2 border-plum bg-surface p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full text-base font-bold text-muted hover:text-plum"
              aria-label="Close wish form"
              onClick={() => setComposerModalOpen(false)}
            >
              ✕
            </button>
            {myWish ? (
              <div className="flex flex-col gap-3 py-2 pr-6">
                <h2 className="font-display text-xl font-extrabold text-plum">Only allowed one Instant</h2>
                <p role="alert" className="rounded-md border border-danger-line bg-danger-bg px-3 py-2 text-sm font-bold text-danger">
                  You&apos;re only allowed one Instant per birthday. Delete yours first to post a new one.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setComposerModalOpen(false);
                      setViewerIndex(myWishIndex);
                      setViewerOpen(true);
                    }}
                  >
                    View my Instant
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm !border-danger !text-danger"
                    onClick={() => {
                      void data
                        .deleteWish(myWish.id)
                        .then(() => {
                          setDeleteError(null);
                          reload();
                        })
                        .catch((err) => {
                          setDeleteError(err instanceof Error ? err.message : "Couldn't delete your Instant.");
                          setComposerModalOpen(false);
                        });
                    }}
                  >
                    Delete my Instant
                  </button>
                </div>
              </div>
            ) : (
              <Composer
                celebrationId={info.celebrationId}
                firstName={first!}
                onAdded={handleWishAddedFromModal}
                plain
              />
            )}
          </div>
        </div>
      )}
      <BackLink href={`/rooms/${info.roomId}`}>{info.roomName}</BackLink>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {isMe ? (
            <span className="pill pill-sun">Happy birthday!</span>
          ) : (
            <span className="pill pill-pink">{info.revealed ? `${first}'s birthday is today` : `Revealed to ${first} on ${formatISODayMonth(info.date)}`}</span>
          )}
          <h1 className="a-h mt-2">
            {viewMode === "wall" ? (
              isMe ? (
                <>
                  Your <span className="hl">Instant</span>
                </>
              ) : (
                <>
                  <span className="hl">{first}&apos;s</span> Instant
                </>
              )
            ) : isMe ? (
              <>
                Your birthday <span className="hl">wall</span>
              </>
            ) : (
              <>
                <span className="hl">{first}&apos;s</span> birthday wall
              </>
            )}
          </h1>
          <p className="a-sub">
            {viewMode === "wall"
              ? isMe
                ? `${wishes.length} ${wishes.length === 1 ? "wish" : "wishes"} from ${info.roomName}. Flip through your keepsake stack or switch to Board.`
                : `Leave a note or photo for ${first}. Flip through Instant or switch to Board to drag notes around.`
              : isMe
                ? `${info.wishCount} ${info.wishCount === 1 ? "note" : "notes"} from ${info.roomName}. Scroll down for more space and drag notes around.`
                : `Stick a note for ${first}. Scroll down for more space and drag your own notes to move them.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SyncBadge active={wallSyncing} label="Syncing notes when online" />
          {isMe && info.revealed && <WhatsAppShare info={info} first={first!} />}
          <ShareCardButton info={info} wishes={wishes} />
          {info.revealed && wishes.length > 0 && (
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-bold text-plum transition-colors hover:bg-surface-2"
            >
              <ShareIcon className="text-[14px]" />
              <span>Share poster</span>
            </button>
          )}
        </div>
      </div>

      {info.plan && (
        <p className="card text-sm">
          <span className="label inline">The plan · </span>
          {info.plan}
        </p>
      )}

      {/* Instant / Board segmented toggle */}
      <div className="seg max-w-[260px]" role="group" aria-label="View mode">
        <button type="button" aria-pressed={viewMode === "wall"} onClick={() => setViewMode("wall")}>
          Instant
        </button>
        <button type="button" aria-pressed={viewMode === "board"} onClick={() => setViewMode("board")}>
          Board
        </button>
      </div>

      {viewMode === "wall" ? (
        <BdayWallPreview
          wishes={wishes}
          firstName={first!}
          isMe={isMe}
          onOpen={() => {
            setViewerIndex((cur) => clampStackIndex(cur, wishes.length));
            setViewerOpen(true);
          }}
          onAddYours={openAddWishModal}
        />
      ) : (
        <Board wishes={wishes} setWishes={setWishes} canMove={canMove} canDelete={canDelete} isMe={isMe} firstName={first!} onDeleted={reload} onError={setDeleteError} />
      )}
      <ErrorNote>{deleteError}</ErrorNote>

      {!isMe && viewMode === "board" && (
        <Composer celebrationId={info.celebrationId} firstName={first!} onAdded={reload} limitReached={Boolean(myWish)} />
      )}
      <SharePoster celebrationId={info.celebrationId} wall={info} open={posterOpen} onClose={() => setPosterOpen(false)} />
    </Page>
  );
}

/** Photo/sticker picker shared by the wall composer and the post-payment overlay. */
function PhotoField({
  photo,
  onChange,
  disabled = false,
}: {
  photo: File | null;
  onChange: (file: File | null) => void;
  disabled?: boolean;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
  }, []);

  async function pick(file: File) {
    setPreparing(true);
    setError(null);
    try {
      const small = await compressImage(file);
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      previewRef.current = URL.createObjectURL(small);
      setPreview(previewRef.current);
      // Let the same file be picked again after a reset.
      if (inputRef.current) inputRef.current.value = "";
      onChange(small);
    } catch (err) {
      if (inputRef.current) inputRef.current.value = "";
      setError(err instanceof Error ? err.message : "Couldn't use that image.");
    } finally {
      setPreparing(false);
    }
  }

  function clear() {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    setPreview(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
    onChange(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])}
        />
        <button type="button" className="btn-secondary btn-sm" disabled={disabled || preparing} onClick={() => inputRef.current?.click()}>
          {preparing ? "Preparing photo…" : photo ? "Change photo" : "Add photo"}
        </button>
        {photo && (
          <button type="button" className="text-[13px] font-bold text-danger underline underline-offset-2" disabled={disabled} onClick={clear}>
            Remove
          </button>
        )}
      </div>
      {photo && preview && (
        <div className="w-fit rounded-md border border-line bg-surface-2 p-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Preview of the photo or sticker you're adding" className="max-h-40 max-w-full rounded-sm object-contain" />
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

/** Right after "I've paid": celebrate, then let them write straight onto the wall. */
function PaidOverlay({
  info,
  firstName,
  onClose,
  onAdded,
}: {
  info: WallInfo;
  firstName: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    celebrate();
    const focus = setTimeout(() => noteRef.current?.focus(), 350);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.documentElement.style.overflow = "hidden";
    return () => {
      clearTimeout(focus);
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = "";
    };
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim() && !photo) return setError("Write something or add a photo.");
    setBusy(true);
    setError(null);
    try {
      let imageUrl: string | null = null;
      if (photo) imageUrl = await data.uploadWishPhoto(info.celebrationId, photo);
      await data.addWish(info.celebrationId, { message: message.trim(), isPrivate: false, color: "sun", imageUrl });
      setSent(true);
      onAdded();
      setTimeout(onClose, 1400);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't stick it up.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-plum/45 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="paid-title"
        className="pop-in relative my-8 w-full max-w-md rounded-xl border-2 border-plum bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full text-lg font-bold text-muted hover:text-plum"
          aria-label="Close"
          onClick={onClose}
        >
          ✕
        </button>
        <div aria-hidden="true" className="mb-2 flex items-center justify-center gap-3 text-3xl">
          <span className="float">🎉</span>
          <span className="bob">🎂</span>
          <span className="float">🎈</span>
        </div>
        <h2 id="paid-title" className="text-center font-display text-2xl font-bold text-plum">
          {sent ? "Stuck on the wall!" : "You're in!"}
        </h2>
        <p className="mt-1 text-center text-sm text-muted" role={sent ? "status" : undefined}>
          {sent
            ? `${firstName} will see your note on the big day.`
            : `Payment sent for approval. While you're here, leave a note on ${firstName}'s wall.`}
        </p>

        {sent ? (
          <p aria-hidden="true" className="mt-4 text-center text-4xl">
            🥳
          </p>
        ) : (
          <form onSubmit={submit} className="mt-4 flex flex-col gap-3" noValidate>
            <label htmlFor="paid-note" className="sr-only">
              Your note for {firstName}
            </label>
            <textarea
              ref={noteRef}
              id="paid-note"
              className="field min-h-24"
              maxLength={500}
              placeholder={`Happy birthday ${firstName}! …`}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{ background: colorBg("sun") }}
            />
            <PhotoField photo={photo} onChange={setPhoto} disabled={busy} />
            <ErrorNote>{error}</ErrorNote>
            <button type="submit" className="btn w-full" disabled={busy || (!message.trim() && !photo)}>
              {busy ? "Sticking…" : "Stick it on the wall"}
            </button>
            <button type="button" className="btn-secondary w-full" onClick={onClose}>
              Maybe later
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/** The painted wall with paper notes. Notes can be dragged (or moved with arrow keys). */
function Board({
  wishes,
  setWishes,
  canMove,
  canDelete,
  isMe,
  firstName,
  onDeleted,
  onError,
}: {
  wishes: Wish[];
  setWishes: React.Dispatch<React.SetStateAction<Wish[]>>;
  canMove: (w: Wish) => boolean;
  canDelete: (w: Wish) => boolean;
  isMe: boolean;
  firstName: string;
  onDeleted: () => void;
  onError: (message: string | null) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => new Set());
  const [top, setTop] = useState<string | null>(null);
  const [cols, setCols] = useState(2);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setCols(mq.matches ? 4 : 2);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Size the vertical wall from actual estimated note heights (so 500-char notes & photos have full room).
  const estimatedHeights = useMemo(
    () => wishes.map((w) => estimateBoardNoteHeightPx(w.message, Boolean(w.imageUrl), cols)),
    [wishes, cols],
  );
  const canvasHeight = useMemo(() => {
    const colTotals = new Array<number>(cols).fill(0);
    estimatedHeights.forEach((h, i) => {
      const idx = i % cols;
      colTotals[idx] = (colTotals[idx] ?? 0) + h + 28;
    });
    const tallest = colTotals.length ? Math.max(...colTotals) : 0;
    return Math.max(760, tallest + 220);
  }, [estimatedHeights, cols]);

  const positions = useMemo(
    () =>
      layoutBoardNotes(
        wishes.map((w, i) => ({
          id: w.id,
          x: w.x,
          y: w.y,
          heightPct: ((estimatedHeights[i] ?? 180) / canvasHeight) * 100,
        })),
        {
          cols,
          noteWidthPct: cols >= 4 ? 21 : 46,
          maxX: cols >= 4 ? 78 : 52,
          maxY: 94,
          pinnedIds,
        },
      ),
    [wishes, estimatedHeights, canvasHeight, cols, pinnedIds],
  );

  function scrollBoard(delta: number) {
    scrollRef.current?.scrollBy({ top: delta, behavior: "smooth" });
  }

  async function remove(w: Wish) {
    onError(null);
    try {
      // The server deletes the note and its uploaded photo in one go.
      await data.deleteWish(w.id);
      onDeleted();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Couldn't delete that note. Try again.");
    }
  }

  function toPercent(clientX: number, clientY: number) {
    const r = boardRef.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  }

  function place(id: string, x: number, y: number) {
    setWishes((list) => list.map((w) => (w.id === id ? { ...w, x: Math.min(88, Math.max(0, x)), y: Math.min(88, Math.max(0, y)) } : w)));
  }

  async function save(id: string) {
    const w = wishes.find((v) => v.id === id);
    if (w) await data.moveWish(id, Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10).catch(() => {});
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs font-bold text-muted">
        <span>
          {wishes.length} {wishes.length === 1 ? "wish" : "wishes"} · scroll down for more space
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => scrollBoard(-320)}
            aria-label="Scroll wall up"
            className="grid h-8 w-8 place-items-center rounded-full border border-line bg-surface text-base font-bold text-plum transition-colors hover:bg-surface-2"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => scrollBoard(320)}
            aria-label="Scroll wall down"
            className="grid h-8 w-8 place-items-center rounded-full border border-line bg-surface text-base font-bold text-plum transition-colors hover:bg-surface-2"
          >
            ↓
          </button>
        </div>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-xl border-[10px] border-cork-edge shadow-board"
        style={{
          background:
            "radial-gradient(circle at 20% 15%, var(--wall-gloss), transparent 40%), repeating-linear-gradient(0deg, var(--wall-rule) 0 2px, transparent 2px 26px), linear-gradient(160deg, var(--note-peach), var(--note-rose) 55%, var(--lilac))",
        }}
      >
        {/* Big centered bdap watermark sitting behind the notes on the pink board */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center select-none"
        >
          <span className="-rotate-12 font-display text-[88px] font-extrabold leading-none tracking-[-0.04em] text-plum/[0.08] sm:text-[130px] md:text-[170px]">
            bd<span className="text-accent/[0.16]">ap</span>
          </span>
        </div>
        <div
          ref={scrollRef}
          className="board-scroll relative z-10 max-h-[72dvh] w-full overflow-x-hidden overflow-y-auto"
        >
        <div
          ref={boardRef}
          role="region"
          aria-label="Birthday wall"
          className="relative w-full select-none overflow-hidden"
          style={{ height: `${canvasHeight}px` }}
        >
          <style>{`[aria-label="Birthday wall"]{--note-max-x:52%}@media(min-width:768px){[aria-label="Birthday wall"]{--note-max-x:78%}}`}</style>
          {wishes.length === 0 && (
            <p className="flex h-[360px] w-full items-center justify-center p-6 text-center font-display text-xl font-bold text-plum/60">
              {isMe ? "No notes yet. They're on their way!" : `Be the first to stick a note for ${firstName}.`}
            </p>
          )}
          {wishes.map((w) => {
            const movable = canMove(w);
            const pos = positions.get(w.id) ?? { x: w.x, y: w.y };
            return (
              <article
                key={w.id}
                tabIndex={movable ? 0 : undefined}
                aria-label={`Note from ${w.authorName}${w.isPrivate ? ", private" : ""}${movable ? ". Use arrow keys to move it." : ""}`}
                className={`absolute w-[46%] max-w-[230px] p-3 pt-5 text-[13px] leading-snug text-plum shadow-note md:w-[21%] md:text-sm ${
                  movable ? "cursor-grab touch-none active:cursor-grabbing" : ""
                } ${w.id.startsWith("offline-") ? "sync-pending" : ""} ${top === w.id ? "z-20" : "z-10"} focus-visible:outline-3 focus-visible:outline-sky`}
                // Clamp so a note always fits inside the full-width vertical wall.
                style={{ left: `min(${pos.x}%, var(--note-max-x))`, top: `min(${pos.y}%, calc(100% - 190px))`, transform: `rotate(${w.rotation}deg)`, background: colorBg(w.color) }}
                onPointerDown={(e) => {
                  if (!movable || (e.target as HTMLElement).closest("button")) return;
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  drag.current = { id: w.id, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
                  setPinnedIds((prev) => (prev.has(w.id) ? prev : new Set(prev).add(w.id)));
                  setTop(w.id);
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Rapid taps or emulated touch can end the pointer before capture.
                  }
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!d || d.id !== w.id) return;
                  d.moved = true;
                  const p = toPercent(e.clientX - d.dx, e.clientY - d.dy);
                  place(w.id, p.x, p.y);
                }}
                onPointerUp={() => {
                  const d = drag.current;
                  drag.current = null;
                  if (d?.moved) void save(d.id);
                }}
                onKeyDown={(e) => {
                  if (!movable) return;
                  const step = e.shiftKey ? 6 : 2;
                  const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
                  const m = moves[e.key];
                  if (!m) return;
                  e.preventDefault();
                  setPinnedIds((prev) => (prev.has(w.id) ? prev : new Set(prev).add(w.id)));
                  place(w.id, pos.x + m[0], pos.y + m[1]);
                  setTop(w.id);
                }}
                onKeyUp={(e) => e.key.startsWith("Arrow") && void save(w.id)}
              >
                <span aria-hidden="true" className="absolute -top-2.5 left-1/2 h-5 w-16 -translate-x-1/2 rotate-[-3deg] bg-white/70 shadow-sm" />
                {w.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={w.imageUrl}
                    alt={`Photo or sticker from ${w.authorName.split(" ")[0]}`}
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    className="mb-2 max-h-52 w-full rounded-sm border border-black/5 bg-white object-cover"
                  />
                )}
                {w.isPrivate && (
                  <span className="mb-1 inline-block rounded-full bg-plum px-2 py-0.5 text-[10px] font-bold text-white">
                    <LockIcon /> {isMe ? "Only you can read this" : "Private"}
                  </span>
                )}
                {w.message && (
                  <p
                    className={`w-full min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] [word-break:break-word] ${
                      w.message.length > 220 ? "text-[11px] leading-[1.32]" : ""
                    }`}
                  >
                    {w.message}
                  </p>
                )}
                <p className="mt-2 text-right text-xs font-bold text-muted">{w.authorName.split(" ")[0]}</p>
                {canDelete(w) && (
                  <button
                    type="button"
                    className="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full bg-plum text-xs font-bold text-white"
                    aria-label={w.mine ? "Delete your note" : `Delete the note from ${w.authorName.split(" ")[0]}`}
                    onClick={() => remove(w)}
                  >
                    ✕
                  </button>
                )}
              </article>
            );
          })}
        </div>
        </div>
      </div>
    </div>
  );
}

function Composer({
  celebrationId,
  firstName,
  onAdded,
  plain = false,
  limitReached = false,
}: {
  celebrationId: string;
  firstName: string;
  onAdded: () => void;
  plain?: boolean;
  limitReached?: boolean;
}) {
  const [message, setMessage] = useState("");
  const [color, setColor] = useState<WishColor>("sun");
  const [isPrivate, setPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const fieldId = plain ? "wish-text-modal" : "wish-text";
  const colorName = plain ? "wish-color-modal" : "wish-color";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (limitReached) return setError("Only allowed one Instant per person. Delete yours first to post a new one.");
    if (!message.trim() && !photo) return setError("Write something or add a photo.");
    setBusy(true);
    setError(null);
    try {
      let imageUrl: string | null = null;
      if (photo) imageUrl = await data.uploadWishPhoto(celebrationId, photo);
      await data.addWish(celebrationId, { message: message.trim(), isPrivate, color, imageUrl });
      setMessage("");
      setPrivate(false);
      setPhoto(null);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't stick it up.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={plain ? "flex flex-col gap-3" : "card flex flex-col gap-3 lg:max-w-2xl"} noValidate>
      <h2 className="label">{plain ? `Add your wish for ${firstName}` : `Write a note for ${firstName}`}</h2>
      {limitReached && (
        <p role="alert" className="rounded-md border border-danger-line bg-danger-bg px-3 py-2 text-sm font-bold text-danger">
          Only allowed one Instant per person. Delete yours first to post a new one.
        </p>
      )}
      <label htmlFor={fieldId} className="sr-only">Your note</label>
      <textarea
        id={fieldId}
        className="field min-h-24 [overflow-wrap:anywhere]"
        maxLength={500}
        placeholder={`Happy birthday ${firstName}! …`}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        style={{ background: colorBg(color) }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <fieldset className="flex items-center gap-1.5">
          <legend className="sr-only">Card colour</legend>
          {COLORS.map((c) => (
            <label key={c.id} className="cursor-pointer">
              <input type="radio" name={colorName} className="peer sr-only" checked={color === c.id} onChange={() => setColor(c.id)} />
              <span
                aria-hidden="true"
                className="block h-8 w-8 rounded-full border-2 border-line peer-checked:border-plum peer-checked:ring-2 peer-checked:ring-plum/30 peer-focus-visible:outline-3 peer-focus-visible:outline-sky"
                style={{ background: c.bg }}
              />
              <span className="sr-only">{c.label}</span>
            </label>
          ))}
        </fieldset>
        <span className="hint">{message.length}/500</span>
      </div>

      <PhotoField photo={photo} onChange={setPhoto} disabled={busy} />

      <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[var(--plum)]" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
        <span>
          <b className="text-plum"><LockIcon /> Private message</b>
          <span className="block text-muted">Only {firstName} can read it (classmates see nothing).</span>
        </span>
      </label>
      <ErrorNote>{error}</ErrorNote>
      <button type="submit" className="btn" disabled={limitReached || busy || (!message.trim() && !photo)}>
        {busy ? "Posting…" : isPrivate ? `Send privately to ${firstName}` : "Post to Instant"}
      </button>
    </form>
  );
}

/** One tap: a designed story card (with the plan) for Instagram. */
/** Opens WhatsApp with the wall link. Only the birthday person sees this, on their day. */
function WhatsAppShare({ info, first }: { info: WallInfo; first: string }) {
  function open() {
    const url = `${window.location.origin}/rooms/${info.roomId}/wall/${info.celebrationId}`;
    const text = `Thank you for the birthday wishes, ${info.roomName}! Here's my wall on bdap: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }
  return (
    <button type="button" className="btn" onClick={open} aria-label={`Share ${first}'s wall on WhatsApp`}>
      Share on WhatsApp
    </button>
  );
}

function ShareCardButton({ info, wishes }: { info: WallInfo; wishes: Wish[] }) {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<CardTheme>("party");
  const [line, setLine] = useState(info.plan ?? "");
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const blobRef = useRef<Blob | null>(null);
  const first = info.birthdayName.split(" ")[0];
  const quotes = wishes.filter((w) => !w.isPrivate).slice(0, 3).map((w) => ({ text: w.message.slice(0, 120), author: w.authorName }));

  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => {
      drawStoryCard({ name: first!, roomName: info.roomName, wishCount: info.wishCount, line: line.trim() || null, quotes, theme })
        .then((blob) => {
          if (!live) return;
          blobRef.current = blob;
          setPreview((old) => {
            if (old) URL.revokeObjectURL(old);
            return URL.createObjectURL(blob);
          });
        })
        .catch(() => live && setStatus("Couldn't draw the card on this browser."));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // quotes is derived from wishes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, theme, line, wishes, first, info.roomName, info.wishCount]);

  async function share() {
    if (!blobRef.current) return;
    const result = await shareStoryCard(blobRef.current, `${first}-birthday-bdap.png`, `Happy birthday ${first}!`);
    setStatus(result === "shared" ? "Shared!" : result === "downloaded" ? "Saved. Open Instagram and add it to your story." : null);
  }

  if (!open) {
    return (
      <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
        Share to Instagram
      </button>
    );
  }

  return (
    <div className="card pop-in flex w-full flex-col gap-3 md:flex-row md:items-start" role="dialog" aria-label="Share card">
      <div className="mx-auto w-[180px] shrink-0 overflow-hidden rounded-md border border-line bg-surface-2" style={{ aspectRatio: "9/16" }}>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={`Story card: Happy birthday ${first}`} className="h-full w-full object-cover" />
        ) : (
          <Loading label="Drawing the card" />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3">
        <fieldset>
          <legend className="label mb-1">Design</legend>
          <div className="seg">
            <label>
              <input type="radio" name="card-theme" className="sr-only" checked={theme === "party"} onChange={() => setTheme("party")} />
              Party night
            </label>
            <label>
              <input type="radio" name="card-theme" className="sr-only" checked={theme === "sunshine"} onChange={() => setTheme("sunshine")} />
              Sunshine
            </label>
          </div>
        </fieldset>
        <div>
          <label htmlFor="card-line" className="label">Your plan or a line</label>
          <input id="card-line" className="field" maxLength={140} placeholder="Cake at 4:30 PM in the CSE lab" value={line} onChange={(e) => setLine(e.target.value)} />
        </div>
        <p className="hint">On a phone, “Share” opens the share sheet: pick Instagram and add it to your story. Private notes are never on the card.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={share} disabled={!preview}>
            Share
          </button>
          <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
        {status && (
          <p className="text-sm font-bold text-ok" role="status">
            {status}
          </p>
        )}
      </div>
    </div>
  );
}
