"use client";
// Downscale a photo or sticker in the browser before it goes to Supabase Storage.
// Keeps wall uploads small (and fast on a phone) without a server round trip.
import { detectImageType } from "./image-bytes";

const PHOTO_MAX_SIDE = 1280;
const PHOTO_QUALITY = 0.82;
const KEEP_ORIGINAL_UNDER = 300 * 1024;

export interface CompressOptions {
  maxSide?: number;
  quality?: number;
  /** Always run resize/re-encode (e.g. QR codes), skipping the 300 KB bypass. */
  always?: boolean;
}

function loadImage(file: File): Promise<{ img: HTMLImageElement; release: () => void }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ img, release: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't read that image. Try a PNG, JPG or WebP."));
    };
    img.src = url;
  });
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't prepare that image."))),
      type,
      quality,
    );
  });
}

/** Scan a few pixels for transparency (stickers), so photos can become JPEGs. */
function hasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const { data } = ctx.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 36) {
    if ((data[i] ?? 255) < 250) return true;
  }
  return false;
}

/** Draw at a given size; flatten onto white only when the output is JPEG. */
function paint(img: HTMLImageElement, width: number, height: number, transparent: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize images.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  if (!transparent) {
    // JPEG has no alpha: put white behind the image instead of black.
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
  }
  return canvas;
}

function renamed(name: string, type: string): string {
  const base = name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "-").slice(0, 40) || "photo";
  return `${base}.${type === "image/png" ? "png" : "jpg"}`;
}

/** Shrink an image to a sensible size, keeping PNG transparency for stickers. */
export async function compressImage(file: File, opts: CompressOptions = {}): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error("Use a PNG, JPG or WebP image.");
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("That image is too big. Pick one under 12 MB.");
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detected = detectImageType(head);
  if (!detected) {
    throw new Error("Use a valid PNG, JPG or WebP image.");
  }

  const maxSide = opts.maxSide ?? PHOTO_MAX_SIDE;
  const quality = opts.quality ?? PHOTO_QUALITY;
  const { img, release } = await loadImage(file);
  try {
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest) throw new Error("That image looks empty. Try another one.");
    // Already small: leave it alone (a small sticker keeps its exact pixels).
    if (!opts.always && longest <= maxSide && file.size <= KEEP_ORIGINAL_UNDER) return file;

    const scale = Math.min(1, maxSide / longest);
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    // Only PNGs can carry transparency; photos (and opaque PNGs) become JPEGs.
    let transparent = false;
    if (detected.mime === "image/png") {
      const probe = paint(img, width, height, true);
      transparent = hasTransparency(probe.getContext("2d")!, width, height);
    }
    const type = transparent ? "image/png" : "image/jpeg";
    let blob = await encode(paint(img, width, height, transparent), type, quality);

    // A very detailed photo can still be large: try once more, smaller.
    if (blob.size > 1_500_000 && longest > 900) {
      const retryScale = Math.min(1, 900 / longest);
      const retryWidth = Math.max(1, Math.round(img.naturalWidth * retryScale));
      const retryHeight = Math.max(1, Math.round(img.naturalHeight * retryScale));
      blob = await encode(paint(img, retryWidth, retryHeight, transparent), type, Math.min(quality, 0.72));
    }
    if (opts.always && longest <= maxSide && blob.size >= file.size) return file;
    return new File([blob], renamed(file.name, type), { type, lastModified: Date.now() });
  } finally {
    release();
  }
}
