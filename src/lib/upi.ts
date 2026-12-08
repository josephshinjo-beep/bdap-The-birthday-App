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

/** "₹900" */
export function formatRupees(amount: number): string {
  return "₹" + amount.toLocaleString("en-IN");
}

/**
 * WhatsApp has no public link that starts a UPI payment, so "Pay by WhatsApp" opens a
 * chat with the payee details and the upi:// pay link in the message, ready to send.
 */
export function buildWhatsAppPayLink({ upiId, payeeName, amount, note }: UpiLinkInput): string {
  const what = note ? (amount ? `Paying ${formatRupees(amount)} for ${note}.` : `Paying for ${note}.`) : "Paying my share.";
  const to = payeeName ? `To ${payeeName} (${upiId})` : `To ${upiId}`;
  const message = [what, to, buildUpiLink({ upiId, payeeName, amount, note })].join("\n");
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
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
