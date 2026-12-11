import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { detectQrCropFromImageData, detectQrDetailsFromImageData } from "./qr-detect";

interface MockImage {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

function makeImage(width: number, height: number, bg: [number, number, number]): MockImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    rgba[p] = bg[0];
    rgba[p + 1] = bg[1];
    rgba[p + 2] = bg[2];
    rgba[p + 3] = 255;
  }
  return { rgba, width, height };
}

function fillRect(img: MockImage, x0: number, y0: number, w: number, h: number, color: [number, number, number]) {
  const x1 = Math.min(img.width, Math.round(x0 + w));
  const y1 = Math.min(img.height, Math.round(y0 + h));
  const sx = Math.max(0, Math.round(x0));
  const sy = Math.max(0, Math.round(y0));
  for (let y = sy; y < y1; y++) {
    for (let x = sx; x < x1; x++) {
      const p = (y * img.width + x) * 4;
      img.rgba[p] = color[0];
      img.rgba[p + 1] = color[1];
      img.rgba[p + 2] = color[2];
    }
  }
}

function drawQr(
  img: MockImage,
  text: string,
  originX: number,
  originY: number,
  modulePx: number,
  { dark = [15, 15, 15] as [number, number, number], light = [255, 255, 255] as [number, number, number], centerLogo = false } = {},
) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const totalPx = size * modulePx;
  fillRect(img, originX - modulePx * 3, originY - modulePx * 3, totalPx + modulePx * 6, totalPx + modulePx * 6, light);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (qr.modules.get(r, c)) {
        fillRect(img, originX + c * modulePx, originY + r * modulePx, modulePx, modulePx, dark);
      }
    }
  }
  if (centerLogo) {
    // Simulate a GPay/PhonePe center app badge covering the middle 20% of the QR.
    const logoSize = Math.round(totalPx * 0.18);
    const lx = originX + (totalPx - logoSize) / 2;
    const ly = originY + (totalPx - logoSize) / 2;
    fillRect(img, lx, ly, logoSize, logoSize, [70, 90, 220]);
  }
  return totalPx;
}

describe("detectQrCropFromImageData", () => {
  it("detects a UPI QR inside a tall phone screenshot and crops 1:1 square around it", () => {
    const img = makeImage(540, 1100, [244, 246, 250]);
    // Header & footer UI chrome like a UPI app screenshot
    fillRect(img, 0, 0, 540, 120, [36, 28, 72]);
    fillRect(img, 80, 920, 380, 70, [46, 196, 160]);

    const qrSize = drawQr(img, "upi://pay?pa=abhi@okaxis&pn=Abhi", 145, 360, 8, { centerLogo: true });
    const crop = detectQrCropFromImageData(img.rgba, img.width, img.height);

    expect(crop).not.toBeNull();
    expect(crop!.size).toBeGreaterThan(qrSize);
    expect(crop!.size).toBeLessThan(qrSize * 1.45);
    // QR box [145 .. 145+qrSize, 360 .. 360+qrSize] must lie completely inside the square crop.
    expect(crop!.x).toBeLessThanOrEqual(145);
    expect(crop!.y).toBeLessThanOrEqual(360);
    expect(crop!.x + crop!.size).toBeGreaterThanOrEqual(145 + qrSize);
    expect(crop!.y + crop!.size).toBeGreaterThanOrEqual(360 + qrSize);
  });

  it("detects a QR inside a dark-mode screenshot", () => {
    const img = makeImage(540, 1000, [18, 18, 22]);
    const qrSize = drawQr(img, "upi://pay?pa=class@ybl&pn=Class", 150, 340, 8);
    const crop = detectQrCropFromImageData(img.rgba, img.width, img.height);

    expect(crop).not.toBeNull();
    expect(crop!.x).toBeLessThanOrEqual(150);
    expect(crop!.y).toBeLessThanOrEqual(340);
    expect(crop!.x + crop!.size).toBeGreaterThanOrEqual(150 + qrSize);
    expect(crop!.y + crop!.size).toBeGreaterThanOrEqual(340 + qrSize);
  });

  it("detects an inverted light-on-dark QR code", () => {
    const img = makeImage(420, 420, [16, 16, 20]);
    const qrSize = drawQr(img, "upi://pay?pa=dark@okicici&pn=Dark", 90, 90, 8, {
      dark: [245, 245, 245],
      light: [16, 16, 20],
    });
    const crop = detectQrCropFromImageData(img.rgba, img.width, img.height);

    expect(crop).not.toBeNull();
    expect(crop!.x).toBeLessThanOrEqual(90);
    expect(crop!.y).toBeLessThanOrEqual(90);
    expect(crop!.x + crop!.size).toBeGreaterThanOrEqual(90 + qrSize);
    expect(crop!.y + crop!.size).toBeGreaterThanOrEqual(90 + qrSize);
  });

  it("rejects non-QR images (blank, gradients, stripes, random noise)", () => {
    const blank = makeImage(400, 400, [255, 255, 255]);
    expect(detectQrCropFromImageData(blank.rgba, blank.width, blank.height)).toBeNull();

    const stripes = makeImage(400, 400, [255, 255, 255]);
    for (let y = 20; y < 380; y += 24) {
      fillRect(stripes, 40, y, 320, 10, [20, 20, 20]);
    }
    expect(detectQrCropFromImageData(stripes.rgba, stripes.width, stripes.height)).toBeNull();

    const noise = makeImage(320, 320, [128, 128, 128]);
    let seed = 42;
    for (let i = 0; i < noise.rgba.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = seed & 255;
      noise.rgba[i] = v;
      noise.rgba[i + 1] = v;
      noise.rgba[i + 2] = v;
    }
    expect(detectQrCropFromImageData(noise.rgba, noise.width, noise.height)).toBeNull();
  });

  it("decodes the UPI payload string from a screenshot without BarcodeDetector", () => {
    const img = makeImage(540, 1000, [244, 246, 250]);
    const payload = "upi://pay?pa=abhi.k@okaxis&pn=Abhi%20K&cu=INR";
    drawQr(img, payload, 140, 320, 8);
    const details = detectQrDetailsFromImageData(img.rgba, img.width, img.height);

    expect(details).not.toBeNull();
    expect(details!.rawValue).toBe(payload);
  });

  it("recovers and decodes a UPI QR with a small center damage/logo via Reed-Solomon", () => {
    const img = makeImage(500, 500, [255, 255, 255]);
    const payload = "upi://pay?pa=riya@ybl&pn=Riya&cu=INR";
    const qrSize = drawQr(img, payload, 100, 100, 8);
    // Cover a small patch near center (~2 modules) to exercise RS error correction.
    fillRect(img, 100 + qrSize / 2 - 8, 100 + qrSize / 2 - 8, 16, 16, [255, 255, 255]);
    const details = detectQrDetailsFromImageData(img.rgba, img.width, img.height);

    expect(details).not.toBeNull();
    expect(details!.rawValue).toBe(payload);
  });
});
