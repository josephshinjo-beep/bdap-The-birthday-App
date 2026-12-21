// Shared contracts between pages and the data layer.
// Changing these affects both people: announce changes before merging.
import type { RoomPlateThemeId } from "./room-plates";
import type { BannerThemeId } from "./member-banners";

export type { BannerThemeId };

/** class_rep is retired (it stays in the database enum, which can't drop values); nothing assigns it. */
export type Role = "moderator" | "co_moderator" | "class_rep" | "member";

/** Moderators and co-moderators run the room. */
export function isAdminRole(role: Role | null | undefined): boolean {
  return role === "moderator" || role === "co_moderator";
}

export type MemberStatus = "pending" | "approved" | "declined";

/** Result of room_access_state(): the room exists, but the caller's standing in it. */
export type AccessState = "not_found" | "not_member" | "member";

/**
 * Outcome of sending a join request (by code or from a link).
 * - none: no request; the person can ask to join
 * - pending: request sent, waiting for a moderator
 * - member: already a member of the room
 * - cooldown: declined recently; must wait before re-asking
 * - rate_limited: too many requests today
 * - unavailable: blocked or link requests are off (neutral, never reveals which)
 */
export type JoinRequestStatus = "none" | "pending" | "member" | "cooldown" | "rate_limited" | "unavailable";

export interface JoinRequestOutcome {
  roomId: string;
  status: JoinRequestStatus;
}
export type AmountMode = "fixed" | "suggested" | "any";
export type CelebrationStatus = "upcoming" | "live" | "done";
/**
 * What the admins decided for a birthday.
 * - pending: not decided yet (treated like wish_only on the day)
 * - celebrate: secret reminders, surprise page and UPI collection
 * - wish_only: no collection; the room just wishes them on the day
 */
export type CelebrationDecision = "pending" | "celebrate" | "wish_only";
export type NotificationKind =
  | "week_before"
  | "day_before"
  | "on_day"
  | "join_request"
  | "join_approved"
  | "join_declined"
  | "upi_full"
  | "decision_needed"
  | "wish_reminder"
  | "birthday_wish"
  | "expense_request"
  | "expense_approved"
  | "expense_reminder"
  | "poll_open"
  | "wall_ready"
  | "payment_claimed"
  | "payment_verified"
  | "payment_rejected"
  | "payment_help";

/** The signed-in user's own profile. Only the owner ever sees `dob`. */
export interface Profile {
  id: string;
  fullName: string;
  username: string;
  /** ISO date YYYY-MM-DD, owner only. */
  dob: string;
  avatarUrl: string | null;
  /** Profile banner template, only set for accounts enabled in the database. */
  bannerTheme?: BannerThemeId | null;
}

export interface Session {
  userId: string;
  email: string | null;
  /** Google display name, used to prefill onboarding. */
  suggestedName: string | null;
  /** null until onboarding is done. */
  profile: Profile | null;
}

export interface ProfileInput {
  fullName: string;
  username: string;
  dob: string;
}

export interface ProfileUpdateStatus {
  usedCount: number;
  maxUpdates: number;
  remaining: number;
  nextAvailableAt: string | null;
}

export interface RoomPreview {
  roomId: string;
  name: string;
  memberCount: number;
  moderatorFirstName: string | null;
  /** The caller's existing membership, if any. */
  myStatus: MemberStatus | null;
}

export interface Room {
  id: string;
  name: string;
  college: string | null;
  /** Visible to approved members (null for pending/declined). */
  code: string | null;
  amountMode: AmountMode;
  amount: number | null;
  payersPerUpi: number;
  remindWeekBefore: boolean;
  remindDayBefore: boolean;
  remindOnDay: boolean;
  remindWeekBeforeAt: string;
  remindDayBeforeAt: string;
  remindOnDayAt: string;
  sendBirthdayWish: boolean;
  autoCelebrate: boolean;
  /** Non-members may ask to join from a shared link when this is on. */
  allowLinkJoinRequests: boolean;
  /** Visual room plate theme chosen by admins (default = standard card). */
  plateTheme: RoomPlateThemeId;
  createdBy: string;
  myRole: Role;
  myStatus: MemberStatus;
}

export interface RoomSummary {
  id: string;
  name: string;
  myRole: Role;
  myStatus: MemberStatus;
  /** Pending join requests waiting on me (admins only; 0 for members). */
  pendingCount?: number;
  plateTheme?: RoomPlateThemeId;
  memberCount?: number;
}

/** Another person in a room. Birth year is never exposed. */
export interface Member {
  userId: string;
  fullName: string;
  username: string;
  avatarUrl: string | null;
  birthMonth: number;
  birthDay: number;
  /** An admin set this member's birthday for this room (it differs from their profile). */
  birthdayEdited: boolean;
  role: Role;
  status: MemberStatus;
  requestedAt: string;
  /** How the pending request was made: 'code' or 'link' (admins only). */
  requestSource: string | null;
  /** Optional message the requester sent (admins only). */
  requestMessage: string | null;
  /** Moderator block: the user can never request again. */
  requestBlocked: boolean;
  /** Profile banner template, only set for accounts enabled in the database. */
  bannerTheme?: BannerThemeId | null;
}

export interface UpiAccount {
  id: string;
  upiId: string;
  payeeName: string;
  ownerUserId: string | null;
  qrImageUrl: string | null;
  sortOrder: number;
  active: boolean;
}

export interface UpiAccountInput {
  upiId: string;
  payeeName: string;
  ownerUserId: string | null;
  qrImageUrl: string | null;
}

export interface CreateRoomInput {
  name: string;
  college: string;
  amountMode: AmountMode;
  amount: number | null;
  payersPerUpi: number;
  remindWeekBefore: boolean;
  remindDayBefore: boolean;
  remindOnDay: boolean;
  /** Reminder times in India time, "HH:MM" (24-hour). */
  remindWeekBeforeAt: string;
  remindDayBeforeAt: string;
  remindOnDayAt: string;
  /** Send the birthday person a "happy birthday" from the room on the day. */
  sendBirthdayWish: boolean;
  /** New birthdays start as "celebrate" instead of waiting for an admin. */
  autoCelebrate: boolean;
  /** Non-members may ask to join from a shared link (default on). */
  allowLinkJoinRequests: boolean;
  /** Visual room plate theme (optional; defaults to "default"). */
  plateTheme?: RoomPlateThemeId;
  upiAccounts: UpiAccountInput[];
}

export type RoomSettingsInput = Omit<CreateRoomInput, "upiAccounts">;

/** A celebration as seen by anyone except its birthday person. */
export interface Celebration {
  id: string;
  roomId: string;
  birthdayUserId: string;
  birthdayName: string;
  /** ISO date YYYY-MM-DD in Asia/Kolkata. */
  date: string;
  status: CelebrationStatus;
  decision: CelebrationDecision;
  /** What the money is for, e.g. "Cake 🎂". */
  purpose: string | null;
  /** Total cost in rupees; split equally between everyone except the birthday person. */
  totalExpense: number | null;
  /** The plan for the day, e.g. "Cake cutting at 4:30 PM in the CSE lab". */
  plan: string | null;
  /** ceil(totalExpense / payers). Nobody can chip in less than this. */
  splitAmount: number | null;
}

export interface CelebrationDetailsInput {
  purpose: string | null;
  totalExpense: number | null;
  plan: string | null;
}

/** What the surprise page shows after unwrapping. */
export interface Surprise {
  celebrationId: string;
  roomId: string;
  birthdayName: string;
  date: string;
  upi: {
    id: string;
    upiId: string;
    payeeName: string;
    qrImageUrl: string | null;
  } | null;
  amountMode: AmountMode;
  amount: number | null;
  allUpiFull: boolean;
  /** Confirmed by an admin. */
  myPaidAt: string | null;
  /** The caller said "I've paid"; waiting for an admin until myPaidAt is set. */
  myClaimedAt: string | null;
  /** A moderator said the payment didn't arrive (cleared when they claim again). */
  myRejectedAt: string | null;
  myAmount: number | null;
  purpose: string | null;
  plan: string | null;
  totalExpense: number | null;
  /** Minimum (and suggested) amount when a total expense is set. */
  splitAmount: number | null;
}

export interface Pool {
  paidCount: number;
  eligibleCount: number;
  totalAmount: number;
}

/** Admins only. */
export interface Payer {
  userId: string;
  fullName: string;
  username: string;
  upiId: string | null;
  amount: number | null;
  /** Confirmed by an admin. */
  paidAt: string | null;
  /** They said "I've paid"; waiting for an admin to confirm it. */
  claimedAt: string | null;
  /** Set when an admin recorded the payment (e.g. cash). */
  recordedBy: string | null;
}

/** A vote, e.g. on the cake flavour. Closing it sets the celebration's total to the winner's price. */
export interface Poll {
  id: string;
  roomId: string;
  celebrationId: string | null;
  question: string;
  status: "open" | "closed";
  winnerOptionId: string | null;
  options: PollOption[];
  myVote: string | null;
  totalVotes: number;
}

export interface PollOption {
  id: string;
  label: string;
  price: number | null;
  votes: number;
}

export interface PollOptionInput {
  label: string;
  price: number | null;
}

export type ExpenseStatus = "requested" | "approved" | "declined" | "closed";

/** A class expense split equally between members (trip, printouts, a gift…). */
export interface Expense {
  id: string;
  roomId: string;
  title: string;
  purpose: string | null;
  totalAmount: number;
  /** Per person; set when a moderator approves. */
  splitAmount: number | null;
  upi: { id: string; upiId: string; payeeName: string; qrImageUrl: string | null } | null;
  dueDate: string | null;
  status: ExpenseStatus;
  createdById: string | null;
  createdByName: string | null;
  paidCount: number;
  eligibleCount: number;
  /**
   * Exactly who "Remind unpaid" will notify: approved members without a confirmed
   * payment, not counting the caller. Comes from the database so the button and
   * the reminder can't disagree.
   */
  unpaidCount: number;
  collected: number;
  /** Confirmed by an admin. */
  myPaidAt: string | null;
  /** The caller said "I've paid"; waiting for an admin until myPaidAt is set. */
  myClaimedAt: string | null;
  /** A moderator said the payment didn't arrive (cleared when they claim again). */
  myRejectedAt: string | null;
  myAmount: number | null;
}

export interface ExpenseInput {
  title: string;
  purpose: string | null;
  totalAmount: number;
  upiAccountId: string | null;
  dueDate: string | null;
}

export type WishColor = "sun" | "pink" | "mint" | "sky" | "white";

/** A note on the birthday wall. Position is a percentage of the wall. */
export interface Wish {
  id: string;
  celebrationId: string;
  authorId: string;
  authorName: string;
  message: string;
  /** A photo or sticker uploaded with the note (kept for 1.5 years after the birthday). */
  imageUrl: string | null;
  /** Only the birthday person (and the author) can read it. */
  isPrivate: boolean;
  color: WishColor;
  x: number;
  y: number;
  rotation: number;
  createdAt: string;
  mine: boolean;
}

export interface WishInput {
  message: string;
  isPrivate: boolean;
  color: WishColor;
  imageUrl?: string | null;
}

export const WISH_REACTION_EMOJIS = ["❤️", "🎂", "🎉", "🔥"] as const;
export type WishReactionEmoji = (typeof WISH_REACTION_EMOJIS)[number];

export interface WishReactionSummary {
  emoji: WishReactionEmoji;
  count: number;
  mine: boolean;
}

export type WishReactionsMap = Record<string, WishReactionSummary[]>;

export interface PastWall {
  celebrationId: string;
  roomId: string;
  birthdayUserId: string;
  birthdayName: string;
  avatarUrl: string | null;
  /** ISO date YYYY-MM-DD in Asia/Kolkata. */
  date: string;
  wishCount: number;
  isMe: boolean;
}

export interface WallInfo {
  celebrationId: string;
  roomId: string;
  roomName: string;
  birthdayName: string;
  date: string;
  /** The birthday has arrived (the birthday person can see the wall). */
  revealed: boolean;
  isBirthdayPerson: boolean;
  /** The viewer runs the room, so they can remove anyone's note. */
  canModerate: boolean;
  plan: string | null;
  wishCount: number;
  /** Instant photo quota for the viewer on this wall (see instant-quota.ts). */
  instantQuota: import("./instant-quota").InstantQuota;
}

export interface AppNotification {
  id: string;
  roomId: string | null;
  celebrationId: string | null;
  kind: NotificationKind;
  title: string;
  body: string;
  url: string;
  createdAt: string;
  readAt: string | null;
  /** Birthday reminders and approvals: shown first and pushed as high priority. */
  priority: boolean;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}

/** Error codes the data layer throws (DataError.code). */
export type DataErrorCode =
  | "not_signed_in"
  | "profile_missing"
  | "profile_update_limit"
  | "room_limit"
  | "poll_limit"
  | "rate_limited"
  | "room_not_found"
  | "not_allowed"
  | "not_found"
  | "cooldown"
  | "unavailable"
  | "username_taken"
  | "invalid_input"
  | "unknown";

export class DataError extends Error {
  constructor(
    public code: DataErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "DataError";
  }
}
