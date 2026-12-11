"use client";
// Detect a QR code in an uploaded image/screenshot, crop it to a 1:1 square
// with an ISO quiet zone, and reject images that do not contain a QR code.

import { decodeQrFromTriplet } from "@/lib/qr-decode";
import { parseUpiQrPayload } from "@/lib/upi";

export interface QrCropRect {
  x: number;
  y: number;
  size: number;
}

export interface QrDetailsResult {
  crop: QrCropRect;
  rawValue: string | null;
}

export interface QrProcessResult {
  file: File;
  upiId: string | null;
  payeeName: string | null;
  decoded: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface FinderCandidate extends Point {
  unit: number;
  hits: number;
}

const MAX_SCAN_SIDE = 800;
const OUTPUT_SIZE = 600;
const OUTPUT_QUALITY = 0.86;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const BLOCK_SIZE = 8;

function matchesFinderRatio(counts: [number, number, number, number, number]): number | null {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 14) return null;
  const unit = total / 7;
  const min1 = unit * 0.38;
  const max1 = unit * 1.8;
  if (
    counts[0] < min1 || counts[0] > max1 ||
    counts[1] < min1 || counts[1] > max1 ||
    counts[3] < min1 || counts[3] > max1 ||
    counts[4] < min1 || counts[4] > max1
  ) {
    return null;
  }
  if (counts[2] < unit * 1.85 || counts[2] > unit * 4.2) return null;
  return unit;
}

function binarizeAdaptive(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, inverted: boolean): Uint8Array {
  const n = width * height;
  const lum = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = (77 * rgba[p]! + 150 * rgba[p + 1]! + 29 * rgba[p + 2]!) >> 8;
    lum[i] = inverted ? 255 - y : y;
  }

  const bw = Math.ceil(width / BLOCK_SIZE);
  const bh = Math.ceil(height / BLOCK_SIZE);
  const blockMean = new Uint8Array(bw * bh);
  const blockMin = new Uint8Array(bw * bh);
  const blockMax = new Uint8Array(bw * bh);

  for (let by = 0; by < bh; by++) {
    const y0 = by * BLOCK_SIZE;
    const y1 = Math.min(height, y0 + BLOCK_SIZE);
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK_SIZE;
      const x1 = Math.min(width, x0 + BLOCK_SIZE);
      let sum = 0;
      let count = 0;
      let mn = 255;
      let mx = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) {
          const v = lum[row + x]!;
          sum += v;
          if (v < mn) mn = v;
          if (v > mx) mx = v;
          count++;
        }
      }
      const idx = by * bw + bx;
      blockMean[idx] = count ? Math.round(sum / count) : 128;
      blockMin[idx] = mn;
      blockMax[idx] = mx;
    }
  }

  const bits = new Uint8Array(n);
  for (let by = 0; by < bh; by++) {
    const y0 = by * BLOCK_SIZE;
    const y1 = Math.min(height, y0 + BLOCK_SIZE);
    const ny0 = Math.max(0, by - 2);
    const ny1 = Math.min(bh - 1, by + 2);
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK_SIZE;
      const x1 = Math.min(width, x0 + BLOCK_SIZE);
      const nx0 = Math.max(0, bx - 2);
      const nx1 = Math.min(bw - 1, bx + 2);

      let sum = 0;
      let cnt = 0;
      let mn = 255;
      let mx = 0;
      for (let ny = ny0; ny <= ny1; ny++) {
        const row = ny * bw;
        for (let nx = nx0; nx <= nx1; nx++) {
          const idx = row + nx;
          sum += blockMean[idx]!;
          if (blockMin[idx]! < mn) mn = blockMin[idx]!;
          if (blockMax[idx]! > mx) mx = blockMax[idx]!;
          cnt++;
        }
      }
      // Uniform flat regions must never create spurious dark patterns.
      if (mx - mn < 24) continue;
      const thresh = sum / cnt - 4;
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) {
          if (lum[row + x]! < thresh) bits[row + x] = 1;
        }
      }
    }
  }
  return bits;
}

function crossCheckLine(
  bits: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  dx: number,
  dy: number,
  maxCount: number,
  origTotal: number,
): { centerX: number; centerY: number; unit: number } | null {
  const c: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let x = startX;
  let y = startY;

  const inside = (px: number, py: number) => px >= 0 && px < width && py >= 0 && py < height;
  if (!inside(x, y) || bits[y * width + x] !== 1) return null;

  // Walk backward through center (c[2]), inner light (c[1]), outer dark (c[0]).
  while (inside(x, y) && bits[y * width + x] === 1 && c[2] <= maxCount) {
    c[2]++;
    x -= dx;
    y -= dy;
  }
  if (!inside(x, y) || c[2] > maxCount) return null;
  while (inside(x, y) && bits[y * width + x] === 0 && c[1] <= maxCount) {
    c[1]++;
    x -= dx;
    y -= dy;
  }
  if (!inside(x, y) || c[1] > maxCount) return null;
  while (inside(x, y) && bits[y * width + x] === 1 && c[0] <= maxCount) {
    c[0]++;
    x -= dx;
    y -= dy;
  }
  if (c[0] === 0 || c[0] > maxCount) return null;

  // Walk forward from start through center (c[2]), inner light (c[3]), outer dark (c[4]).
  x = startX + dx;
  y = startY + dy;
  while (inside(x, y) && bits[y * width + x] === 1 && c[2] <= maxCount) {
    c[2]++;
    x += dx;
    y += dy;
  }
  if (!inside(x, y) || c[2] > maxCount) return null;
  while (inside(x, y) && bits[y * width + x] === 0 && c[3] <= maxCount) {
    c[3]++;
    x += dx;
    y += dy;
  }
  if (!inside(x, y) || c[3] > maxCount) return null;
  while (inside(x, y) && bits[y * width + x] === 1 && c[4] <= maxCount) {
    c[4]++;
    x += dx;
    y += dy;
  }
  if (c[4] === 0 || c[4] > maxCount) return null;

  const total = c[0] + c[1] + c[2] + c[3] + c[4];
  if (5 * Math.abs(total - origTotal) >= 2 * origTotal) return null;

  const unit = matchesFinderRatio(c);
  if (unit === null) return null;

  const half = c[4] + c[3] + c[2] / 2;
  // x, y stepped one past the end of c[4].
  const centerX = x - dx * (half + 0.5);
  const centerY = y - dy * (half + 0.5);
  return { centerX, centerY, unit };
}

function findFinderCandidates(bits: Uint8Array, width: number, height: number): FinderCandidate[] {
  const candidates: FinderCandidate[] = [];
  const step = Math.min(width, height) >= 300 ? 2 : 1;

  for (let y = 0; y < height; y += step) {
    const state: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let current = 0;
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const dark = bits[row + x] === 1;
      if (dark) {
        if ((current & 1) === 1) current++;
        state[current]!++;
      } else {
        if ((current & 1) === 0) {
          if (current === 4) {
            const hUnit = matchesFinderRatio(state);
            if (hUnit !== null) {
              const total = state[0] + state[1] + state[2] + state[3] + state[4];
              const cx = Math.round(x - state[4] - state[3] - state[2] / 2);
              const maxCount = Math.ceil(total * 0.6);
              const v = crossCheckLine(bits, width, height, cx, y, 0, 1, maxCount, total);
              if (v) {
                const h2 = crossCheckLine(bits, width, height, Math.round(v.centerX), Math.round(v.centerY), 1, 0, maxCount, total);
                if (h2) {
                  const diag = crossCheckLine(bits, width, height, Math.round(h2.centerX), Math.round(v.centerY), 1, 1, maxCount, total);
                  if (diag) {
                    const avgUnit = (hUnit + v.unit + h2.unit + diag.unit) / 4;
                    const fx = h2.centerX;
                    const fy = v.centerY;
                    let merged = false;
                    for (const cand of candidates) {
                      if (Math.hypot(cand.x - fx, cand.y - fy) <= avgUnit * 3 && Math.abs(cand.unit - avgUnit) <= Math.max(2, avgUnit)) {
                        const n = cand.hits + 1;
                        cand.x = (cand.x * cand.hits + fx) / n;
                        cand.y = (cand.y * cand.hits + fy) / n;
                        cand.unit = (cand.unit * cand.hits + avgUnit) / n;
                        cand.hits = n;
                        merged = true;
                        break;
                      }
                    }
                    if (!merged) candidates.push({ x: fx, y: fy, unit: avgUnit, hits: 1 });
                  }
                }
              }
            }
            state[0] = state[2];
            state[1] = state[3];
            state[2] = state[4];
            state[3] = 1;
            state[4] = 0;
            current = 3;
          } else {
            current++;
            state[current]!++;
          }
        } else {
          state[current]!++;
        }
      }
    }
  }

  return candidates.sort((a, b) => b.hits - a.hits).slice(0, 20);
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function interiorDensityOk(bits: Uint8Array, width: number, height: number, tl: Point, b: Point, c: Point): boolean {
  let dark = 0;
  let total = 0;
  for (let i = 1; i <= 5; i++) {
    const u = i / 6;
    for (let j = 1; j <= 5; j++) {
      const v = j / 6;
      const x = Math.round(tl.x + u * (b.x - tl.x) + v * (c.x - tl.x));
      const y = Math.round(tl.y + u * (b.y - tl.y) + v * (c.y - tl.y));
      if (x >= 0 && x < width && y >= 0 && y < height) {
        if (bits[y * width + x] === 1) dark++;
        total++;
      }
    }
  }
  if (total < 15) return false;
  const ratio = dark / total;
  return ratio >= 0.15 && ratio <= 0.85;
}

interface TripletMatch {
  crop: QrCropRect;
  tl: FinderCandidate;
  b: FinderCandidate;
  c: FinderCandidate;
  avgUnit: number;
}

function findBestTripletCrop(bits: Uint8Array, width: number, height: number): TripletMatch | null {
  const cands = findFinderCandidates(bits, width, height);
  if (cands.length < 3) return null;

  let bestScore = -1;
  let bestMatch: TripletMatch | null = null;

  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      for (let k = j + 1; k < cands.length; k++) {
        const p1 = cands[i]!;
        const p2 = cands[j]!;
        const p3 = cands[k]!;

        const minU = Math.min(p1.unit, p2.unit, p3.unit);
        const maxU = Math.max(p1.unit, p2.unit, p3.unit);
        if (maxU > minU * 1.65) continue;

        const d12 = dist(p1, p2);
        const d13 = dist(p1, p3);
        const d23 = dist(p2, p3);

        // The vertex opposite the longest edge is Top-Left.
        let tl: FinderCandidate;
        let b: FinderCandidate;
        let c: FinderCandidate;
        if (d23 >= d12 && d23 >= d13) {
          tl = p1;
          b = p2;
          c = p3;
        } else if (d13 >= d12 && d13 >= d23) {
          tl = p2;
          b = p1;
          c = p3;
        } else {
          tl = p3;
          b = p1;
          c = p2;
        }

        const leg1 = dist(tl, b);
        const leg2 = dist(tl, c);
        if (Math.min(leg1, leg2) < 28) continue;
        if (Math.abs(leg1 - leg2) > Math.max(leg1, leg2) * 0.24) continue;

        const avgU = (p1.unit + p2.unit + p3.unit) / 3;
        const modulesBetween = (leg1 + leg2) / (2 * avgU);
        if (modulesBetween < 10 || modulesBetween > 185) continue;

        const dot = (b.x - tl.x) * (c.x - tl.x) + (b.y - tl.y) * (c.y - tl.y);
        const cos = dot / (leg1 * leg2);
        if (Math.abs(cos) > 0.28) continue;

        if (!interiorDensityOk(bits, width, height, tl, b, c)) continue;

        const score = (p1.hits + p2.hits + p3.hits) * 100 - Math.abs(cos) * 50;
        if (score > bestScore) {
          bestScore = score;
          const br: Point = { x: b.x + c.x - tl.x, y: b.y + c.y - tl.y };
          // Center-to-outer-module is 3.5 modules, plus 3.5 modules quiet zone = 7 modules.
          const pad = avgU * 7;
          const minX = Math.min(tl.x, b.x, c.x, br.x) - pad;
          const maxX = Math.max(tl.x, b.x, c.x, br.x) + pad;
          const minY = Math.min(tl.y, b.y, c.y, br.y) - pad;
          const maxY = Math.max(tl.y, b.y, c.y, br.y) + pad;
          const cx = (minX + maxX) / 2;
          const cy = (minY + maxY) / 2;
          const size = Math.max(maxX - minX, maxY - minY);
          bestMatch = {
            crop: { x: cx - size / 2, y: cy - size / 2, size },
            tl,
            b,
            c,
            avgUnit: avgU,
          };
        }
      }
    }
  }

  return bestMatch;
}

/**
 * Pure pixel QR detector + decoder (testable outside the browser).
 * Returns the 1:1 square crop box and decoded text (if error correction succeeded).
 */
export function detectQrDetailsFromImageData(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): QrDetailsResult | null {
  if (width < 40 || height < 40) return null;
  const darkBits = binarizeAdaptive(rgba, width, height, false);
  const normal = findBestTripletCrop(darkBits, width, height);
  if (normal) {
    return {
      crop: normal.crop,
      rawValue: decodeQrFromTriplet(darkBits, width, height, normal.tl, normal.b, normal.c, normal.avgUnit),
    };
  }

  // Support inverted (light-on-dark) QR codes if normal polarity found nothing.
  const lightBits = binarizeAdaptive(rgba, width, height, true);
  const inverted = findBestTripletCrop(lightBits, width, height);
  if (inverted) {
    return {
      crop: inverted.crop,
      rawValue: decodeQrFromTriplet(lightBits, width, height, inverted.tl, inverted.b, inverted.c, inverted.avgUnit),
    };
  }
  return null;
}

/**
 * Pure pixel QR finder detector (testable outside the browser).
 * Returns a 1:1 square crop box in pixel coordinates, or null if no QR is found.
 */
export function detectQrCropFromImageData(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): QrCropRect | null {
  return detectQrDetailsFromImageData(rgba, width, height)?.crop ?? null;
}

interface DetectedBarcodeLike {
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
  cornerPoints?: { x: number; y: number }[];
}

function cropFromBarcode(barcode: DetectedBarcodeLike): QrCropRect | null {
  if (!barcode.rawValue) return null;
  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;

  if (barcode.cornerPoints && barcode.cornerPoints.length >= 4) {
    const xs = barcode.cornerPoints.map((p) => p.x);
    const ys = barcode.cornerPoints.map((p) => p.y);
    minX = Math.min(...xs);
    maxX = Math.max(...xs);
    minY = Math.min(...ys);
    maxY = Math.max(...ys);
  } else if (barcode.boundingBox && barcode.boundingBox.width > 0 && barcode.boundingBox.height > 0) {
    minX = barcode.boundingBox.x;
    maxX = barcode.boundingBox.x + barcode.boundingBox.width;
    minY = barcode.boundingBox.y;
    maxY = barcode.boundingBox.y + barcode.boundingBox.height;
  } else {
    return null;
  }

  const qrSide = Math.max(maxX - minX, maxY - minY);
  if (qrSide < 20) return null;
  const pad = qrSide * 0.12;
  const size = qrSide + pad * 2;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { x: cx - size / 2, y: cy - size / 2, size };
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

function encodeSquareCrop(img: HTMLImageElement, crop: QrCropRect): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT_SIZE;
  canvas.height = OUTPUT_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't crop QR images.");

  // White background preserves a clean quiet zone even if the source crop clips an edge.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  ctx.imageSmoothingQuality = "high";

  const sx = Math.max(0, crop.x);
  const sy = Math.max(0, crop.y);
  const sx2 = Math.min(img.naturalWidth, crop.x + crop.size);
  const sy2 = Math.min(img.naturalHeight, crop.y + crop.size);
  const sw = Math.max(1, sx2 - sx);
  const sh = Math.max(1, sy2 - sy);

  const scale = OUTPUT_SIZE / crop.size;
  const dx = (sx - crop.x) * scale;
  const dy = (sy - crop.y) * scale;
  const dw = sw * scale;
  const dh = sh * scale;

  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't prepare that QR image."))),
      "image/jpeg",
      OUTPUT_QUALITY,
    );
  });
}

/**
 * Verify that `file` contains a UPI QR code, crop tightly to a 1:1 square with
 * quiet-zone padding, decode UPI ID / payee name when readable, and compress
 * for storage/egress efficiency. Rejects non-QR or non-UPI QR images.
 */
export async function processQrImage(file: File): Promise<QrProcessResult> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error("Use a PNG, JPG or WebP image.");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("That image is too big. Pick one under 12 MB.");
  }

  const { img, release } = await loadImage(file);
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error("That image looks empty. Try another one.");

    let crop: QrCropRect | null = null;
    let rawValue: string | null = null;

    // 1. Native BarcodeDetector when available (Chrome, Edge, Android).
    const BD = (globalThis as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (src: CanvasImageSource) => Promise<DetectedBarcodeLike[]> } }).BarcodeDetector;
    if (typeof BD === "function") {
      try {
        const detector = new BD({ formats: ["qr_code"] });
        const found = await detector.detect(img);
        for (const item of found) {
          const candidate = cropFromBarcode(item);
          if (candidate && (!crop || candidate.size > crop.size)) {
            crop = candidate;
            rawValue = item.rawValue ?? null;
          }
        }
      } catch {
        // Fall through to pure-JS finder detector + decoder.
      }
    }

    // 2. Pure-TS adaptive finder-pattern detector + decoder (iOS Safari, Firefox, dark-mode fallback).
    if (!crop || !rawValue) {
      const scanScale = Math.min(1, MAX_SCAN_SIDE / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * scanScale));
      const sh = Math.max(1, Math.round(h * scanScale));
      const scanCanvas = document.createElement("canvas");
      scanCanvas.width = sw;
      scanCanvas.height = sh;
      const sctx = scanCanvas.getContext("2d");
      if (!sctx) throw new Error("This browser can't inspect QR images.");
      sctx.drawImage(img, 0, 0, sw, sh);
      const { data } = sctx.getImageData(0, 0, sw, sh);
      const scanned = detectQrDetailsFromImageData(data, sw, sh);
      if (scanned) {
        if (!crop) {
          crop = {
            x: scanned.crop.x / scanScale,
            y: scanned.crop.y / scanScale,
            size: scanned.crop.size / scanScale,
          };
        }
        if (!rawValue && scanned.rawValue) {
          rawValue = scanned.rawValue;
        }
      }
    }

    if (!crop) {
      throw new Error("No QR code found in that image. Upload a clear UPI QR image or screenshot.");
    }

    let upiId: string | null = null;
    let payeeName: string | null = null;
    let decoded = false;
    if (rawValue) {
      const parsed = parseUpiQrPayload(rawValue);
      if (!parsed) {
        throw new Error("That QR code isn't a UPI payment QR. Upload a UPI QR image or screenshot.");
      }
      upiId = parsed.upiId;
      payeeName = parsed.payeeName;
      decoded = true;
    }

    const blob = await encodeSquareCrop(img, crop);
    const base = file.name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "-").slice(0, 40) || "qr";
    const outFile = new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
    return { file: outFile, upiId, payeeName, decoded };
  } finally {
    release();
  }
}

export async function detectAndCropQr(file: File): Promise<File> {
  const res = await processQrImage(file);
  return res.file;
}
