"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, LockIcon, PlayIcon, PlusIcon, ShareIcon, TrashIcon } from "@/components/icons";
import { initials } from "@/components/ui";
import {
  WISH_REACTION_EMOJIS,
  formatWishRelativeTime,
  isEndCard,
  nextStackIndex,
  prevStackIndex,
  sanitizeCardFilename,
  toggleReactionState,
} from "@/lib/bday-wall";
import { data } from "@/lib/data";
import { downloadBlob, drawWishCard, shareStoryCard } from "@/lib/share-card";
import type { Wish, WishColor, WishReactionEmoji, WishReactionsMap } from "@/lib/types";

const CARD_GRADIENTS: Record<WishColor, string> = {
  sun: "linear-gradient(155deg, #fff7d6 0%, #ffe48a 100%)",
  pink: "linear-gradient(155deg, #fff1f5 0%, #ffcedb 100%)",
  mint: "linear-gradient(155deg, #ebfcf7 0%, #b8efe0 100%)",
  sky: "linear-gradient(155deg, #eff5ff 0%, #cadfff 100%)",
  white: "linear-gradient(155deg, #ffffff 0%, #f6efe5 100%)",
};

const cardGradient = (c: WishColor) => CARD_GRADIENTS[c] ?? CARD_GRADIENTS.sun;

function wishMessageSizeClass(len: number, hasImage: boolean): string {
  if (hasImage) {
    if (len > 280) return "text-[10.5px] leading-[1.28]";
    if (len > 160) return "text-[11.5px] leading-snug";
    return "text-[13.5px] leading-snug";
  }
  if (len > 340) return "text-[10.5px] leading-[1.28]";
  if (len > 220) return "text-[12px] leading-[1.32]";
  if (len > 120) return "text-[13.5px] leading-snug";
  return "text-[16px] leading-snug";
}

function wishCakeSizeClass(len: number): string {
  if (len > 280) return "mb-1 text-2xl leading-none";
  if (len > 160) return "mb-1.5 text-4xl leading-none";
  return "mb-3 text-6xl leading-none";
}

/** Compute which dot indices to render so very large walls never overflow 360px. */
function visibleDotIndices(active: number, total: number, maxDots = 12): number[] {
  if (total <= maxDots) return Array.from({ length: total }, (_, i) => i);
  const half = Math.floor(maxDots / 2);
  let start = Math.max(0, active - half);
  const end = Math.min(total, start + maxDots);
  if (end - start < maxDots) start = Math.max(0, end - maxDots);
  return Array.from({ length: end - start }, (_, i) => start + i);
}

/**
 * Mini Bday Wall stack preview shown on the wall screen before opening the
 * square card stack viewer.
 */
export function BdayWallPreview({
  wishes,
  firstName,
  isMe,
  onOpen,
  onAddYours,
}: {
  wishes: Wish[];
  firstName: string;
  isMe: boolean;
  onOpen: () => void;
  onAddYours: () => void;
}) {
  const top = wishes[0] ?? null;
  const second = wishes[1] ?? null;
  const third = wishes[2] ?? null;
  const count = wishes.length;

  return (
    <section
      aria-label="Instant preview"
      className="card flex flex-col items-center gap-4 px-4 py-7 text-center sm:py-8"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={count > 0 ? `Open Instant (${count} ${count === 1 ? "wish" : "wishes"})` : "Open Instant"}
        className="group relative mx-auto aspect-square w-[min(78vw,290px)] cursor-pointer focus-visible:outline-3 focus-visible:outline-sky"
      >
        {/* Back cards peeking out rotated */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-[26px] border border-black/8 shadow-note transition-transform duration-300 group-hover:translate-x-1.5 group-hover:rotate-[7deg]"
          style={{
            background: cardGradient(third?.color ?? (count > 0 ? "mint" : "pink")),
            transform: "rotate(5deg) translate(6px, 4px) scale(0.96)",
          }}
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-[26px] border border-black/8 shadow-note transition-transform duration-300 group-hover:-translate-x-1.5 group-hover:rotate-[-5deg]"
          style={{
            background: cardGradient(second?.color ?? (count > 0 ? "pink" : "mint")),
            transform: "rotate(-3deg) translate(-5px, 3px) scale(0.98)",
          }}
        />

        {/* Top peeking wish card */}
        <div
          className="relative flex h-full w-full flex-col overflow-hidden rounded-[26px] border border-black/10 p-4 text-left shadow-pop transition-transform duration-300 group-hover:-translate-y-1"
          style={{ background: top ? cardGradient(top.color) : cardGradient("sun") }}
        >
          {top?.imageUrl && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={top.imageUrl}
                alt={`Preview photo from ${top.authorName}`}
                className="absolute inset-0 h-full w-full object-contain"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-night/55 to-transparent"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-night/60 to-transparent"
              />
            </>
          )}

          {top ? (
            <>
              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
                      top.imageUrl ? "bg-surface/95 text-plum" : "bg-plum text-on-plum"
                    }`}
                  >
                    {initials(top.authorName)}
                  </span>
                  <div className="min-w-0">
                    <span className={`block truncate text-xs font-extrabold ${top.imageUrl ? "text-white" : "text-plum"}`}>
                      {top.authorName}
                    </span>
                    <span className={`block text-[10px] font-semibold ${top.imageUrl ? "text-white/80" : "text-muted"}`}>
                      {formatWishRelativeTime(top.createdAt)} · 1 / {count}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-[#fff1b8]/95 px-2 py-0.5 text-[10px] font-extrabold text-plum">
                  🎂 HBD
                </span>
              </div>

              <div className="relative z-10 mt-auto flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden py-3">
                {top.imageUrl ? (
                  top.message ? (
                    <p className="mt-auto line-clamp-3 w-full min-w-0 whitespace-pre-wrap rounded-2xl bg-surface/92 px-3 py-2 text-center text-xs font-bold leading-snug text-ink shadow-sm [overflow-wrap:anywhere]">
                      {top.message}
                    </p>
                  ) : null
                ) : (
                  <>
                    <span aria-hidden="true" className="mb-2 text-5xl leading-none">
                      🎂
                    </span>
                    <p className="line-clamp-4 w-full min-w-0 whitespace-pre-wrap text-center text-sm font-bold leading-snug text-plum [overflow-wrap:anywhere]">
                      {top.message}
                    </p>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center">
              <span aria-hidden="true" className="text-5xl">
                🎂
              </span>
              <p className="font-display text-lg font-extrabold text-plum">
                {isMe ? "No wishes yet — they're on their way" : "No wishes yet — be the first 🎂"}
              </p>
              <p className="text-xs font-semibold text-muted">
                {isMe ? `Check back soon for notes from your room.` : `Start ${firstName}'s Instant with a wish or photo.`}
              </p>
            </div>
          )}
        </div>
      </button>

      <div className="flex flex-col items-center gap-1">
        <p className="text-sm font-bold text-plum">
          {count === 0 ? "Instant" : `${count} ${count === 1 ? "wish" : "wishes"} · tap to open`}
        </p>
        <p className="hint">Keepsake card stack — wishes never disappear.</p>
      </div>

      <div className="flex w-full max-w-xs flex-col gap-2">
        <button type="button" className="btn w-full" onClick={onOpen}>
          <PlayIcon className="text-[14px]" />
          <span>Open Instant</span>
        </button>
        {!isMe && count === 0 && (
          <button type="button" className="btn-secondary w-full" onClick={onAddYours}>
            Add yours
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Full Bday Wall square card stack viewer dialog.
 * No progress bars, no auto-advance timer — wishes are a keepsake.
 */
export function BdayWallViewer({
  wishes,
  index,
  onIndexChange,
  isMe,
  firstName,
  roomId,
  celebrationId,
  onClose,
  onOpenAddWish,
  onDeleted,
  composerOpen,
}: {
  wishes: Wish[];
  index: number;
  onIndexChange: (next: number) => void;
  isMe: boolean;
  firstName: string;
  roomId: string;
  celebrationId: string;
  onClose: () => void;
  onOpenAddWish: () => void;
  onDeleted: () => void;
  composerOpen: boolean;
}) {
  const [reactions, setReactions] = useState<WishReactionsMap>({});
  const [flyingEmoji, setFlyingEmoji] = useState<{ emoji: WishReactionEmoji; key: number } | null>(null);
  const [exitDir, setExitDir] = useState<"left" | "right" | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number; active: boolean }>({ dx: 0, dy: 0, active: false });
  const [savingOne, setSavingOne] = useState(false);
  const [sharingOne, setSharingOne] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingOne, setDeletingOne] = useState(false);
  const [savingAllProgress, setSavingAllProgress] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const pointerStart = useRef<{ x: number; y: number; id: number; rect: DOMRect } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitingRef = useRef(false);
  const flyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flySeqRef = useRef(0);

  const total = wishes.length;
  const end = isEndCard(index, total);
  const current = !end && total > 0 ? wishes[index] ?? null : null;
  const nextOne = !end && total > index + 1 ? wishes[index + 1] ?? null : null;
  const nextTwo = !end && total > index + 2 ? wishes[index + 2] ?? null : null;

  const wishIdsKey = useMemo(() => wishes.map((w) => w.id).join(","), [wishes]);

  // Load reactions for all visible wishes.
  useEffect(() => {
    if (!wishIdsKey) return;
    let alive = true;
    const ids = wishIdsKey.split(",");
    void data
      .listWishReactions(ids)
      .then((map) => {
        if (alive) setReactions(map);
      })
      .catch(() => {
        // Ignore missing table / offline failures gracefully.
      });
    return () => {
      alive = false;
    };
  }, [wishIdsKey]);

  // Lock page scroll while dialog is open and always clean up on close/unmount.
  useEffect(() => {
    const prevHtml = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtml;
      exitingRef.current = false;
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
    };
  }, []);

  const prefersReducedMotion = useCallback(() => {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }, []);

  const stepTo = useCallback(
    (dir: "next" | "prev") => {
      if (exitingRef.current || total === 0) return;
      const target = dir === "next" ? nextStackIndex(index, total) : prevStackIndex(index, total);
      if (target === index) return;
      if (prefersReducedMotion()) {
        onIndexChange(target);
        return;
      }
      exitingRef.current = true;
      setExitDir(dir === "next" ? "left" : "right");
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      exitTimerRef.current = setTimeout(() => {
        exitingRef.current = false;
        onIndexChange(target);
        setExitDir(null);
      }, 210);
    },
    [total, index, onIndexChange, prefersReducedMotion],
  );

  // Keyboard navigation: Left/Right arrows move, Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (composerOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepTo("next");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepTo("prev");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerOpen, onClose, stepTo]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (exitingRef.current || total === 0) return;
    if ((e.target as HTMLElement).closest("button, a")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    pointerStart.current = { x: e.clientX, y: e.clientY, id: e.pointerId, rect };
    setDrag({ dx: 0, dy: 0, active: true });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Rapid taps or emulated touch can end the pointer before capture.
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current;
    if (!start || start.id !== e.pointerId) return;
    setDrag({ dx: e.clientX - start.x, dy: e.clientY - start.y, active: true });
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current;
    if (!start || start.id !== e.pointerId) return;
    pointerStart.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    setDrag({ dx: 0, dy: 0, active: false });

    // Swipe down closes back to the wall.
    if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      onClose();
      return;
    }
    // Horizontal swipe moves next/prev.
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
      stepTo(dx < 0 ? "next" : "prev");
      return;
    }
    // Tap: left edge (~22%) goes back; everywhere else advances to next.
    if (Math.hypot(dx, dy) < 12 && !end) {
      const relX = (e.clientX - start.rect.left) / Math.max(1, start.rect.width);
      if (relX < 0.22 && index > 0) stepTo("prev");
      else stepTo("next");
    }
  }

  function onPointerCancel() {
    pointerStart.current = null;
    setDrag({ dx: 0, dy: 0, active: false });
  }

  function react(emoji: WishReactionEmoji) {
    if (!current) return;
    const wishId = current.id;
    setReactions((prev) => toggleReactionState(prev, wishId, emoji));

    if (!prefersReducedMotion()) {
      const key = ++flySeqRef.current;
      setFlyingEmoji({ emoji, key });
      if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
      flyTimerRef.current = setTimeout(() => setFlyingEmoji(null), 680);
    }

    void data.toggleWishReaction(wishId, emoji).catch(() => {
      // Keep local reaction visible if table is missing or offline.
    });
  }

  async function saveSingleCard(w: Wish, positionIndex: number) {
    if (!isMe || savingOne) return;
    setSavingOne(true);
    setSaveStatus(null);
    try {
      const blob = await drawWishCard({
        senderName: w.authorName,
        relativeTime: formatWishRelativeTime(w.createdAt),
        message: w.message,
        imageUrl: w.imageUrl,
        color: w.color,
        isPrivate: w.isPrivate,
      });
      downloadBlob(blob, sanitizeCardFilename(w.authorName, positionIndex + 1));
      setSaveStatus("Card saved");
      setTimeout(() => setSaveStatus(null), 2000);
    } catch {
      setSaveStatus("Couldn't save card");
    } finally {
      setSavingOne(false);
    }
  }

  async function shareCard(w: Wish, positionIndex: number) {
    if (w.isPrivate || sharingOne) return;
    setSharingOne(true);
    setSaveStatus(null);
    try {
      if (isMe) {
        // Only the birthday person shares the rendered full-bleed PNG image.
        const blob = await drawWishCard({
          senderName: w.authorName,
          relativeTime: formatWishRelativeTime(w.createdAt),
          message: w.message,
          imageUrl: w.imageUrl,
          color: w.color,
          isPrivate: false,
        });
        const filename = sanitizeCardFilename(w.authorName, positionIndex + 1);
        const result = await shareStoryCard(blob, filename, `Happy birthday ${firstName}!`);
        if (result === "shared") setSaveStatus("Shared!");
        else if (result === "downloaded") setSaveStatus("Card saved!");
        if (result !== "cancelled") setTimeout(() => setSaveStatus(null), 2400);
      } else {
        // Everyone else shares a direct viewable link + message to this exact Instant.
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const url = `${origin}/rooms/${roomId}/wall/${celebrationId}?wish=${encodeURIComponent(w.id)}`;
        const senderFirst = w.authorName.trim().split(/\s+/)[0] || "a friend";
        const text = `Check out ${senderFirst}'s birthday wish for ${firstName} on bdap 🎂`;
        if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
          try {
            await navigator.share({
              title: `${firstName}'s birthday Instant on bdap`,
              text,
              url,
            });
            setSaveStatus("Shared!");
            setTimeout(() => setSaveStatus(null), 2200);
            return;
          } catch (e) {
            if ((e as Error).name === "AbortError") return;
          }
        }
        try {
          await navigator.clipboard.writeText(`${text}\n${url}`);
          setSaveStatus("Link copied!");
          setTimeout(() => setSaveStatus(null), 2400);
        } catch {
          setSaveStatus("Couldn't copy link");
        }
      }
    } catch {
      setSaveStatus("Couldn't share");
    } finally {
      setSharingOne(false);
    }
  }

  async function deleteMyInstant(w: Wish) {
    // Only the sender themselves may delete from the Instant viewer (server also verifies).
    if (!w.mine || deletingOne) return;
    setDeletingOne(true);
    setSaveStatus(null);
    try {
      await data.deleteWish(w.id);
      setConfirmDeleteId(null);
      setSaveStatus("Instant deleted");
      onDeleted();
      setTimeout(() => setSaveStatus(null), 2200);
    } catch (err) {
      setSaveStatus(err instanceof Error ? err.message : "Couldn't delete your Instant");
    } finally {
      setDeletingOne(false);
    }
  }

  async function saveAllCards() {
    if (!isMe || savingAllProgress || total === 0) return;
    setSaveStatus(null);
    try {
      for (let i = 0; i < wishes.length; i++) {
        const w = wishes[i]!;
        setSavingAllProgress(`Saving ${i + 1} / ${wishes.length}…`);
        const blob = await drawWishCard({
          senderName: w.authorName,
          relativeTime: formatWishRelativeTime(w.createdAt),
          message: w.message,
          imageUrl: w.imageUrl,
          color: w.color,
          isPrivate: w.isPrivate,
        });
        downloadBlob(blob, sanitizeCardFilename(w.authorName, i + 1));
        if (i < wishes.length - 1) {
          await new Promise((r) => setTimeout(r, 260));
        }
      }
      setSaveStatus(`Saved ${wishes.length} ${wishes.length === 1 ? "card" : "cards"}`);
      setTimeout(() => setSaveStatus(null), 2400);
    } catch {
      setSaveStatus("Couldn't save all cards");
    } finally {
      setSavingAllProgress(null);
    }
  }

  const currentReactions = current ? reactions[current.id] ?? [] : [];
  const activeDotIndices = visibleDotIndices(end ? total - 1 : index, total, 12);
  const dragTransform =
    drag.active && !exitDir
      ? `translate(${drag.dx}px, ${Math.max(0, drag.dy * 0.6)}px) rotate(${Math.max(-12, Math.min(12, drag.dx * 0.04))}deg)`
      : undefined;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Instant"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto overflow-x-clip overscroll-contain bg-night/70 px-3 py-5 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top bar */}
      <div className="mb-3 flex w-[min(92vw,380px)] items-center justify-between gap-2 text-white">
        <div className="min-w-0">
          <span className="block font-display text-lg font-extrabold leading-tight">Instant</span>
          <span className="block truncate text-xs text-white/75">
            {total === 0 ? `For ${firstName}` : end ? `All ${total} wishes` : `${total} ${total === 1 ? "wish" : "wishes"} for ${firstName}`}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Instant"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-lg font-bold text-white transition-colors hover:bg-white/25"
        >
          ✕
        </button>
      </div>

      {/* Square card stack */}
      <div className="relative mx-auto aspect-square w-[min(92vw,380px)] select-none">
        {/* Back cards behind the active card */}
        {nextTwo && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[26px] border border-black/10 shadow-pop"
            style={{
              background: cardGradient(nextTwo.color),
              transform: "rotate(-3deg) translate(-8px, 6px) scale(0.94)",
            }}
          />
        )}
        {nextOne && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[26px] border border-black/10 shadow-pop"
            style={{
              background: cardGradient(nextOne.color),
              transform: "rotate(5deg) translate(9px, 5px) scale(0.97)",
            }}
          />
        )}

        {/* Active card */}
        {total === 0 ? (
          <div
            className="bday-card-in relative flex h-full w-full flex-col items-center justify-center gap-3 rounded-[26px] border border-black/10 p-6 text-center shadow-pop"
            style={{ background: cardGradient("sun") }}
          >
            <span aria-hidden="true" className="text-6xl leading-none">
              🎂
            </span>
            <p className="font-display text-2xl font-extrabold text-plum">
              {isMe ? "No wishes yet — they're on their way 🎂" : "No wishes yet — be the first 🎂"}
            </p>
            {!isMe && (
              <button type="button" className="btn mt-2" onClick={onOpenAddWish}>
                Add yours
              </button>
            )}
          </div>
        ) : end ? (
          <div
            className="bday-card-in relative flex h-full w-full flex-col items-center justify-center gap-3 rounded-[26px] border border-black/10 p-6 text-center shadow-pop"
            style={{ background: cardGradient("pink") }}
          >
            <span aria-hidden="true" className="text-5xl leading-none">
              🎉
            </span>
            <p className="font-display text-2xl font-extrabold text-plum">
              That&apos;s all {total} {total === 1 ? "wish" : "wishes"} 🎉
            </p>
            <p className="text-sm font-medium text-muted">
              Every card stays right here in Instant as a keepsake.
            </p>
            <div className="mt-2 flex w-full max-w-[230px] flex-col gap-2">
              <button
                type="button"
                className="btn w-full"
                onClick={() => onIndexChange(0)}
                aria-label="Replay Instant"
              >
                Replay
              </button>
              {!isMe && (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  onClick={onOpenAddWish}
                  aria-label="Add your wish"
                >
                  Add yours
                </button>
              )}
              {isMe && (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  disabled={Boolean(savingAllProgress)}
                  onClick={() => void saveAllCards()}
                  aria-label="Save all wish cards as PNG images"
                >
                  <DownloadIcon className="text-base" />
                  <span>{savingAllProgress ?? "Save all"}</span>
                </button>
              )}
            </div>
            {saveStatus && (
              <p className="text-xs font-bold text-ok" role="status">
                {saveStatus}
              </p>
            )}
          </div>
        ) : current ? (
          <div
            ref={cardRef}
            key={current.id}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            className={`relative flex h-full w-full touch-none flex-col overflow-hidden rounded-[26px] border border-black/10 shadow-pop ${
              exitDir === "left"
                ? "bday-card-fly-left"
                : exitDir === "right"
                  ? "bday-card-fly-right"
                  : !drag.active
                    ? "bday-card-in"
                    : ""
            } cursor-pointer`}
            style={{
              background: cardGradient(current.color),
              transform: dragTransform,
              transition: drag.active ? "none" : undefined,
            }}
          >
            {/* Photo background when imageUrl is present */}
            {current.imageUrl && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={current.imageUrl}
                  alt={`Photo from ${current.authorName}`}
                  draggable={false}
                  className="absolute inset-0 h-full w-full object-contain"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-night/65 to-transparent"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-night/72 to-transparent"
                />
              </>
            )}

            {/* Top row inside card */}
            <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
                    current.imageUrl ? "bg-surface/95 text-plum" : "bg-plum text-on-plum"
                  }`}
                >
                  {initials(current.authorName)}
                </span>
                <div className="min-w-0">
                  <span
                    className={`block truncate text-[13px] font-extrabold leading-tight ${
                      current.imageUrl ? "text-white" : "text-plum"
                    }`}
                  >
                    {current.authorName}
                  </span>
                  <span
                    className={`block truncate text-[11px] font-semibold ${
                      current.imageUrl ? "text-white/85" : "text-muted"
                    }`}
                  >
                    {formatWishRelativeTime(current.createdAt)} · {index + 1} / {total}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {current.isPrivate && (
                  <span
                    title={isMe ? "Only you can read this" : "Private wish"}
                    className="grid h-6 w-6 place-items-center rounded-full bg-plum text-white"
                  >
                    <LockIcon className="text-[11px]" />
                    <span className="sr-only">Private</span>
                  </span>
                )}
                <span className="rounded-full bg-[#fff1b8]/95 px-2.5 py-0.5 text-[11px] font-extrabold text-plum">
                  🎂 HBD
                </span>
              </div>
            </div>

            {/* Middle content (no scrollbars — auto-sized multi-line wrapping) */}
            <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-hidden px-4 py-2">
              {current.imageUrl ? (
                current.message ? (
                  <div className="mt-auto max-h-[54%] w-full min-w-0 overflow-hidden rounded-2xl bg-surface/94 px-3 py-2 text-center shadow-sm">
                    <p
                      className={`block w-full min-w-0 whitespace-pre-wrap font-bold text-ink [overflow-wrap:anywhere] [word-break:break-word] ${wishMessageSizeClass(
                        current.message.length,
                        true,
                      )}`}
                    >
                      {current.message}
                    </p>
                  </div>
                ) : null
              ) : (
                <div className="flex h-full w-full min-w-0 flex-col items-center justify-center overflow-hidden text-center">
                  <span aria-hidden="true" className={wishCakeSizeClass(current.message.length)}>
                    🎂
                  </span>
                  <p
                    className={`block w-full min-w-0 whitespace-pre-wrap font-bold text-plum [overflow-wrap:anywhere] [word-break:break-word] ${wishMessageSizeClass(
                      current.message.length,
                      false,
                    )}`}
                  >
                    {current.message}
                  </p>
                </div>
              )}
            </div>

            {/* Flying reaction emoji animation */}
            {flyingEmoji && (
              <span
                key={flyingEmoji.key}
                aria-hidden="true"
                className="bday-emoji-fly pointer-events-none absolute bottom-12 left-1/2 z-30 text-5xl"
              >
                {flyingEmoji.emoji}
              </span>
            )}

            {/* Sticker badges + Birthday-person Save card button */}
            {(currentReactions.length > 0 || isMe) && (
              <div className="relative z-20 flex items-end justify-between gap-2 px-4 pb-1.5">
                <div className="flex flex-wrap items-center gap-1" aria-label="Reactions on this wish">
                  {currentReactions.map((r) => (
                    <span
                      key={r.emoji}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-extrabold shadow-sm ${
                        r.mine
                          ? "border-accent bg-[#ffe3ea] text-plum"
                          : "border-black/10 bg-surface/92 text-plum"
                      }`}
                    >
                      <span aria-hidden="true">{r.emoji}</span>
                      <span>{r.count}</span>
                    </span>
                  ))}
                </div>
                {isMe && (
                  <button
                    type="button"
                    disabled={savingOne}
                    onClick={(e) => {
                      e.stopPropagation();
                      void saveSingleCard(current, index);
                    }}
                    aria-label="Save card"
                    title="Save card"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-black/10 bg-surface/95 text-plum shadow-sm transition-transform hover:scale-105 active:scale-95 disabled:opacity-60"
                  >
                    <DownloadIcon className="text-[16px]" />
                  </button>
                )}
              </div>
            )}

            {/* Bottom hint row inside card */}
            <div
              className={`relative z-10 flex items-center justify-between px-4 pb-3 pt-0.5 text-[11px] font-semibold ${
                current.imageUrl ? "text-white/80" : "text-muted/80"
              }`}
            >
              <span>{index > 0 ? "↩ swipe back" : ""}</span>
              <span>tap to skip ›</span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Save confirmation status */}
      {!end && saveStatus && (
        <p className="mt-2 rounded-full bg-surface px-3 py-1 text-xs font-bold text-plum shadow-sm" role="status">
          {saveStatus}
        </p>
      )}

      {/* Position dots (active dot wider) */}
      {total > 0 && (
        <div className="mt-3.5 flex items-center justify-center gap-1.5" aria-label="Wish position">
          {activeDotIndices.map((dotIdx) => {
            const active = !end && dotIdx === index;
            return (
              <button
                key={dotIdx}
                type="button"
                aria-label={`Go to wish ${dotIdx + 1} of ${total}`}
                aria-current={active ? "true" : undefined}
                onClick={() => onIndexChange(dotIdx)}
                className={`h-2 rounded-full transition-all duration-200 ${
                  active ? "w-6 bg-sun" : "w-2 bg-white/40 hover:bg-white/65"
                }`}
              />
            );
          })}
        </div>
      )}

      {/* Reactions row + Add wish (+) button */}
      <div className="mt-3.5 flex flex-col items-center gap-3">
        {total > 0 && !end && (
          <div className="flex items-center justify-center gap-2.5" role="group" aria-label="React to this wish">
            {WISH_REACTION_EMOJIS.map((emoji) => {
              const mine = currentReactions.some((r) => r.emoji === emoji && r.mine);
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`React with ${emoji}`}
                  aria-pressed={mine}
                  onClick={() => react(emoji)}
                  className={`grid h-11 w-11 place-items-center rounded-full border-2 text-xl shadow-sm transition-transform hover:scale-110 active:scale-95 ${
                    mine
                      ? "border-accent bg-[#ffe3ea]"
                      : "border-white/30 bg-surface/95 hover:bg-surface"
                  }`}
                >
                  <span aria-hidden="true">{emoji}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Delete confirmation pill (sender only) */}
        {current && !end && current.mine && confirmDeleteId === current.id && (
          <div
            role="alertdialog"
            aria-label="Confirm deleting your Instant"
            className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-danger-line bg-danger-bg px-3.5 py-1.5 text-xs font-bold text-danger shadow-pop"
          >
            <span>Delete your Instant?</span>
            <button
              type="button"
              disabled={deletingOne}
              onClick={() => void deleteMyInstant(current)}
              className="rounded-full bg-danger px-2.5 py-1 text-[11px] font-extrabold text-white disabled:opacity-60"
            >
              {deletingOne ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              disabled={deletingOne}
              onClick={() => setConfirmDeleteId(null)}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-bold text-plum"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {current && !end && !current.isPrivate && (
            <button
              type="button"
              disabled={sharingOne}
              onClick={() => void shareCard(current, index)}
              aria-label={isMe ? "Share this Instant card" : "Share link to this Instant"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/30 bg-surface px-4 text-[13px] font-bold text-plum shadow-pop transition-transform hover:scale-105 active:scale-95 disabled:opacity-60"
            >
              <ShareIcon className="text-[15px] text-accent" />
              <span>{sharingOne ? "Preparing…" : "Share"}</span>
            </button>
          )}
          {current && !end && current.mine && (
            <button
              type="button"
              disabled={deletingOne}
              onClick={() => setConfirmDeleteId((cur) => (cur === current.id ? null : current.id))}
              aria-label="Delete your Instant"
              title="Delete your Instant"
              className="grid h-11 w-11 place-items-center rounded-full border border-danger-line bg-danger-bg text-danger shadow-pop transition-transform hover:scale-105 active:scale-95 disabled:opacity-60"
            >
              <TrashIcon className="text-[18px]" />
            </button>
          )}
          {!isMe && (
            <button
              type="button"
              onClick={onOpenAddWish}
              aria-label="Add your wish"
              title="Add your wish"
              className="grid h-12 w-12 place-items-center rounded-full border-2 border-white/25 bg-accent text-white shadow-pop transition-transform hover:scale-105 active:scale-95"
            >
              <PlusIcon className="text-2xl" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
