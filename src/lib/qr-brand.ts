// Dynamic UPI QR code generator with a centered "bdap" wordmark badge.
// Generated client-side only — never uploaded or stored in the database.
// Uses errorCorrectionLevel "H" (30% recovery) so scanners read reliably around
// the small centered logo pill (~3.6% of total QR area).
import QRCode from "qrcode";
import { BRAND } from "@/styles/brand-colors";

const QR_SIZE = 480;

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function generateBrandedQrDataUrl(link: string): Promise<string> {
  if (typeof document === "undefined") {
    return QRCode.toDataURL(link, {
      margin: 2,
      width: QR_SIZE,
      errorCorrectionLevel: "H",
      color: { dark: BRAND.ink, light: BRAND.surface },
    });
  }

  const canvas = document.createElement("canvas");
  await QRCode.toCanvas(canvas, link, {
    margin: 2,
    width: QR_SIZE,
    errorCorrectionLevel: "H",
    color: { dark: BRAND.ink, light: BRAND.surface },
  });

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas.toDataURL("image/png");

  const size = canvas.width;
  const badgeW = Math.round(size * 0.28);
  const badgeH = Math.round(size * 0.13);
  const pad = Math.round(size * 0.015);
  const x = (size - badgeW) / 2;
  const y = (size - badgeH) / 2;

  // Clear quiet halo behind the badge so adjacent QR modules don't crowd it.
  ctx.fillStyle = BRAND.surface;
  drawRoundedRect(ctx, x - pad, y - pad, badgeW + pad * 2, badgeH + pad * 2, Math.round((badgeH + pad * 2) * 0.34));
  ctx.fill();

  // Crisp bordered badge.
  drawRoundedRect(ctx, x, y, badgeW, badgeH, Math.round(badgeH * 0.32));
  ctx.fillStyle = BRAND.surface;
  ctx.fill();
  ctx.lineWidth = Math.max(2, Math.round(size * 0.006));
  ctx.strokeStyle = BRAND.line;
  ctx.stroke();

  // Centered two-tone "bdap" wordmark.
  const fontSize = Math.round(size * 0.068);
  ctx.font = `800 ${fontSize}px "Fredoka", ui-rounded, "Nunito", system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const bdWidth = ctx.measureText("bd").width;
  const apWidth = ctx.measureText("ap").width;
  const textX = (size - (bdWidth + apWidth)) / 2;
  const textY = size / 2 + Math.round(size * 0.003);

  ctx.fillStyle = BRAND.ink;
  ctx.fillText("bd", textX, textY);
  ctx.fillStyle = BRAND.accent;
  ctx.fillText("ap", textX + bdWidth, textY);

  return canvas.toDataURL("image/png");
}
