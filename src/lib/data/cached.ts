"use client";
/**
 * App-like cache + offline optimistic mutation layer:
 * - Reads use `staleWhileRevalidate` so every previously visited screen renders
 *   from disk in 0ms (online or offline) and refreshes quietly in the background.
 * - Writes execute directly when online; when offline (or on network failure),
 *   they apply an optimistic patch to the local cache, enqueue the operation in
 *   IndexedDB (`bdap-offline`), and register Background Sync (`bdap-sync`) so
 *   updates reach the server automatically when internet returns—even if the
 *   browser was closed.
 */
import {
  cachedUserId,
  clearCache,
  notifyCacheSubscribers,
  patchCache,
  patchCachePrefix,
  readCachedSession,
  readStaleCache,
  staleWhileRevalidate,
  upsertCache,
} from "@/lib/cache";
import {
  cancelOfflineOpByOptimisticId,
  enqueueOfflineOp,
  isOfflineLikeError,
  type OfflineOpName,
} from "@/lib/offline-outbox";
import { publishSession } from "@/lib/session-store";
import { pickWinner, splitAmount } from "@/lib/split";
import {
  isAdminRole,
  type AppNotification,
  type Celebration,
  type Expense,
  type Member,
  type Payer,
  type Poll,
  type Pool,
  type Room,
  type RoomSummary,
  type Surprise,
  type UpiAccount,
  type WallInfo,
  type Wish,
} from "@/lib/types";
import type { DataApi } from "./api";

const MIN = 60_000;

const TTL = {
  rooms: 1 * MIN, // join-request badges must not sit stale
  room: 5 * MIN,
  members: 30_000, // pending join requests appear within seconds, not 10 min
  // Short: a member who leaves must stop showing as an upcoming birthday quickly.
  celebrations: 1 * MIN,
  celebration: 10 * MIN,
  walls: 10 * MIN,
  upi: 30 * MIN,
  expenses: 5 * MIN,
  polls: 5 * MIN,
  wall: 5 * MIN,
  surprise: 5 * MIN,
  payers: 5 * MIN,
  pool: 2 * MIN,
  notifications: 2 * MIN,
};

const dataKey = (...parts: string[]) => ["data", ...parts].join(":");
const mine = (...parts: string[]) => `${dataKey(...parts)}:${cachedUserId() || "anon"}`;
const forget = (...parts: string[]) => clearCache(`${dataKey(...parts)}:`);
const forgetAll = () => clearCache("data:");

function tempId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `offline-${prefix}-${rand}`;
}

async function runOrQueue(
  op: OfflineOpName,
  args: Record<string, unknown>,
  scopes: string[],
  onlineRun: () => Promise<void>,
  optimisticPatch: () => void,
  optimisticId?: string,
): Promise<void> {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (online) {
    try {
      await onlineRun();
      return;
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }
  optimisticPatch();
  await enqueueOfflineOp(op, args, scopes, optimisticId);
}

export function withCache(api: DataApi): DataApi {
  return {
    ...api,

    // reads (stale-while-revalidate: instant from cache, silent background refresh) --

    myRooms: () => staleWhileRevalidate(mine("rooms"), TTL.rooms, () => api.myRooms()),

    getRoom: (roomId) => staleWhileRevalidate(mine("room", roomId), TTL.room, () => api.getRoom(roomId)),

    listMembers: (roomId) => staleWhileRevalidate(mine("members", roomId), TTL.members, () => api.listMembers(roomId)),

    upcomingCelebrations: (roomId) =>
      staleWhileRevalidate(mine("upcoming", roomId), TTL.celebrations, () => api.upcomingCelebrations(roomId)),

    adminCelebrations: (roomId) =>
      staleWhileRevalidate(mine("adminCelebrations", roomId), TTL.celebrations, () => api.adminCelebrations(roomId)),

    getCelebration: (id) => staleWhileRevalidate(mine("celebration", id), TTL.celebration, () => api.getCelebration(id)),

    myBirthdayWalls: () => staleWhileRevalidate(mine("myWalls"), TTL.walls, () => api.myBirthdayWalls()),

    roomPastWalls: (roomId) => staleWhileRevalidate(mine("pastWalls", roomId), TTL.walls, () => api.roomPastWalls(roomId)),

    listUpiAccounts: (roomId) => staleWhileRevalidate(mine("upi", roomId), TTL.upi, () => api.listUpiAccounts(roomId)),

    listUpiChoices: (roomId) => staleWhileRevalidate(mine("upiChoices", roomId), TTL.upi, () => api.listUpiChoices(roomId)),

    listExpenses: (roomId) => staleWhileRevalidate(mine("expenses", roomId), TTL.expenses, () => api.listExpenses(roomId)),

    listPolls: (celebrationId) => staleWhileRevalidate(mine("polls", celebrationId), TTL.polls, () => api.listPolls(celebrationId)),

    getWall: (celebrationId) => staleWhileRevalidate(mine("wall", celebrationId), TTL.wall, () => api.getWall(celebrationId)),

    openSurprise: (celebrationId) => staleWhileRevalidate(mine("surprise", celebrationId), TTL.surprise, () => api.openSurprise(celebrationId)),

    getPool: (celebrationId) => staleWhileRevalidate(mine("pool", celebrationId), TTL.pool, () => api.getPool(celebrationId)),

    getPayers: (celebrationId) => staleWhileRevalidate(mine("payers", celebrationId), TTL.payers, () => api.getPayers(celebrationId)),

    getExpensePayers: (expenseId) => staleWhileRevalidate(mine("expensePayers", expenseId), TTL.payers, () => api.getExpensePayers(expenseId)),

    listNotifications: () => staleWhileRevalidate(mine("notifications"), TTL.notifications, () => api.listNotifications()),

    profileUpdateStatus: () => staleWhileRevalidate(mine("profileUpdateStatus"), TTL.rooms, () => api.profileUpdateStatus()),

    // writes (online directly, or optimistic cache + IndexedDB outbox when offline) --

    async saveProfile(input) {
      await runOrQueue(
        "saveProfile",
        { input },
        ["profile"],
        async () => {
          await api.saveProfile(input);
          forgetAll();
        },
        () => {
          const cur = readCachedSession();
          if (cur) {
            publishSession({
              ...cur,
              profile: cur.profile
                ? { ...cur.profile, fullName: input.fullName.trim(), username: input.username.toLowerCase() }
                : { id: cur.userId, fullName: input.fullName.trim(), username: input.username.toLowerCase(), dob: input.dob, avatarUrl: null },
            });
          }
        },
      );
    },

    async uploadAvatar(file) {
      const url = await api.uploadAvatar(file);
      forgetAll();
      return url;
    },

    async removeAvatar() {
      await api.removeAvatar();
      forgetAll();
    },

    async updateBannerTheme(theme) {
      await api.updateBannerTheme(theme);
      forgetAll();
    },

    async listCustomBanners() {
      return api.listCustomBanners();
    },

    async requestJoin(code) {
      const result = await api.requestJoin(code);
      forgetRoom(result.roomId);
      return result;
    },

    async requestJoinFromLink(roomId, message, path) {
      const result = await api.requestJoinFromLink(roomId, message, path);
      forgetRoom(result.roomId);
      return result;
    },

    async blockUser(roomId, userId) {
      await api.blockUser(roomId, userId);
      patchCache<Member[]>(mine("members", roomId), (list) => list.filter((m) => m.userId !== userId));
      forgetRoom(roomId);
      forget("rooms");
    },

    async createRoom(input) {
      const result = await api.createRoom(input);
      forget("rooms");
      return result;
    },

    async updateRoom(roomId, input) {
      await runOrQueue(
        "updateRoom",
        { roomId, input },
        [`settings:${roomId}`, `room:${roomId}`],
        async () => {
          await api.updateRoom(roomId, input);
          forget("room", roomId);
          forget("rooms");
        },
        () => {
          patchCache<Room | null>(mine("room", roomId), (r) =>
            r
              ? {
                  ...r,
                  name: input.name.trim(),
                  college: input.college.trim() || null,
                  amountMode: input.amountMode,
                  amount: input.amountMode === "any" ? null : input.amount,
                  payersPerUpi: input.payersPerUpi,
                  remindWeekBefore: input.remindWeekBefore,
                  remindDayBefore: input.remindDayBefore,
                  remindOnDay: input.remindOnDay,
                  remindWeekBeforeAt: input.remindWeekBeforeAt,
                  remindDayBeforeAt: input.remindDayBeforeAt,
                  remindOnDayAt: input.remindOnDayAt,
                  sendBirthdayWish: input.sendBirthdayWish,
                  autoCelebrate: input.autoCelebrate,
                }
              : r,
          );
          patchCache<RoomSummary[]>(mine("rooms"), (list) =>
            list.map((r) => (r.id === roomId ? { ...r, name: input.name.trim() } : r)),
          );
        },
      );
    },

    async regenerateCode(roomId) {
      const code = await api.regenerateCode(roomId);
      forget("room", roomId);
      return code;
    },

    async leaveRoom(roomId) {
      await runOrQueue(
        "leaveRoom",
        { roomId },
        ["rooms", `room:${roomId}`],
        async () => {
          await api.leaveRoom(roomId);
          forgetAll();
        },
        () => {
          patchCache<RoomSummary[]>(mine("rooms"), (list) => list.filter((r) => r.id !== roomId));
        },
      );
    },

    async deleteRoom(roomId) {
      await api.deleteRoom(roomId);
      forgetAll();
    },

    async decideRequest(roomId, userId, approve) {
      await runOrQueue(
        "decideRequest",
        { roomId, userId, approve },
        [`members:${roomId}`, `requests:${roomId}`, `member:${userId}`],
        async () => {
          await api.decideRequest(roomId, userId, approve);
          forgetRoom(roomId);
          forget("rooms");
        },
        () => {
          patchCache<Member[]>(mine("members", roomId), (list) =>
            approve ? list.map((m) => (m.userId === userId ? { ...m, status: "approved" } : m)) : list.filter((m) => m.userId !== userId),
          );
        },
      );
    },

    async setMemberRole(roomId, userId, role) {
      await runOrQueue(
        "setMemberRole",
        { roomId, userId, role },
        [`members:${roomId}`, `member:${userId}`],
        async () => {
          await api.setMemberRole(roomId, userId, role);
          forgetRoom(roomId);
        },
        () => {
          patchCache<Member[]>(mine("members", roomId), (list) =>
            list.map((m) => (m.userId === userId ? { ...m, role } : m)),
          );
        },
      );
    },

    async removeMember(roomId, userId) {
      await runOrQueue(
        "removeMember",
        { roomId, userId },
        [`members:${roomId}`, `member:${userId}`],
        async () => {
          await api.removeMember(roomId, userId);
          forgetRoom(roomId);
        },
        () => {
          patchCache<Member[]>(mine("members", roomId), (list) => list.filter((m) => m.userId !== userId));
          forgetMemberCelebrations(roomId, userId);
        },
      );
    },

    async setMemberBirthday(roomId, userId, birthday) {
      await runOrQueue(
        "setMemberBirthday",
        { roomId, userId, birthday },
        [`members:${roomId}`, `member:${userId}`],
        async () => {
          await api.setMemberBirthday(roomId, userId, birthday);
          forgetRoom(roomId);
        },
        () => {
          if (!birthday) return;
          patchCache<Member[]>(mine("members", roomId), (list) =>
            list.map((m) => (m.userId === userId ? { ...m, birthMonth: birthday.month, birthDay: birthday.day, birthdayEdited: true } : m)),
          );
        },
      );
    },

    async startBirthday(roomId, userId) {
      await runOrQueue(
        "startBirthday",
        { roomId, userId },
        [`members:${roomId}`, `birthdays:${roomId}`, `member:${userId}`],
        async () => {
          await api.startBirthday(roomId, userId);
          forgetRoom(roomId);
        },
        () => {},
      );
    },

    onMembershipChange(roomId, cb) {
      return api.onMembershipChange(roomId, (status) => {
        forgetRoom(roomId);
        cb(status);
      });
    },

    async addUpiAccount(roomId, input) {
      const id = tempId("upi");
      await runOrQueue(
        "addUpiAccount",
        { roomId, input },
        [`upis:${roomId}`, `upi:${id}`],
        async () => {
          await api.addUpiAccount(roomId, input);
          forgetUpi(roomId);
        },
        () => {
          upsertCache<UpiAccount[]>(mine("upi", roomId), TTL.upi, (prev) => {
            const list = prev ?? [];
            return [
              ...list,
              {
                id,
                upiId: input.upiId.trim(),
                payeeName: input.payeeName.trim(),
                ownerUserId: input.ownerUserId,
                sortOrder: list.length,
                active: true,
              },
            ];
          });
          upsertCache<{ id: string; upiId: string; payeeName: string }[]>(mine("upiChoices", roomId), TTL.upi, (prev) => [
            ...(prev ?? []),
            { id, upiId: input.upiId.trim(), payeeName: input.payeeName.trim() },
          ]);
        },
        id,
      );
    },

    async updateUpiAccount(roomId, accountId, patch) {
      await runOrQueue(
        "updateUpiAccount",
        { roomId, accountId, patch },
        [`upis:${roomId}`, `upi:${accountId}`],
        async () => {
          await api.updateUpiAccount(roomId, accountId, patch);
          forgetUpi(roomId);
        },
        () => {
          patchCache<UpiAccount[]>(mine("upi", roomId), (list) =>
            list.map((u) =>
              u.id === accountId
                ? {
                    ...u,
                    upiId: patch.upiId !== undefined ? patch.upiId.trim() : u.upiId,
                    payeeName: patch.payeeName !== undefined ? patch.payeeName.trim() : u.payeeName,
                    ownerUserId: patch.ownerUserId !== undefined ? patch.ownerUserId : u.ownerUserId,
                    active: patch.active !== undefined ? patch.active : u.active,
                  }
                : u,
            ),
          );
        },
      );
    },

    async deleteUpiAccount(roomId, accountId) {
      if (accountId.startsWith("offline-") && (await cancelOfflineOpByOptimisticId(accountId))) {
        patchCache<UpiAccount[]>(mine("upi", roomId), (list) => list.filter((u) => u.id !== accountId));
        patchCache<{ id: string }[]>(mine("upiChoices", roomId), (list) => list.filter((u) => u.id !== accountId));
        return;
      }
      await runOrQueue(
        "deleteUpiAccount",
        { roomId, accountId },
        [`upis:${roomId}`, `upi:${accountId}`],
        async () => {
          await api.deleteUpiAccount(roomId, accountId);
          forgetUpi(roomId);
        },
        () => {
          patchCache<UpiAccount[]>(mine("upi", roomId), (list) => list.filter((u) => u.id !== accountId));
          patchCache<{ id: string }[]>(mine("upiChoices", roomId), (list) => list.filter((u) => u.id !== accountId));
        },
      );
    },


    async setCelebrationDecision(celebrationId, decision) {
      await runOrQueue(
        "setCelebrationDecision",
        { celebrationId, decision },
        [`celebration:${celebrationId}`, "birthdays"],
        async () => {
          await api.setCelebrationDecision(celebrationId, decision);
          forgetCelebration(celebrationId);
        },
        () => {
          patchCache<Celebration | null>(mine("celebration", celebrationId), (c) => (c ? { ...c, decision } : c));
          patchCachePrefix<Celebration[]>(dataKey("adminCelebrations"), (list) =>
            list.map((c) => (c.id === celebrationId ? { ...c, decision } : c)),
          );
          patchCachePrefix<Celebration[]>(dataKey("upcoming"), (list) =>
            list.map((c) => (c.id === celebrationId ? { ...c, decision } : c)),
          );
        },
      );
    },

    async setCelebrationDetails(celebrationId, input) {
      await runOrQueue(
        "setCelebrationDetails",
        { celebrationId, input },
        [`celebration:${celebrationId}`],
        async () => {
          await api.setCelebrationDetails(celebrationId, input);
          forgetCelebration(celebrationId);
        },
        () => {
          const patchCel = (c: Celebration): Celebration => {
            const members = c.roomId ? readStaleCache<Member[]>(mine("members", c.roomId)) : undefined;
            const payers = Math.max(1, (members?.filter((m) => m.status === "approved").length ?? 2) - 1);
            return {
              ...c,
              purpose: input.purpose,
              totalExpense: input.totalExpense,
              plan: input.plan,
              splitAmount: splitAmount(input.totalExpense, payers),
            };
          };
          patchCache<Celebration | null>(mine("celebration", celebrationId), (c) => (c ? patchCel(c) : c));
          patchCachePrefix<Celebration[]>(dataKey("adminCelebrations"), (list) =>
            list.map((c) => (c.id === celebrationId ? patchCel(c) : c)),
          );
          patchCachePrefix<Celebration[]>(dataKey("upcoming"), (list) =>
            list.map((c) => (c.id === celebrationId ? patchCel(c) : c)),
          );
        },
      );
    },

    async recordCelebrationPayment(celebrationId, userId, paid, amount) {
      await runOrQueue(
        "recordCelebrationPayment",
        { celebrationId, userId, paid, amount: amount ?? null },
        [`payers:${celebrationId}`, `celebration:${celebrationId}`],
        async () => {
          await api.recordCelebrationPayment(celebrationId, userId, paid, amount);
          forgetCelebration(celebrationId);
        },
        () => {
          const now = new Date().toISOString();
          patchCache<Payer[]>(mine("payers", celebrationId), (list) =>
            list.map((p) => (p.userId === userId ? { ...p, paidAt: paid ? now : null, claimedAt: paid ? p.claimedAt ?? now : null } : p)),
          );
        },
      );
    },

    async markPaid(celebrationId, paid, amount) {
      await runOrQueue(
        "markPaid",
        { celebrationId, paid, amount: amount ?? null },
        [`pay:${celebrationId}`, `celebration:${celebrationId}`],
        async () => {
          await api.markPaid(celebrationId, paid, amount);
          forgetCelebration(celebrationId);
        },
        () => {
          const now = new Date().toISOString();
          patchCache<Surprise>(mine("surprise", celebrationId), (s) => ({
            ...s,
            myClaimedAt: paid ? now : null,
            myRejectedAt: null,
            myAmount: amount !== undefined ? amount : s.myAmount,
          }));
        },
      );
    },

    async createPoll(celebrationId, question, options) {
      const id = tempId("poll");
      await runOrQueue(
        "createPoll",
        { celebrationId, question, options },
        [`polls:${celebrationId}`, `poll:${id}`],
        async () => {
          await api.createPoll(celebrationId, question, options);
          forget("polls", celebrationId);
        },
        () => {
          patchCache<Poll[]>(mine("polls", celebrationId), (list) => [
            ...list,
            {
              id,
              roomId: "",
              celebrationId,
              question,
              status: "open",
              winnerOptionId: null,
              options: options.map((o, i) => ({ id: `${id}-opt-${i}`, label: o.label, price: o.price, votes: 0 })),
              myVote: null,
              totalVotes: 0,
            },
          ]);
        },
        id,
      );
    },

    async votePoll(pollId, optionId) {
      await runOrQueue(
        "votePoll",
        { pollId, optionId },
        [`poll:${pollId}`],
        async () => {
          await api.votePoll(pollId, optionId);
          forget("polls");
        },
        () => {
          patchCachePrefix<Poll[]>(dataKey("polls"), (list) =>
            list.map((p) => {
              if (p.id !== pollId) return p;
              const prev = p.myVote;
              if (prev === optionId) return p;
              const opts = p.options.map((o) => ({
                ...o,
                votes: o.id === optionId ? o.votes + 1 : o.id === prev ? Math.max(0, o.votes - 1) : o.votes,
              }));
              return { ...p, options: opts, myVote: optionId, totalVotes: opts.reduce((n, o) => n + o.votes, 0) };
            }),
          );
        },
      );
    },

    async closePoll(pollId) {
      await runOrQueue(
        "closePoll",
        { pollId },
        [`poll:${pollId}`],
        async () => {
          await api.closePoll(pollId);
          forget("polls");
          forget("celebration");
          forget("upcoming");
          forget("adminCelebrations");
        },
        () => {
          patchCachePrefix<Poll[]>(dataKey("polls"), (list) =>
            list.map((p) => {
              if (p.id !== pollId) return p;
              const winnerId = pickWinner(p.options.map((o, i) => ({ id: o.id, price: o.price, votes: o.votes, sortOrder: i })));
              return { ...p, status: "closed", winnerOptionId: winnerId };
            }),
          );
        },
      );
    },

    async deletePoll(pollId) {
      if (pollId.startsWith("offline-") && (await cancelOfflineOpByOptimisticId(pollId))) {
        patchCachePrefix<Poll[]>(dataKey("polls"), (list) => list.filter((p) => p.id !== pollId));
        return;
      }
      await runOrQueue(
        "deletePoll",
        { pollId },
        [`poll:${pollId}`],
        async () => {
          await api.deletePoll(pollId);
          forget("polls");
        },
        () => {
          patchCachePrefix<Poll[]>(dataKey("polls"), (list) => list.filter((p) => p.id !== pollId));
        },
      );
    },

    async requestExpense(roomId, input) {
      const id = tempId("exp");
      await runOrQueue(
        "requestExpense",
        { roomId, input },
        [`expenses:${roomId}`, `expense:${id}`],
        async () => {
          await api.requestExpense(roomId, input);
          forgetExpenses();
        },
        () => {
          const room = readStaleCache<Room | null>(mine("room", roomId));
          const members = readStaleCache<Member[]>(mine("members", roomId));
          const session = readCachedSession();
          const upis = readStaleCache<{ id: string; upiId: string; payeeName: string }[]>(mine("upiChoices", roomId));
          const pickedUpi = input.upiAccountId ? upis?.find((u) => u.id === input.upiAccountId) : null;
          const approvedCount = Math.max(1, members?.filter((m) => m.status === "approved").length ?? 1);
          const admin = room ? isAdminRole(room.myRole) : false;
          const optimistic: Expense = {
            id,
            roomId,
            title: input.title,
            purpose: input.purpose,
            totalAmount: input.totalAmount,
            splitAmount: splitAmount(input.totalAmount, approvedCount),
            upi: pickedUpi ? { id: pickedUpi.id, upiId: pickedUpi.upiId, payeeName: pickedUpi.payeeName } : null,
            dueDate: input.dueDate,
            status: admin ? "approved" : "requested",
            createdById: session?.userId ?? null,
            createdByName: session?.profile?.fullName ?? "You",
            paidCount: 0,
            eligibleCount: approvedCount,
            unpaidCount: Math.max(0, approvedCount - 1),
            collected: 0,
            myPaidAt: null,
            myClaimedAt: null,
            myRejectedAt: null,
            myAmount: null,
          };
          patchCache<Expense[]>(mine("expenses", roomId), (list) => [optimistic, ...list]);
        },
        id,
      );
    },

    async decideExpense(expenseId, approve) {
      await runOrQueue(
        "decideExpense",
        { expenseId, approve },
        [`expense:${expenseId}`],
        async () => {
          await api.decideExpense(expenseId, approve);
          forgetExpenses();
        },
        () => {
          patchCachePrefix<Expense[]>(dataKey("expenses"), (list) =>
            list.map((e) => (e.id === expenseId ? { ...e, status: approve ? "approved" : "declined" } : e)),
          );
        },
      );
    },

    async markExpensePaid(expenseId, paid, amount) {
      await runOrQueue(
        "markExpensePaid",
        { expenseId, paid, amount: amount ?? null },
        [`expense:${expenseId}`],
        async () => {
          await api.markExpensePaid(expenseId, paid, amount);
          forgetExpenses();
        },
        () => {
          const now = new Date().toISOString();
          patchCachePrefix<Expense[]>(dataKey("expenses"), (list) =>
            list.map((e) =>
              e.id === expenseId
                ? { ...e, myClaimedAt: paid ? now : null, myRejectedAt: null, myAmount: amount !== undefined ? amount : e.myAmount }
                : e,
            ),
          );
        },
      );
    },

    async recordExpensePayment(expenseId, userId, paid, amount) {
      await runOrQueue(
        "recordExpensePayment",
        { expenseId, userId, paid, amount: amount ?? null },
        [`expensePayers:${expenseId}`, `expense:${expenseId}`],
        async () => {
          await api.recordExpensePayment(expenseId, userId, paid, amount);
          forgetExpenses();
          forget("expensePayers", expenseId);
        },
        () => {
          const now = new Date().toISOString();
          patchCache<Payer[]>(mine("expensePayers", expenseId), (list) =>
            list.map((p) => (p.userId === userId ? { ...p, paidAt: paid ? now : null, claimedAt: paid ? p.claimedAt ?? now : null } : p)),
          );
        },
      );
    },

    async closeExpense(expenseId) {
      await runOrQueue(
        "closeExpense",
        { expenseId },
        [`expense:${expenseId}`],
        async () => {
          await api.closeExpense(expenseId);
          forgetExpenses();
        },
        () => {
          patchCachePrefix<Expense[]>(dataKey("expenses"), (list) =>
            list.map((e) => (e.id === expenseId ? { ...e, status: "closed" } : e)),
          );
        },
      );
    },

    async deleteExpense(expenseId) {
      if (expenseId.startsWith("offline-") && (await cancelOfflineOpByOptimisticId(expenseId))) {
        patchCachePrefix<Expense[]>(dataKey("expenses"), (list) => list.filter((e) => e.id !== expenseId));
        return;
      }
      await runOrQueue(
        "deleteExpense",
        { expenseId },
        [`expense:${expenseId}`],
        async () => {
          await api.deleteExpense(expenseId);
          forgetExpenses();
        },
        () => {
          patchCachePrefix<Expense[]>(dataKey("expenses"), (list) => list.filter((e) => e.id !== expenseId));
        },
      );
    },

    async addWish(celebrationId, input) {
      const id = tempId("wish");
      await runOrQueue(
        "addWish",
        { celebrationId, input },
        [`wall:${celebrationId}`, `wish:${id}`],
        async () => {
          await api.addWish(celebrationId, input);
          forget("myWalls");
          forget("wall", celebrationId);
        },
        () => {
          const session = readCachedSession();
          patchCache<{ info: WallInfo; wishes: Wish[] } | null>(mine("wall", celebrationId), (w) => {
            if (!w) return w;
            const optimistic: Wish = {
              id,
              celebrationId,
              authorId: session?.userId ?? "me",
              authorName: session?.profile?.fullName ?? "You",
              message: input.message,
              imageUrl: input.imageUrl ?? null,
              isPrivate: input.isPrivate,
              color: input.color,
              x: 15 + ((w.wishes.length * 17) % 60),
              y: 18 + ((w.wishes.length * 19) % 50),
              rotation: ((w.wishes.length % 5) - 2) * 2,
              createdAt: new Date().toISOString(),
              mine: true,
            };
            return { info: { ...w.info, wishCount: w.info.wishCount + 1 }, wishes: [...w.wishes, optimistic] };
          });
        },
        id,
      );
    },

    async moveWish(wishId, x, y) {
      await runOrQueue(
        "moveWish",
        { wishId, x, y },
        [`wish:${wishId}`],
        async () => {
          await api.moveWish(wishId, x, y);
          forget("wall");
        },
        () => {
          patchCachePrefix<{ info: WallInfo; wishes: Wish[] } | null>(dataKey("wall"), (w) =>
            w ? { ...w, wishes: w.wishes.map((xItem) => (xItem.id === wishId ? { ...xItem, x, y } : xItem)) } : w,
          );
        },
      );
    },

    async deleteWish(wishId) {
      if (wishId.startsWith("offline-") && (await cancelOfflineOpByOptimisticId(wishId))) {
        patchCachePrefix<{ info: WallInfo; wishes: Wish[] } | null>(dataKey("wall"), (w) =>
          w ? { info: { ...w.info, wishCount: Math.max(0, w.info.wishCount - 1) }, wishes: w.wishes.filter((x) => x.id !== wishId) } : w,
        );
        return;
      }
      await runOrQueue(
        "deleteWish",
        { wishId },
        [`wish:${wishId}`],
        async () => {
          await api.deleteWish(wishId);
          forget("myWalls");
          forget("wall");
        },
        () => {
          patchCachePrefix<{ info: WallInfo; wishes: Wish[] } | null>(dataKey("wall"), (w) =>
            w ? { info: { ...w.info, wishCount: Math.max(0, w.info.wishCount - 1) }, wishes: w.wishes.filter((x) => x.id !== wishId) } : w,
          );
        },
      );
    },

    async markNotificationsRead(ids) {
      await runOrQueue(
        "markNotificationsRead",
        { ids },
        ["notifications"],
        async () => {
          await api.markNotificationsRead(ids);
          forget("notifications");
        },
        () => {
          const now = new Date().toISOString();
          patchCache<AppNotification[]>(mine("notifications"), (list) =>
            list.map((n) => (!ids || ids.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n)),
          );
        },
      );
    },
  };
}

/** Drop a departed/declined member's celebrations from cached lists at once. */
function forgetMemberCelebrations(roomId: string, userId: string) {
  const drop = (list: Celebration[]) => list.filter((c) => !(c.roomId === roomId && c.birthdayUserId === userId));
  patchCache<Celebration[]>(mine("upcoming", roomId), drop);
  patchCache<Celebration[]>(mine("adminCelebrations", roomId), drop);
}

function forgetRoom(roomId: string) {
  forget("room", roomId);
  forget("members", roomId);
  forget("upcoming", roomId);
  forget("adminCelebrations", roomId);
  forget("rooms");
  notifyCacheSubscribers();
}

function forgetUpi(roomId: string) {
  forget("upi", roomId);
  forget("upiChoices", roomId);
  notifyCacheSubscribers();
}

function forgetCelebration(celebrationId: string) {
  forget("celebration", celebrationId);
  forget("surprise", celebrationId);
  forget("pool", celebrationId);
  forget("payers", celebrationId);
  forget("upcoming");
  forget("adminCelebrations");
  forget("myWalls");
  notifyCacheSubscribers();
}

function forgetExpenses() {
  forget("expenses");
  forget("expensePayers");
  notifyCacheSubscribers();
}
