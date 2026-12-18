// Brand colours as plain values, for the places CSS variables can't reach: QR codes
// drawn on canvas by the qrcode library, which takes literal colours only.
// Keep these in step with src/styles/theme.css (--ink, --surface, --accent, --line).
export const BRAND = {
  ink: "#221b3a",
  surface: "#fffdf8",
  accent: "#ff4f7b",
  line: "#efe3cf",
} as const;
