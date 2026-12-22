// When a room grows past 20 approved members but still collects through a
// single UPI ID, many small payments landing on one personal ID can be
// rejected or hit bank/UPI limits. Admins get nudged to add an extra UPI ID
// so the existing rotation spreads payers across accounts. The SQL in
// 20261222010000_upi_capacity_alert.sql mirrors these rules.

/** Alert once approved members exceed this count (i.e. 21+). */
export const UPI_CAPACITY_MEMBER_THRESHOLD = 20;
/** Re-notify after this many days if the room still has one UPI ID. */
export const UPI_CAPACITY_RENOTIFY_DAYS = 7;
/** Or sooner once this many more members have joined since the last alert. */
export const UPI_CAPACITY_RENOTIFY_GROWTH = 10;

export function needsExtraUpi(memberCount: number, activeUpiCount: number): boolean {
  return memberCount > UPI_CAPACITY_MEMBER_THRESHOLD && activeUpiCount === 1;
}

export interface UpiCapacityAlertState {
  memberCount: number;
  activeUpiCount: number;
  /** ISO timestamp of the last alert for this room, if any. */
  lastNotifiedAt: string | null;
  /** Approved member count when the last alert went out, if any. */
  lastMemberCount: number | null;
  now?: Date;
}

export function shouldNotifyUpiCapacity(state: UpiCapacityAlertState): boolean {
  if (!needsExtraUpi(state.memberCount, state.activeUpiCount)) return false;
  if (!state.lastNotifiedAt) return true;
  const now = state.now ?? new Date();
  const ageMs = now.getTime() - new Date(state.lastNotifiedAt).getTime();
  if (ageMs >= UPI_CAPACITY_RENOTIFY_DAYS * 24 * 60 * 60 * 1000) return true;
  return (
    state.lastMemberCount != null &&
    state.memberCount >= state.lastMemberCount + UPI_CAPACITY_RENOTIFY_GROWTH
  );
}
