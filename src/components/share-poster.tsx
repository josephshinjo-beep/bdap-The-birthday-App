"use client";
// Share poster UI for birthday walls. Opens a theme-picker dialog, generates
// a 1080×1920 poster PNG via /api/wall/[celebrationId]/poster, then lets the
// user share it (Web Share API → Instagram Story / WhatsApp Status) or download
// it as a PNG.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, ShareIcon } from "@/components/icons";
import { EmptyState, ErrorNote, Loading } from "@/components/ui";
import { dataMode } from "@/lib/data";
import { shareStoryCard, downloadBlob } from "@/lib/share-card";
import { POSTER_THEMES, type PosterThemeId } from "@/lib/poster-card";
import type { WallInfo, Wish } from "@/lib/types";

export interface SharePosterProps {
  celebrationId: string;
  wall: WallInfo;
  wishes?: Wish[];
  open: boolean;
  onClose: () => void;
}

export function SharePoster({ celebrationId, wall, wishes, open, onClose }: SharePosterProps) {
  const [theme, setTheme] = useState<PosterThemeId>("pastel");
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const revokeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (revokeRef.current) revokeRef.current();
    };
  }, []);

  const firstName = wall.birthdayName.split(" ")[0];
  const wishCount = wall.wishCount;

  const generatePoster = useCallback(async (t: PosterThemeId, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    if (revokeRef.current) revokeRef.current();
    setPreviewUrl(null);
    setPosterBlob(null);

    try {
      const payload =
        dataMode === "mock"
          ? {
              celebrationId,
              theme: t,
              mockWall: {
                firstName,
                roomName: wall.roomName,
                roomId: wall.roomId,
                wishCount: wall.wishCount,
                revealed: wall.revealed,
                wishes: wishes ?? [],
              },
            }
          : { celebrationId, theme: t };

      const res = await fetch(`/api/wall/${celebrationId}/poster`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(err.error || "Couldn't generate poster.");
      }
      const blob = await res.blob();
      if (signal?.aborted) return;
      setPosterBlob(blob);
      const url = URL.createObjectURL(blob);
      revokeRef.current = () => URL.revokeObjectURL(url);
      setPreviewUrl(url);
    } catch (e) {
      if (signal?.aborted) return;
      setError(e instanceof Error ? e.message : "Couldn't generate poster.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [celebrationId, firstName, wall.revealed, wall.roomId, wall.roomName, wall.wishCount, wishes]);

  const themeOptions = useMemo(() => Object.values(POSTER_THEMES), []);

  useEffect(() => {
    if (!open || wishCount === 0) return;
    const ctrl = new AbortController();
    void generatePoster(theme, ctrl.signal);
    return () => ctrl.abort();
  }, [open, theme, retryTick, generatePoster, wishCount]);

  if (!open) return null;

  const handleShare = async () => {
    if (!posterBlob) return;
    try {
      await shareStoryCard(posterBlob, `bdap-${firstName}-birthday.png`, `Happy birthday ${firstName}!`);
    } catch {
      // shareStoryCard falls back to download internally
    }
    onClose();
  };

  const handleDownload = () => {
    if (!posterBlob) return;
    downloadBlob(posterBlob, `bdap-${firstName}-birthday.png`);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overflow-x-hidden bg-night/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Share birthday poster"
        className="relative mx-auto w-full max-w-[560px] flex flex-col gap-4 bg-surface rounded-[24px] p-6 shadow-2xl border border-night/10"
      >
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-lg font-bold text-plum hover:bg-surface"
          >
            ✕
          </button>
          <h2 className="font-display text-xl font-extrabold text-plum">
            {firstName}’s birthday poster
          </h2>
        </div>

        {wishCount === 0 ? (
          <EmptyState title="The wall is waiting for its first wish">
            Once a wish is posted, you can generate a poster to share.
          </EmptyState>
        ) : (
          <>
            {/* Theme picker */}
            <div className="flex flex-col gap-3">
              <label className="text-sm font-bold text-muted block">Theme</label>
              <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
                {themeOptions.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    aria-pressed={theme === t.id}
                    className={`flex flex-col items-center gap-1.5 shrink-0 w-24 rounded-xl border p-2 transition-colors ${
                      theme === t.id
                        ? "border-[2px] border-accent bg-surface"
                        : "border-line hover:bg-surface-2"
                    }`}
                  >
                    <div
                      className="w-16 h-16 rounded-xl mb-1.5 overflow-hidden border border-line/50"
                      style={{ backgroundColor: t.bg }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/poster-bg/${t.id}.jpg`}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <span
                      className={`text-xs font-bold leading-tight text-center ${
                        theme === t.id ? "text-accent" : "text-muted"
                      }`}
                    >
                      {t.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Preview */}
            <div className="flex flex-col gap-2">
              <label className="text-sm font-bold text-muted block">Preview</label>
              <div className="relative flex w-full max-w-[300px] aspect-[9/16] rounded-xl overflow-hidden border border-line bg-surface-2 mx-auto">
                {loading ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface/50">
                    <Loading label="Generating poster" />
                  </div>
                ) : error ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-danger-bg/20 p-4 text-center">
                    <p className="text-xs font-bold text-danger">{error}</p>
                    <button type="button" className="btn-secondary btn-sm" onClick={() => setRetryTick((n) => n + 1)}>
                      Try again
                    </button>
                  </div>
                ) : previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={`Birthday poster for ${firstName}`}
                    className="w-full h-full object-contain"
                    decoding="async"
                  />
                ) : null}
              </div>
              {error && <ErrorNote>{error}</ErrorNote>}
            </div>

            {/* Actions */}
            <div className="mt-2 flex flex-wrap justify-center gap-2 w-full">
              <button
                type="button"
                onClick={handleShare}
                disabled={loading || !posterBlob}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-accent bg-accent px-5 py-3 text-sm font-bold text-on-plum transition-colors disabled:opacity-50"
              >
                <ShareIcon className="text-[15px]" />
                <span>{loading ? "Generating…" : "Share poster"}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={loading || !posterBlob}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 py-3 text-sm font-bold text-plum transition-colors disabled:opacity-50 hover:bg-surface-2"
              >
                <DownloadIcon className="text-[15px]" />
                <span>Download PNG</span>
              </button>
            </div>

            <p className="mt-3 text-xs text-muted text-center">
              {loading
                ? "Hang on, drawing your poster…"
                : "Share opens your phone’s share sheet — pick Instagram Story or WhatsApp Status. On desktop it downloads the PNG."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
