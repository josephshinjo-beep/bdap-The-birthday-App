"use client";
import { useEffect, useRef, useState } from "react";
import { Avatar, ErrorNote } from "@/components/ui";
import { data } from "@/lib/data";
import { compressImage } from "@/lib/image";

const VIEW_PX = 224;
const EXPORT_PX = 512;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const ACCEPT_RE = /^image\/(png|jpeg|webp)$/;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getPanBounds(img: HTMLImageElement, boxSize: number, zoom: number, rotation: number) {
  const swap = rotation % 180 !== 0;
  const ow = swap ? img.naturalHeight : img.naturalWidth;
  const oh = swap ? img.naturalWidth : img.naturalHeight;
  const minSide = Math.min(ow, oh);
  const scale = minSide > 0 ? (boxSize / minSide) * zoom : 1;
  return {
    scale,
    maxPanX: Math.max(0, (ow * scale - boxSize) / 2),
    maxPanY: Math.max(0, (oh * scale - boxSize) / 2),
  };
}

function drawCroppedAvatar(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxSize: number,
  zoom: number,
  rotation: number,
  panXRatio: number,
  panYRatio: number,
) {
  const { scale, maxPanX, maxPanY } = getPanBounds(img, boxSize, zoom, rotation);
  const dx = clamp(panXRatio * boxSize, -maxPanX, maxPanX);
  const dy = clamp(panYRatio * boxSize, -maxPanY, maxPanY);

  ctx.clearRect(0, 0, boxSize, boxSize);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, boxSize, boxSize);
  ctx.save();
  ctx.imageSmoothingQuality = "high";
  ctx.translate(boxSize / 2 + dx, boxSize / 2 + dy);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();
}

function loadImgFromObjectUrl(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't read that image. Try a PNG, JPG or WebP."));
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't prepare that image."))),
      type,
      quality,
    );
  });
}

export function AvatarEditor({
  name,
  url,
  onChange,
}: {
  name: string;
  url: string | null;
  onChange: () => Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const [open, setOpen] = useState(false);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [sourceName, setSourceName] = useState("avatar.png");
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 }); // in VIEW_PX coordinates

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  function revokeCurrentUrl() {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }

  function closeModal() {
    if (busy) return;
    setOpen(false);
    setImg(null);
    setError(null);
    revokeCurrentUrl();
  }

  useEffect(() => () => revokeCurrentUrl(), []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        setOpen(false);
        setImg(null);
        setError(null);
        revokeCurrentUrl();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  useEffect(() => {
    if (!open || !img || !previewRef.current) return;
    const canvas = previewRef.current;
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const size = Math.round(VIEW_PX * dpr);
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawCroppedAvatar(ctx, img, size, zoom, rotation, pan.x / VIEW_PX, pan.y / VIEW_PX);
  }, [open, img, zoom, rotation, pan]);

  function resetTransform() {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }

  async function openWithBlob(blob: Blob, filename: string) {
    revokeCurrentUrl();
    const objUrl = URL.createObjectURL(blob);
    objectUrlRef.current = objUrl;
    const loaded = await loadImgFromObjectUrl(objUrl);
    if (!loaded.naturalWidth || !loaded.naturalHeight) {
      throw new Error("That image looks empty. Try another one.");
    }
    setImg(loaded);
    setSourceName(filename);
    resetTransform();
    setError(null);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setInlineError(null);
    if (!ACCEPT_RE.test(file.type)) {
      setInlineError("Use a PNG, JPG or WebP image.");
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setInlineError("That image is too big. Pick one under 12 MB.");
      return;
    }

    setError(null);
    setOpen(true);
    try {
      await openWithBlob(file, file.name);
    } catch (err) {
      setImg(null);
      setError(err instanceof Error ? err.message : "Couldn't open that image.");
    }
  }

  async function openEditExisting() {
    if (!url) {
      fileRef.current?.click();
      return;
    }
    setInlineError(null);
    setError(null);
    setImg(null);
    setOpen(true);
    setLoadingRemote(true);
    try {
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error("Couldn't load your current photo.");
      const blob = await res.blob();
      if (!ACCEPT_RE.test(blob.type)) {
        throw new Error("Pick a photo from your device to edit it.");
      }
      await openWithBlob(blob, "avatar.jpg");
    } catch {
      setError("This photo can't be edited directly. Choose a photo from your device below.");
    } finally {
      setLoadingRemote(false);
    }
  }

  async function removePhoto() {
    if (busy) return;
    setInlineError(null);
    setBusy(true);
    try {
      await data.removeAvatar();
      await onChange();
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : "Couldn't remove photo.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCropped() {
    if (!img || busy) return;
    setBusy(true);
    setError(null);
    try {
      const out = document.createElement("canvas");
      out.width = EXPORT_PX;
      out.height = EXPORT_PX;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("This browser can't edit images.");

      drawCroppedAvatar(ctx, img, EXPORT_PX, zoom, rotation, pan.x / VIEW_PX, pan.y / VIEW_PX);

      // Export at PNG/JPEG and run through compressImage so every upload is compressed
      // within bdap's avatar size/dimension bounds.
      const blob = await canvasToBlob(out, "image/png");
      const rawFile = new File([blob], sourceName.replace(/\.[^.]+$/, "") + ".png", {
        type: "image/png",
        lastModified: Date.now(),
      });
      const compressed = await compressImage(rawFile, { maxSide: EXPORT_PX, quality: 0.82 });
      const finalFile =
        compressed.size > 180_000
          ? new File(
              [await canvasToBlob(out, "image/jpeg", 0.82)],
              sourceName.replace(/\.[^.]+$/, "") + ".jpg",
              { type: "image/jpeg", lastModified: Date.now() },
            )
          : compressed;

      await data.uploadAvatar(finalFile);
      await onChange();
      setOpen(false);
      setImg(null);
      revokeCurrentUrl();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't upload your photo.");
    } finally {
      setBusy(false);
    }
  }

  function clampPanFor(nextZoom: number, nextRotation: number, nextX: number, nextY: number) {
    if (!img) return { x: 0, y: 0 };
    const { maxPanX, maxPanY } = getPanBounds(img, VIEW_PX, nextZoom, nextRotation);
    return { x: clamp(nextX, -maxPanX, maxPanX), y: clamp(nextY, -maxPanY, maxPanY) };
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Choose profile photo"
        onChange={handleFileChange}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Avatar name={name} url={url} size={64} />
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {url ? "Change photo" : "Upload photo"}
          </button>
          {url && (
            <>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={busy}
                onClick={openEditExisting}
              >
                Edit
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm !text-danger"
                disabled={busy}
                onClick={removePhoto}
              >
                Remove
              </button>
            </>
          )}
        </div>
      </div>

      <ErrorNote>{inlineError}</ErrorNote>

      {open && (
        <div className="pay-scrim" onClick={closeModal}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="avatar-editor-title"
            className="pay-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="pay-sheet__head flex items-center justify-between gap-2">
              <h2 id="avatar-editor-title" className="font-display text-lg font-extrabold">
                Edit profile photo
              </h2>
              <button
                type="button"
                className="pay-sheet__close"
                aria-label="Close"
                disabled={busy}
                onClick={closeModal}
              >
                ✕
              </button>
            </header>

            <div className="pay-sheet__body items-center">
              {loadingRemote ? (
                <div className="skeleton h-56 w-56 rounded-full" aria-label="Loading photo" />
              ) : img ? (
                <>
                  <div
                    className="relative h-56 w-56 touch-none select-none overflow-hidden rounded-full border-2 border-plum/25 bg-surface-2 shadow-card cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
                    }}
                    onPointerMove={(e) => {
                      const d = dragRef.current;
                      if (!d) return;
                      const nextX = d.panX + (e.clientX - d.x);
                      const nextY = d.panY + (e.clientY - d.y);
                      setPan(clampPanFor(zoom, rotation, nextX, nextY));
                    }}
                    onPointerUp={() => {
                      dragRef.current = null;
                    }}
                    onPointerCancel={() => {
                      dragRef.current = null;
                    }}
                  >
                    <canvas
                      ref={previewRef}
                      className="h-full w-full pointer-events-none"
                      aria-label="Cropped profile photo preview"
                    />
                  </div>

                  <p className="hint text-center">Drag to position · compressed before upload</p>

                  <div className="flex w-full flex-col gap-3">
                    <label className="flex items-center gap-3 text-xs font-bold text-plum">
                      <span className="w-12">Zoom</span>
                      <input
                        type="range"
                        min={1}
                        max={3}
                        step={0.05}
                        value={zoom}
                        aria-label="Zoom"
                        className="w-full accent-plum"
                        onChange={(e) => {
                          const nextZoom = Number(e.target.value);
                          setZoom(nextZoom);
                          setPan((prev) => clampPanFor(nextZoom, rotation, prev.x, prev.y));
                        }}
                      />
                    </label>

                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => {
                          const nextRot = (rotation + 90) % 360;
                          setRotation(nextRot);
                          setPan((prev) => clampPanFor(zoom, nextRot, prev.x, prev.y));
                        }}
                      >
                        Rotate 90°
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={busy}
                        onClick={resetTransform}
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => fileRef.current?.click()}
                      >
                        Choose another
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-3 py-4 text-center">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => fileRef.current?.click()}
                  >
                    Choose photo from device
                  </button>
                </div>
              )}

              <ErrorNote>{error}</ErrorNote>

              <div className="flex w-full justify-end gap-2 border-t border-dashed border-line pt-3">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy}
                  onClick={closeModal}
                >
                  Cancel
                </button>
                {img && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={saveCropped}
                  >
                    {busy ? "Compressing & saving…" : "Save photo"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
