"use client";
/**
 * Cache the reads that dominate a page load on a slow connection: the user's
 * rooms, the room itself, its members, upcoming birthdays and the UPIs. A fresh
 * copy (see the TTLs) is returned without any network round trip; writes below
 * invalidate the keys they could have changed, so "only update if needed"
 * also means the app never shows something it knows is stale after an action.
 *
 * Realtime/polling paths are left alone (notifications, the pool, the wall,
 * expenses' live counts), and the mock layer needs no cache at all.
 */
import { cachedUserId, cacheFirst, clearCache } from "@/lib/cache";
import type { DataApi } from "./api";

const MIN = 60_000;

const TTL = {
  /** Room list: roles/approvals change, so keep it short. */
  rooms: 60_000,
  /** Short, because an admin's copy includes the join code. */
  room: 60_000,
  members: 2 * MIN,
  celebrations: 2 * MIN,
  celebration: 2 * MIN,
  walls: 2 * MIN,
  upi: 10 * MIN,
  expenses: 60_000,
};

/** `data:<name>:<parts>:<uid>` — the uid keeps two accounts on one browser apart. */
const dataKey = (...parts: string[]) => ["data", ...parts].join(":");
const mine = (...parts: string[]) => `${dataKey(...parts)}:${cachedUserId() || "anon"}`;
/** Drop every account's copy of `name:parts…`. */
const forget = (...parts: string[]) => clearCache(`${dataKey(...parts)}:`);
const forgetAll = () => clearCache("data:");

export function withCache(api: DataApi): DataApi {
  return {
    ...api,

    // reads ---------------------------------------------------------------

    myRooms: () => cacheFirst(mine("rooms"), TTL.rooms, () => api.myRooms()),

    getRoom: (roomId) => cacheFirst(mine("room", roomId), TTL.room, () => api.getRoom(roomId)),

    listMembers: (roomId) => cacheFirst(mine("members", roomId), TTL.members, () => api.listMembers(roomId)),

    upcomingCelebrations: (roomId) =>
      cacheFirst(mine("upcoming", roomId), TTL.celebrations, () => api.upcomingCelebrations(roomId)),

    adminCelebrations: (roomId) =>
      cacheFirst(mine("adminCelebrations", roomId), TTL.celebrations, () => api.adminCelebrations(roomId)),

    getCelebration: (id) => cacheFirst(mine("celebration", id), TTL.celebration, () => api.getCelebration(id)),

    myBirthdayWalls: () => cacheFirst(mine("myWalls"), TTL.walls, () => api.myBirthdayWalls()),

    listUpiAccounts: (roomId) => cacheFirst(mine("upi", roomId), TTL.upi, () => api.listUpiAccounts(roomId)),

    listUpiChoices: (roomId) => cacheFirst(mine("upiChoices", roomId), TTL.upi, () => api.listUpiChoices(roomId)),

    listExpenses: (roomId) => cacheFirst(mine("expenses", roomId), TTL.expenses, () => api.listExpenses(roomId)),

    // writes: drop what they invalidate -----------------------------------

    async saveProfile(input) {
      await api.saveProfile(input);
      forgetAll();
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

    async requestJoin(code) {
      const result = await api.requestJoin(code);
      forgetRoom(result.roomId);
      return result;
    },

    async createRoom(input) {
      const result = await api.createRoom(input);
      forget("rooms");
      return result;
    },

    async updateRoom(roomId, input) {
      await api.updateRoom(roomId, input);
      forget("room", roomId);
      forget("rooms");
    },

    async regenerateCode(roomId) {
      const code = await api.regenerateCode(roomId);
      forget("room", roomId);
      return code;
    },

    async leaveRoom(roomId) {
      await api.leaveRoom(roomId);
      forgetAll();
    },

    async deleteRoom(roomId) {
      await api.deleteRoom(roomId);
      forgetAll();
    },

    async decideRequest(roomId, userId, approve) {
      await api.decideRequest(roomId, userId, approve);
      forgetRoom(roomId);
    },

    async setMemberRole(roomId, userId, role) {
      await api.setMemberRole(roomId, userId, role);
      forgetRoom(roomId);
    },

    async removeMember(roomId, userId) {
      await api.removeMember(roomId, userId);
      forgetRoom(roomId);
    },

    async setMemberBirthday(roomId, userId, birthday) {
      await api.setMemberBirthday(roomId, userId, birthday);
      forgetRoom(roomId);
    },

    async startBirthday(roomId, userId) {
      await api.startBirthday(roomId, userId);
      forgetRoom(roomId);
    },

    onMembershipChange(roomId, cb) {
      return api.onMembershipChange(roomId, (status) => {
        forgetRoom(roomId);
        cb(status);
      });
    },

    async addUpiAccount(roomId, input) {
      await api.addUpiAccount(roomId, input);
      forgetUpi(roomId);
    },

    async updateUpiAccount(roomId, accountId, patch) {
      await api.updateUpiAccount(roomId, accountId, patch);
      forgetUpi(roomId);
    },

    async deleteUpiAccount(roomId, accountId) {
      await api.deleteUpiAccount(roomId, accountId);
      forgetUpi(roomId);
    },

    async uploadQrImage(roomId, file) {
      const url = await api.uploadQrImage(roomId, file);
      forgetUpi(roomId);
      return url;
    },

    async setCelebrationDecision(celebrationId, decision) {
      await api.setCelebrationDecision(celebrationId, decision);
      forgetCelebration(celebrationId);
    },

    async setCelebrationDetails(celebrationId, input) {
      await api.setCelebrationDetails(celebrationId, input);
      forgetCelebration(celebrationId);
    },

    async recordCelebrationPayment(celebrationId, userId, paid, amount) {
      await api.recordCelebrationPayment(celebrationId, userId, paid, amount);
      forgetCelebration(celebrationId);
    },

    async markPaid(celebrationId, paid, amount) {
      await api.markPaid(celebrationId, paid, amount);
      forgetCelebration(celebrationId);
    },

    async requestExpense(roomId, input) {
      await api.requestExpense(roomId, input);
      forgetExpenses();
    },

    async decideExpense(expenseId, approve) {
      await api.decideExpense(expenseId, approve);
      forgetExpenses();
    },

    async markExpensePaid(expenseId, paid, amount) {
      await api.markExpensePaid(expenseId, paid, amount);
      forgetExpenses();
    },

    async recordExpensePayment(expenseId, userId, paid, amount) {
      await api.recordExpensePayment(expenseId, userId, paid, amount);
      forgetExpenses();
    },

    async closeExpense(expenseId) {
      await api.closeExpense(expenseId);
      forgetExpenses();
    },

    async deleteExpense(expenseId) {
      await api.deleteExpense(expenseId);
      forgetExpenses();
    },

    async addWish(celebrationId, input) {
      await api.addWish(celebrationId, input);
      forget("myWalls");
    },

    async deleteWish(wishId) {
      await api.deleteWish(wishId);
      forget("myWalls");
    },
  };
}

/** A room's own page, its member list and the birthdays shown around it. */
function forgetRoom(roomId: string) {
  forget("room", roomId);
  forget("members", roomId);
  forget("upcoming", roomId);
  forget("adminCelebrations", roomId);
  forget("rooms");
}

function forgetUpi(roomId: string) {
  forget("upi", roomId);
  forget("upiChoices", roomId);
}

/** We only know the celebration id here, so clear the lists that include it. */
function forgetCelebration(celebrationId: string) {
  forget("celebration", celebrationId);
  forget("upcoming");
  forget("adminCelebrations");
  forget("myWalls");
}

function forgetExpenses() {
  forget("expenses");
}
