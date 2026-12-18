// UPI rotation and payment links. pickUpiAccount mirrors the SQL in open_surprise().

export interface RotationAccount {
  id: string;
  ownerUserId: string | null;
  sortOrder: number;
  active: boolean;
  /** People already assigned to this account for this celebration. */
  assignedCount: number;
}

export interface RotationResult {
  accountId: string | null;
  /** True when every eligible account already had payersPerUpi people. */
  allFull: boolean;
}

/** Divide eligible payers evenly across active eligible UPI IDs (at least 1 per UPI ID). */
export function autoPayersPerUpi(eligiblePayerCount: number, eligibleUpiCount: number): number {
  if (eligibleUpiCount <= 0) return 1;
  return Math.max(1, Math.ceil(Math.max(1, eligiblePayerCount) / eligibleUpiCount));
}

/**
 * Pick the UPI account for the next payer of a celebration.
 * 1. Skip inactive accounts and any account owned by the birthday person.
 * 2. Fill accounts in sort order until each has `payersPerUpi` people.
 * 3. When all are full, use the least-filled one (ties by sort order) and report allFull.
 */
export function pickUpiAccount(
  accounts: RotationAccount[],
  birthdayUserId: string,
  payersPerUpi: number,
): RotationResult {
  const eligible = accounts
    .filter((a) => a.active && a.ownerUserId !== birthdayUserId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (eligible.length === 0) return { accountId: null, allFull: false };

  const open = eligible.find((a) => a.assignedCount < payersPerUpi);
  if (open) return { accountId: open.id, allFull: false };

  const least = eligible.reduce((best, a) => (a.assignedCount < best.assignedCount ? a : best));
  return { accountId: least.id, allFull: true };
}

export interface UpiLinkInput {
  upiId: string;
  payeeName: string;
  /** Rupees. Omit for "any amount" rooms. */
  amount?: number | null;
  note?: string;
}

/** Payee name and note in the plain characters every UPI app accepts (letters, digits, spaces, . , - _). */
function upiText(value: string, max: number): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // accents off: "José" -> "Jose"
    .replace(/[^A-Za-z0-9 .,_-]/g, " ") // emoji, "·", "&", "'" and the like
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * upi://pay?pa=<upi>&pn=<payee>&am=<amount>&cu=INR&tn=<note>, as in NPCI's UPI linking
 * spec. The UPI ID goes in as is: several UPI apps don't decode "%40" back to "@", read
 * an invalid UPI ID and fail with "payment cannot be done". Name and note are kept to
 * plain characters for the same reason.
 */
export function buildUpiLink({ upiId, payeeName, amount, note }: UpiLinkInput): string {
  const params: string[] = [`pa=${upiId.trim()}`, `pn=${encodeURIComponent(upiText(payeeName, 50) || "Payee")}`];
  if (amount != null && amount > 0) params.push(`am=${amount.toFixed(2)}`);
  params.push("cu=INR");
  const tn = note ? upiText(note, 40) : "";
  if (tn) params.push(`tn=${encodeURIComponent(tn)}`);
  return "upi://pay?" + params.join("&");
}

// Same rule as the room_upi_accounts check constraint in the database.
export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,64}$/;

export function isValidUpiId(value: string): boolean {
  const v = value.trim();
  return v.length <= 320 && UPI_ID_PATTERN.test(v);
}

export interface ParsedUpiQr {
  upiId: string | null;
  payeeName: string | null;
}

function cleanPayeeName(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, " ").trim().slice(0, 80);
  return cleaned || null;
}

function parseEmvTlv(raw: string): Map<string, string> {
  const tags = new Map<string, string>();
  let i = 0;
  while (i + 4 <= raw.length) {
    const tag = raw.slice(i, i + 2);
    const lenStr = raw.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) break;
    const len = Number(lenStr);
    const end = i + 4 + len;
    if (end > raw.length) break;
    tags.set(tag, raw.slice(i + 4, end));
    i = end;
  }
  return tags;
}

/**
 * Parse a decoded QR string from an NPCI UPI URI (`upi://pay?pa=...&pn=...`)
 * or EMVCo/BharatQR payload (`000201...`). Returns null for non-UPI QRs.
 */
export function parseUpiQrPayload(raw: string): ParsedUpiQr | null {
  const text = raw.trim();
  if (!text) return null;

  if (/^upi:\/\//i.test(text)) {
    const qAt = text.indexOf("?");
    if (qAt === -1) return null;
    const params = new URLSearchParams(text.slice(qAt + 1));
    const pa = params.get("pa")?.trim() ?? "";
    const upiId = isValidUpiId(pa) ? pa : null;
    const payeeName = cleanPayeeName(params.get("pn"));
    if (!upiId && !payeeName) return null;
    return { upiId, payeeName };
  }

  // EMVCo / BharatQR starts with Payload Format Indicator "000201".
  if (text.startsWith("000201")) {
    const top = parseEmvTlv(text);
    if (top.size === 0) return null;
    let upiId: string | null = null;
    for (let t = 26; t <= 51; t++) {
      const val = top.get(String(t));
      if (!val) continue;
      const sub = parseEmvTlv(val);
      for (const candidate of sub.values()) {
        const trimmed = candidate.trim();
        if (isValidUpiId(trimmed)) {
          upiId = trimmed;
          break;
        }
      }
      if (upiId) break;
    }
    const payeeName = cleanPayeeName(top.get("59"));
    if (!upiId) return null;
    return { upiId, payeeName };
  }

  return null;
}

/** "₹900" */
export function formatRupees(amount: number): string {
  return "₹" + amount.toLocaleString("en-IN");
}

/** Navi's Android app id. Navi lets a link pay a personal UPI ID that other apps block. */
export const NAVI_PACKAGE = "com.naviapp";

/**
 * Opens a upi:// link in Navi on Android (an intent link pinned to Navi's package; the
 * Play Store opens if Navi isn't installed). Elsewhere it returns the plain link.
 */
export function naviLink(upiLink: string, android: boolean): string {
  if (!android || !upiLink.startsWith("upi://")) return upiLink;
  return `intent://${upiLink.slice("upi://".length)}#Intent;scheme=upi;package=${NAVI_PACKAGE};end`;
}

export interface UpiApp {
  id: string;
  name: string;
  /** Android package, for intent links pinned to this app. */
  package: string;
  /** Brand colour for the initial avatar (no logo assets). */
  color: string;
  initial: string;
  /**
   * True when the app usually completes a link payment to a personal UPI ID.
   * GPay/PhonePe/Paytm block those (UPI Risk Policy, Apr 2024) — the sheet
   * copies the UPI ID first so the payer can paste it inside the app instead.
   */
  prefillWorks: boolean;
  /** Browsable deep-link scheme the app registers (for just opening it). */
  scheme: string;
  /**
   * Host/path the app's browsable activity expects after the scheme.
   * Google Pay needs tez://upi/pay — a bare tez://open does not resolve
   * and Chrome leaves the payer on the page / Play Store.
   */
  openPath: string;
  /** Self-hosted official brand mark (public/upi-icons). */
  icon: string;
  /**
   * PaymentRequest payment-method identifier for best-effort installed
   * detection via canMakePayment (Android Chrome). Null when the app has
   * no well-known identifier — it is then never reported as detected.
   */
  paymentMethod: string | null;
}

/** UPI apps shown in the payment sheet's "choose your UPI app" grid. */
export const UPI_APPS: UpiApp[] = [
  { id: "gpay", name: "Google Pay", package: "com.google.android.apps.nbu.paisa.user", color: "#1a73e8", initial: "G", prefillWorks: false, scheme: "tez", openPath: "upi/pay", icon: "/upi-icons/googlepay.svg", paymentMethod: "https://tez.google.com/pay" },
  { id: "phonepe", name: "PhonePe", package: "com.phonepe.app", color: "#5f259f", initial: "Pe", prefillWorks: false, scheme: "phonepe", openPath: "pay", icon: "/upi-icons/phonepe.svg", paymentMethod: "https://mercury.phonepe.com/transact/p2p" },
  { id: "paytm", name: "Paytm", package: "net.one97.paytm", color: "#00b9f1", initial: "P", prefillWorks: false, scheme: "paytmmp", openPath: "pay", icon: "/upi-icons/paytm.svg", paymentMethod: "https://paytm.com/payments" },
  { id: "bhim", name: "BHIM", package: "in.org.npci.upiapp", color: "#e86a17", initial: "B", prefillWorks: false, scheme: "bhim", openPath: "pay", icon: "/upi-icons/bhim.svg", paymentMethod: null },
  { id: "navi", name: "Navi", package: NAVI_PACKAGE, color: "#0f7b6c", initial: "N", prefillWorks: true, scheme: "upi", openPath: "pay", icon: "/upi-icons/navi.svg", paymentMethod: null },
  { id: "amazonpay", name: "Amazon Pay", package: "com.amazon.mShop.android.shopping", color: "#ff9900", initial: "a", prefillWorks: false, scheme: "amazonpay", openPath: "pay", icon: "/upi-icons/amazonpay.svg", paymentMethod: null },
  // More UPI apps (packages: Razorpay/Juspay supported-apps lists; schemes:
  // PayU/Adyen/PhonePe UPI intent scheme lists). Same copy-first open flow.
  { id: "cred", name: "CRED", package: "com.dreamplug.androidapp", color: "#111111", initial: "C", prefillWorks: false, scheme: "credpay", openPath: "upi/pay", icon: "/upi-icons/cred.svg", paymentMethod: null },
  { id: "supermoney", name: "super.money", package: "money.super.payments", color: "#5b2ee5", initial: "s", prefillWorks: false, scheme: "super", openPath: "pay", icon: "/upi-icons/supermoney.svg", paymentMethod: null },
  { id: "whatsapp", name: "WhatsApp Pay", package: "com.whatsapp", color: "#25d366", initial: "W", prefillWorks: false, scheme: "whatsapp", openPath: "pay", icon: "/upi-icons/whatsapp.svg", paymentMethod: null },
  { id: "jupiter", name: "Jupiter", package: "money.jupiter", color: "#00b386", initial: "J", prefillWorks: false, scheme: "jupiter", openPath: "upi/pay", icon: "/upi-icons/jupiter.svg", paymentMethod: null },
  { id: "fampay", name: "FamPay", package: "com.fampay.in", color: "#f5c518", initial: "F", prefillWorks: false, scheme: "in.fampay.app", openPath: "pay", icon: "/upi-icons/fampay.svg", paymentMethod: null },
  { id: "slice", name: "slice", package: "indwin.c3.shareapp", color: "#d6006d", initial: "s", prefillWorks: false, scheme: "slice-upi", openPath: "pay", icon: "/upi-icons/slice.svg", paymentMethod: null },
  { id: "freecharge", name: "Freecharge", package: "com.freecharge.android", color: "#e31e24", initial: "F", prefillWorks: false, scheme: "freecharge", openPath: "pay", icon: "/upi-icons/freecharge.svg", paymentMethod: null },
  { id: "mobikwik", name: "MobiKwik", package: "com.mobikwik_new", color: "#0055a4", initial: "M", prefillWorks: false, scheme: "mobikwik", openPath: "pay", icon: "/upi-icons/mobikwik.svg", paymentMethod: null },
  { id: "airtel", name: "Airtel Thanks", package: "com.myairtelapp", color: "#e40000", initial: "A", prefillWorks: false, scheme: "myairtel", openPath: "upi_welcome_screen", icon: "/upi-icons/airtel.svg", paymentMethod: null },
  { id: "payzapp", name: "PayZapp", package: "com.hdfcbank.payzapp", color: "#004c8f", initial: "Pz", prefillWorks: false, scheme: "payzapp", openPath: "pay", icon: "/upi-icons/payzapp.svg", paymentMethod: null },
];

/**
 * Open a upi:// link in a specific app. Android: intent link pinned to the
 * app's package (Play Store opens if not installed). Elsewhere (iOS/desktop):
 * the plain link, which the OS routes to an installed UPI app if any.
 */
export function upiAppLink(app: UpiApp, upiLink: string, android: boolean): string {
  if (!android || !upiLink.startsWith("upi://")) return upiLink;
  return `intent://${upiLink.slice("upi://".length)}#Intent;scheme=upi;package=${app.package};end`;
}

/**
 * Link that just opens a UPI app (owner spec: no prefill, UPI ID is copied
 * first and pasted inside the app). Navi is the exception — its normal
 * prefilled upi:// link works for personal IDs, so it keeps upiAppLink.
 *
 * Android: intent pinned to the package with the app's browsable scheme
 * opens the app with no payment params. Note: the web cannot reliably
 * detect which Android apps are installed, so the sheet shows all apps.
 * iOS/desktop: no package intents exist; return the plain upi:// link,
 * which iOS routes to an installed UPI app (copy-first still applies).
 */
export function openUpiAppLink(app: UpiApp, upiLink: string, android: boolean): string {
  if (app.prefillWorks) return upiAppLink(app, upiLink, android);
  if (!android) return upiLink;
  // Chrome only launches BROWSABLE activities from intent URLs: a MAIN/
  // LAUNCHER intent does not resolve and Chrome falls back to the Play
  // Store even when the app is installed. The app's own browsable scheme
  // + the host/path its activity expects (Google Pay: tez://upi/pay),
  // pinned to its package, opens the app itself. No payment params and
  // no fallback URL: that is what sent payers to the Play Store.
  return `intent://${app.openPath}#Intent;scheme=${app.scheme};package=${app.package};end`;
}
