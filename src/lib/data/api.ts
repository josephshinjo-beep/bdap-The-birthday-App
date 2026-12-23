// The data layer contract. Pages only talk to this interface, so they work the
// same against the in-memory mock and the real Supabase backend.
import type {
  AppNotification,
  Celebration,
  CelebrationDecision,
  CelebrationDetailsInput,
  Expense,
  ExpenseInput,
  JoinRequestOutcome,
  PastWall,
  Poll,
  PollOptionInput,
  PushSubscriptionInput,
  WallInfo,
  Wish,
  WishInput,
  WishReactionEmoji,
  WishReactionsMap,
  AccessState,
  BannerThemeId,
  CreateRoomInput,
  Member,
  MemberStatus,
  Payer,
  Pool,
  ProfileInput,
  ProfileUpdateStatus,
  Room,
  RoomPreview,
  RoomSettingsInput,
  RoomSummary,
  Session,
  Surprise,
  UpiAccount,
  UpiAccountInput,
} from "@/lib/types";

export type DataMode = "mock" | "supabase";
export type Unsubscribe = () => void;

export interface DataApi {
  readonly mode: DataMode;

  // auth + profile
  getSession(): Promise<Session | null>;
  /** Starts Google sign-in. `next` is the path to return to. */
  signInWithGoogle(next?: string): Promise<void>;
  signOut(): Promise<void>;
  usernameAvailable(username: string): Promise<boolean>;
  profileUpdateStatus(): Promise<ProfileUpdateStatus>;
  saveProfile(input: ProfileInput): Promise<void>;
  uploadAvatar(file: File): Promise<string>;
  removeAvatar(): Promise<void>;
  /** Switch the caller's own profile banner template (enabled accounts only). */
  updateBannerTheme(theme: BannerThemeId): Promise<void>;
  /** Active custom banners uploaded from the admin panel. */
  listCustomBanners(): Promise<{ id: BannerThemeId; label: string; image: string }[]>;
  /**
   * Erase the caller's account: profile, birthday, notes and their photos, room
   * memberships, votes, notifications and push subscriptions. The name and
   * payment rows (amount and date) are kept so the rooms' collections stay right.
   */
  deleteAccount(): Promise<void>;

  // rooms and enrolment
  previewRoom(code: string): Promise<RoomPreview | null>;
  roomAccessState(roomId: string): Promise<AccessState>;
  requestJoin(code: string): Promise<JoinRequestOutcome>;
  requestJoinFromLink(roomId: string, message: string | null, path: string | null): Promise<JoinRequestOutcome>;
  joinRequestState(roomId: string): Promise<"none" | "pending" | "cooldown" | "rate_limited" | "unavailable" | "member">;
  blockUser(roomId: string, userId: string): Promise<void>;
  myRooms(): Promise<RoomSummary[]>;
  getRoom(roomId: string): Promise<Room | null>;
  createRoom(input: CreateRoomInput): Promise<{ roomId: string; code: string }>;
  updateRoom(roomId: string, input: RoomSettingsInput): Promise<void>;
  regenerateCode(roomId: string): Promise<string>;
  leaveRoom(roomId: string): Promise<void>;
  /** Moderator only. Deletes the room, its members, celebrations and UPI IDs. */
  deleteRoom(roomId: string): Promise<void>;

  // members (admins see pending too)
  listMembers(roomId: string): Promise<Member[]>;
  decideRequest(roomId: string, userId: string, approve: boolean): Promise<void>;
  setMemberRole(roomId: string, userId: string, role: "co_moderator" | "member"): Promise<void>;
  removeMember(roomId: string, userId: string): Promise<void>;
  /** Admins: set a member's birthday for this room only (null restores their own date). Not for yourself. */
  setMemberBirthday(roomId: string, userId: string, birthday: { month: number; day: number } | null): Promise<void>;
  /** Admins: start a member's birthday celebration today, already approved. Not for yourself. */
  startBirthday(roomId: string, userId: string): Promise<void>;
  /** Fires when the caller's membership in this room changes (approval). */
  onMembershipChange(roomId: string, cb: (status: MemberStatus) => void): Unsubscribe;

  // UPI accounts (admins)
  listUpiAccounts(roomId: string): Promise<UpiAccount[]>;
  addUpiAccount(roomId: string, input: UpiAccountInput): Promise<void>;
  updateUpiAccount(roomId: string, accountId: string, patch: Partial<UpiAccountInput> & { active?: boolean; sortOrder?: number }): Promise<void>;
  deleteUpiAccount(roomId: string, accountId: string): Promise<void>;
  /** Admins: if the room passed 20 members on a single UPI ID, notify admins to add another (deduped server-side). */
  checkUpiCapacityAlert(roomId: string): Promise<void>;

  // celebrations (never returns the caller's own)
  /** Approved celebrations in the next 7 days (what members see). */
  upcomingCelebrations(roomId: string): Promise<Celebration[]>;
  /** Admins: every birthday in the next 30 days with its decision. */
  adminCelebrations(roomId: string): Promise<Celebration[]>;
  setCelebrationDecision(celebrationId: string, decision: CelebrationDecision): Promise<void>;
  getCelebration(celebrationId: string): Promise<Celebration | null>;
  openSurprise(celebrationId: string): Promise<Surprise>;
  markPaid(celebrationId: string, paid: boolean, amount?: number | null): Promise<void>;
  getPool(celebrationId: string): Promise<Pool>;
  getPayers(celebrationId: string): Promise<Payer[]>;
  onPoolChange(celebrationId: string, cb: () => void): Unsubscribe;
  /** Admins: what the money is for, the total (split equally) and the plan for the day. */
  setCelebrationDetails(celebrationId: string, input: CelebrationDetailsInput): Promise<void>;
  /** Admins: record that someone paid (e.g. cash). */
  recordCelebrationPayment(celebrationId: string, userId: string, paid: boolean, amount?: number | null): Promise<void>;

  // votes (e.g. cake flavour); closing sets the celebration's total to the winner's price
  /** Every question asked for this birthday, oldest first. */
  listPolls(celebrationId: string): Promise<Poll[]>;
  createPoll(celebrationId: string, question: string, options: PollOptionInput[]): Promise<void>;
  votePoll(pollId: string, optionId: string): Promise<void>;
  closePoll(pollId: string): Promise<void>;
  deletePoll(pollId: string): Promise<void>;

  // class expenses: admins start a split, everyone pays their share
  listExpenses(roomId: string): Promise<Expense[]>;
  /** Admins: the room's active UPI IDs to collect a split. */
  listUpiChoices(roomId: string): Promise<{ id: string; upiId: string; payeeName: string }[]>;
  requestExpense(roomId: string, input: ExpenseInput): Promise<void>;
  decideExpense(expenseId: string, approve: boolean): Promise<void>;
  markExpensePaid(expenseId: string, paid: boolean, amount?: number | null): Promise<void>;
  getExpensePayers(expenseId: string): Promise<Payer[]>;
  recordExpensePayment(expenseId: string, userId: string, paid: boolean, amount?: number | null): Promise<void>;
  /** Admins: push a reminder to everyone in the split who hasn't paid yet. Returns how many were told. */
  remindExpenseUnpaid(expenseId: string): Promise<number>;
  closeExpense(expenseId: string): Promise<void>;
  deleteExpense(expenseId: string): Promise<void>;

  // the birthday wall (revealed to the birthday person on the day)
  getWall(celebrationId: string): Promise<{ info: WallInfo; wishes: Wish[] } | null>;
  /** Upload a photo or sticker for a wall note. The client compresses it first; returns its public URL. */
  uploadWishPhoto(celebrationId: string, file: File): Promise<string>;
  addWish(celebrationId: string, input: WishInput): Promise<void>;
  moveWish(wishId: string, x: number, y: number): Promise<void>;
  /** Author, or a room moderator. Also removes the note's uploaded photo. */
  deleteWish(wishId: string): Promise<void>;
  /** Emoji reactions for a list of wishes (returns `{}` if reactions aren't migrated yet). */
  listWishReactions(wishIds: string[]): Promise<WishReactionsMap>;
  /** Toggle an emoji reaction on a wish for the current user. Returns true if now reacted. */
  toggleWishReaction(wishId: string, emoji: WishReactionEmoji): Promise<boolean>;
  /** The caller's own past birthday walls (newest first). */
  myBirthdayWalls(): Promise<{ celebrationId: string; roomId: string; roomName: string; date: string; wishCount: number }[]>;
  /** Past birthday walls in a room that have at least one wish (for the memories calendar). */
  roomPastWalls(roomId: string): Promise<PastWall[]>;

  // notifications
  listNotifications(): Promise<AppNotification[]>;
  markNotificationsRead(ids?: string[]): Promise<void>;
  onNotification(cb: (n: AppNotification) => void): Unsubscribe;
  savePushSubscription(sub: PushSubscriptionInput): Promise<void>;
  deletePushSubscription(endpoint: string): Promise<void>;
  /** Tell the room's moderators the caller's payment (a birthday or a class split) needs checking. Returns who was told. */
  contactAdmins(target: { celebrationId: string } | { expenseId: string }): Promise<string[]>;
}
