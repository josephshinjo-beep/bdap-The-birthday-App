// Brand colours as plain values, for the one place CSS variables can't reach: QR codes
// drawn by the qrcode library, which takes literal colours only.
// Keep these in step with src/styles/theme.css (--ink, --surface).
export const BRAND = {
  ink: "#221b3a",
  surface: "#fffdf8",
} as const;
