"use client";
// Real data layer: Supabase with RLS. Cross-user reads and writes go through
// the SECURITY DEFINER RPCs in supabase/migrations. Backend-owned file.

import { addDays, todayIST } from "@/lib/dates";
import { AVATARS_BUCKET, avatarStoragePath } from "@/lib/avatar-url";
import { aggregateWishReactions } from "@/lib/bday-wall";
import { sanitizeDbError } from "@/lib/db-error";
import { googleAvatarFromMetadata, isAllowedAvatarUrl } from "@/lib/google-avatar";
import { isAllowedMediaUrl, toProxyMediaUrl, type MediaBucket } from "@/lib/media-url";
import { UPI_QR_BUCKET, qrStoragePath } from "@/lib/qr-url";
import { DECISION_WINDOW_DAYS } from "@/lib/reminders";
import { isBannerThemeId } from "@/lib/member-banners";
import { isValidPlateTheme } from "@/lib/room-plates";
import { roomNameError } from "@/lib/room-name";
import { splitAmount } from "@/lib/split";
import { getBrowserSupabase } from "@/lib/supabase/client";
import {
  DataError,
  isAdminRole,
  type AccessState,
  type AppNotification,
  type Celebration,
  type Expense,
  type JoinRequestOutcome,
  type Member,
  type MemberStatus,
  type Payer,
  type Poll,
  type Pool,
  type Room,
  type RoomSettingsInput,
  type RoomSummary,
  type Session,
  type Surprise,
  type UpiAccount,
  type WishReactionsMap,
} from "@/lib/types";
import type { DataApi } from "./api";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

function isAuthNetworkError(err: { name?: string; status?: number; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (err.name === "AuthRetryableFetchError") return true;
  if (err.status === 0 || (typeof err.status === "number" && err.status >= 500)) return true;
  return /failed to fetch|networkerror|fetch failed|load failed/i.test(err.message ?? "");
}

function fail(error: { message?: string; code?: string } | null): never {
  const { code, message } = sanitizeDbError(error);
  throw new DataError(code, message);
}

async function uploadMedia(bucket: MediaBucket, scope: string, file: File, replaceUrl?: string | null): Promise<string> {
  const form = new FormData();
  form.set("bucket", bucket);
  form.set("scope", scope);
  if (replaceUrl) form.set("replaceUrl", replaceUrl);
  form.set("file", file);
  const res = await fetch("/api/media/upload", { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !body?.url || !isAllowedMediaUrl(body.url, bucket)) {
    if (res.status === 401) throw new DataError("not_signed_in");
    throw new DataError("invalid_input", body?.error ?? "Couldn't upload that image. Try again.");
  }
  return body.url;
}

const sb = () => getBrowserSupabase();

const googleAvatarFlag = (userId: string) => `bdap-google-avatar-removed:${userId}`;

function googleAvatarAttempted(userId: string): boolean {
  try {
    return window.localStorage.getItem(googleAvatarFlag(userId)) === "1";
  } catch {
    return true; // storage unavailable: don't retry on every session load
  }
}

function markGoogleAvatarAttempted(userId: string): void {
  try {
    window.localStorage.setItem(googleAvatarFlag(userId), "1");
  } catch {
    // best effort only
  }
}

/**
 * One-time (per browser) seed of the Google profile photo as the default
 * avatar. The server stores the Google URL directly (no download); only mark
 * attempted once the server responds cleanly so transient failures (or a
 * missing migration) don't permanently block seeding after re-login.
 */
async function seedGoogleAvatar(): Promise<string | null> {
  try {
    const res = await fetch("/api/avatar/google", { method: "POST" });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { url?: string | null; reason?: string } | null;
    return body?.url && isAllowedAvatarUrl(body.url) ? body.url : null;
  } catch {
    return null;
  }
}

async function uid(): Promise<string> {
  const { data } = await sb().auth.getUser();
  if (!data.user) throw new DataError("not_signed_in");
  return data.user.id;
}

function toMember(r: Row): Member {
  return {
    userId: r.user_id, fullName: r.full_name, username: r.username, avatarUrl: (() => { const u = toProxyMediaUrl(r.avatar_url); return isAllowedAvatarUrl(u) ? u : null; })(),
    birthMonth: r.birth_month, birthDay: r.birth_day, birthdayEdited: Boolean(r.birthday_edited), role: r.role, status: r.status, requestedAt: r.requested_at,
    requestSource: r.request_source ?? null, requestMessage: r.request_message ?? null, requestBlocked: Boolean(r.request_blocked),
    bannerTheme: isBannerThemeId(r.banner_theme) ? r.banner_theme : null,
  };
}

function toUpi(r: Row): UpiAccount {
  return { id: r.id, upiId: r.upi_id, payeeName: r.payee_name, ownerUserId: r.owner_user_id, qrImageUrl: toProxyMediaUrl(r.qr_image_url), sortOrder: r.sort_order, active: r.active };
}

function toNotification(r: Row): AppNotification {
  return {
    id: r.id, roomId: r.room_id, celebrationId: r.celebration_id, kind: r.kind, title: r.title, body: r.body, url: r.url,
    createdAt: r.created_at, readAt: r.read_at, priority: Boolean(r.priority),
  };
}

type Names = Map<string, string> & { approvedCount?: number; approvedIds?: Set<string> };

async function memberNames(roomId: string): Promise<Names> {
  const { data, error } = await sb().rpc("room_members", { p_room: roomId });
  if (error) fail(error);
  const rows = data as Row[];
  const names: Names = new Map(rows.map((m) => [m.user_id as string, m.full_name as string]));
  names.approvedCount = rows.filter((m) => m.status === "approved").length;
  names.approvedIds = new Set(rows.filter((m) => m.status === "approved").map((m) => m.user_id as string));
  return names;
}

function toCelebration(r: Row, names: Names): Celebration {
  const payers = Math.max(1, (names.approvedCount ?? 1) - 1);
  return {
    id: r.id, roomId: r.room_id, birthdayUserId: r.birthday_user_id, birthdayName: names.get(r.birthday_user_id) ?? "A classmate",
    date: r.celebration_date, status: r.status, decision: r.decision ?? "pending",
    purpose: r.purpose ?? null, totalExpense: r.total_expense ?? null, plan: r.plan ?? null,
    splitAmount: splitAmount(r.total_expense, payers),
  };
}

/** Never show a surprise for someone who left/was removed (or a past date). */
function currentCelebrations(rows: Row[], names: Names): Celebration[] {
  const today = todayIST();
  return rows
    .filter((r) => names.approvedIds?.has(r.birthday_user_id) && r.celebration_date >= today)
    .map((r) => toCelebration(r, names));
}

function toExpense(r: Row): Expense {
  return {
    id: r.id, roomId: r.room_id ?? "", title: r.title, purpose: r.purpose, totalAmount: r.total_amount, splitAmount: r.split_amount,
    upi: r.upi_account_id ? { id: r.upi_account_id, upiId: r.upi_id, payeeName: r.payee_name, qrImageUrl: toProxyMediaUrl(r.qr_image_url) } : null,
    dueDate: r.due_date, status: r.status, createdById: r.created_by, createdByName: r.created_by_name,
    paidCount: r.paid_count, eligibleCount: r.eligible_count,
    // unpaid_count arrived with 20261209000200; before that, fall back to the old guess.
    unpaidCount: typeof r.unpaid_count === "number"
      ? r.unpaid_count
      : Math.max(0, (r.eligible_count ?? 0) - (r.paid_count ?? 0) - (r.my_paid_at ? 0 : 1)),
    collected: r.collected, myPaidAt: r.my_paid_at, myClaimedAt: r.my_claimed_at ?? null, myRejectedAt: r.my_rejected_at ?? null, myAmount: r.my_amount,
  };
}

function toPayer(r: Row): Payer {
  return {
    userId: r.user_id, fullName: r.full_name, username: r.username, upiId: r.upi_id ?? null, amount: r.amount,
    paidAt: r.marked_paid_at ?? r.paid_at ?? null, claimedAt: r.claimed_at ?? null, recordedBy: r.recorded_by ?? null,
  };
}

/** Postgres `time` comes back as "HH:MM:SS". */
const hhmm = (t: string | null | undefined, fallback: string) => (t ? String(t).slice(0, 5) : fallback);

function roomSettingsRow(input: RoomSettingsInput): Row {
  return {
    name: input.name.trim(), college: input.college.trim() || null, amount_mode: input.amountMode, amount: input.amountMode === "any" ? null : input.amount,
    payers_per_upi: input.payersPerUpi, remind_week_before: input.remindWeekBefore,
    remind_day_before: input.remindDayBefore, remind_on_day: input.remindOnDay,
    remind_week_before_at: input.remindWeekBeforeAt, remind_day_before_at: input.remindDayBeforeAt,
    remind_on_day_at: input.remindOnDayAt, send_birthday_wish: input.sendBirthdayWish, auto_celebrate: input.autoCelebrate,
    allow_link_join_requests: input.allowLinkJoinRequests ?? true,
    plate_theme: isValidPlateTheme(input.plateTheme) ? input.plateTheme : "default",
  };
}

let channelSeq = 0;

function isMissingWishReactionsError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /wish_reactions|schema cache|does not exist/i.test(error.message ?? "");
}

export const supabaseApi: DataApi = {
  mode: "supabase",

  async getSession(): Promise<Session | null> {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new DataError("unknown", "offline");
    }
    let { data, error } = await sb().auth.getUser();
    if (error && isAuthNetworkError(error)) throw error;
    // Reopening after the access token expired can race the refresh (proxy,
    // another tab, or this client's auto-refresh rotating the refresh token),
    // making a signed-in user look signed out. If an auth cookie is present,
    // give the refresh a moment and check once more before giving up.
    if (!data.user && typeof document !== "undefined" && /(?:^|;\s*)sb-[^=]*-auth-token(?:\.\d+)?=/.test(document.cookie)) {
      await new Promise((r) => setTimeout(r, 600));
      await sb().auth.getSession().catch(() => null);
      ({ data, error } = await sb().auth.getUser());
      if (error && isAuthNetworkError(error)) throw error;
    }
    const user = data.user;
    if (!user) return null;
    // `deleted_at` arrives with the delete-account migration. Fall back to the
    // old column list so a deploy that lands first doesn't look like every
    // profile vanished, while still throwing on network/offline failures so
    // Providers keeps the cached profile.
    const first = await sb().from("profiles").select("id, full_name, username, dob, avatar_url, deleted_at, banner_theme").eq("id", user.id).maybeSingle();
    let p: Row | null = first.data as Row | null;
    if (first.error) {
      // Fall back step by step so a deploy that lands before a migration
      // still loads the profile (just without the newest column).
      const retry = await sb().from("profiles").select("id, full_name, username, dob, avatar_url, banner_theme").eq("id", user.id).maybeSingle();
      if (retry.error) {
        const last = await sb().from("profiles").select("id, full_name, username, dob, avatar_url").eq("id", user.id).maybeSingle();
        if (last.error) fail(last.error);
        p = last.data as Row | null;
      } else {
        p = retry.data as Row | null;
      }
    }
    const meta = user.user_metadata ?? {};
    let avatarUrl: string | null = p && isAllowedAvatarUrl(p.avatar_url) ? p.avatar_url : null;
    if (p && !p.deleted_at && !avatarUrl) {
      if (googleAvatarFromMetadata(meta) && !googleAvatarAttempted(user.id)) {
        avatarUrl = await seedGoogleAvatar();
      }
    }
    return {
      userId: user.id,
      email: user.email ?? null,
      suggestedName: (meta.full_name as string) ?? (meta.name as string) ?? null,
      profile: p && !p.deleted_at
        ? {
            id: p.id,
            fullName: p.full_name,
            username: p.username,
            dob: p.dob,
            avatarUrl,
            bannerTheme: isBannerThemeId(p.banner_theme) ? p.banner_theme : null,
          }
        : null,
    };
  },

  async signInWithGoogle(next = "/") {
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await sb().auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
    if (error) fail(error);
  },

  async signOut() {
    await sb().auth.signOut();
  },

  async usernameAvailable(username) {
    const { data, error } = await sb().rpc("username_available", { p_username: username });
    if (error) fail(error);
    return Boolean(data);
  },

  async profileUpdateStatus() {
    const { data, error } = await sb().rpc("profile_update_status");
    if (error) fail(error);
    const r = ((data as Row[] | null) ?? [])[0];
    return {
      usedCount: Number(r?.used_count ?? 0),
      maxUpdates: Number(r?.max_updates ?? 2),
      remaining: Number(r?.remaining ?? 2),
      nextAvailableAt: (r?.next_available_at as string | null) ?? null,
    };
  },

  async saveProfile(input) {
    const { data: userData } = await sb().auth.getUser();
    if (!userData.user) throw new DataError("not_signed_in");
    const id = userData.user.id;
    const googleAvatar = googleAvatarFromMetadata(userData.user.user_metadata ?? {});
    const fields = {
      full_name: input.fullName.trim(),
      username: input.username.toLowerCase(),
      dob: input.dob,
      avatar_url: googleAvatar,
    };
    // Insert the first time, then update only the editable columns.
    // (No upsert: that would also try to update `id`, which users may not change.)
    const read = await sb().from("profiles").select("id, full_name, username, deleted_at").eq("id", id).maybeSingle();
    let existing: Row | null = read.data;
    if (read.error) {
      // Pre-migration database: no `deleted_at` column yet.
      const retry = await sb().from("profiles").select("id, full_name, username").eq("id", id).maybeSingle();
      if (retry.error) fail(retry.error);
      existing = retry.data;
    }
    if (existing && !existing.deleted_at && existing.full_name === fields.full_name && existing.username === fields.username) {
      return;
    }
    // The date of birth is locked once saved, and editing the name/username
    // should never overwrite a custom uploaded avatar (or cleared preference).
    const editable = { full_name: fields.full_name, username: fields.username };
    // A deleted account leaves a placeholder row (name only) so its payment rows
    // keep their foreign key. Signing up again reclaims that row (and the history);
    // only the definer function may clear `deleted_at` and restore the birth date.
    const { error } = existing
      ? existing.deleted_at
        ? await sb().rpc("restore_my_profile", { p_full_name: fields.full_name, p_username: fields.username, p_dob: fields.dob })
        : await sb().from("profiles").update(editable).eq("id", id)
      : await sb().from("profiles").insert({ id, ...fields });
    if (error) fail(error);
    // restore_my_profile resets avatar_url to null, so a Google user who
    // deleted their account and signed in again lost their photo. Put the
    // Google default back (best effort; getSession seeding is the backstop).
    if (existing?.deleted_at && googleAvatar) {
      await sb().from("profiles").update({ avatar_url: googleAvatar }).eq("id", id).is("avatar_url", null);
    }
  },

  async uploadAvatar(file) {
    const id = await uid();
    const { data: prev } = await sb().from("profiles").select("avatar_url").eq("id", id).maybeSingle();
    const prevUrl = (prev as Row | null)?.avatar_url as string | null | undefined;
    const publicUrl = await uploadMedia(AVATARS_BUCKET, "avatar", file, prevUrl);

    const { error: dbErr } = await sb().from("profiles").update({ avatar_url: publicUrl }).eq("id", id);
    if (dbErr) {
      fail(dbErr);
    }
    return publicUrl;
  },

  async removeAvatar() {
    const id = await uid();
    const { data: prev } = await sb().from("profiles").select("avatar_url").eq("id", id).maybeSingle();
    const { error } = await sb().from("profiles").update({ avatar_url: null }).eq("id", id);
    if (error) fail(error);
    markGoogleAvatarAttempted(id);
    const oldPath = avatarStoragePath((prev as Row | null)?.avatar_url);
    if (oldPath) {
      await sb().storage.from(AVATARS_BUCKET).remove([oldPath]).catch(() => {});
    }
  },

  async updateBannerTheme(theme) {
    if (!isBannerThemeId(theme)) throw new DataError("invalid_input");
    const id = await uid();
    // Only ever switches the template; whether a banner exists at all is
    // decided by profiles.banner_theme being set in the database.
    const { error } = await sb().from("profiles").update({ banner_theme: theme }).eq("id", id).not("banner_theme", "is", null);
    if (error) fail(error);
  },

  async deleteAccount() {
    const { data: userData } = await sb().auth.getUser().catch(() => ({ data: { user: null } }));
    const res = await fetch("/api/account/delete", { method: "POST" });
    if (res.ok) {
      // A fresh signup after deletion should get the Google default avatar
      // again, even if this browser once recorded a deliberate removal.
        if (userData.user) {
          try {
            window.localStorage.removeItem(googleAvatarFlag(userData.user.id));
        } catch {
          // best effort only
        }
      }
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (res.status === 401) throw new DataError("not_signed_in");
    throw new DataError("unknown", body?.error ?? "Couldn't delete your account. Try again.");
  },

  async previewRoom(code) {
    const { data, error } = await sb().rpc("preview_room", { p_code: code });
    if (error) fail(error);
    const r = (data as Row[])[0];
    if (!r) return null;
    return { roomId: r.room_id, name: r.name, memberCount: r.member_count, moderatorFirstName: r.moderator_name, myStatus: r.my_status };
  },

  async requestJoin(code): Promise<JoinRequestOutcome> {
    const { data, error } = await sb().rpc("request_join", { p_code: code });
    if (error) fail(error);
    const r = (data as Row[])[0];
    return { roomId: r.room_id as string, status: r.status as JoinRequestOutcome["status"] };
  },

  async requestJoinFromLink(roomId, message, path): Promise<JoinRequestOutcome> {
    const { data, error } = await sb().rpc("request_join_from_link", {
      p_room: roomId, p_message: message, p_path: path,
    });
    if (error) fail(error);
    const r = (data as Row[])[0];
    if (!r) throw new DataError("not_found");
    return { roomId: r.room_id as string, status: r.status as JoinRequestOutcome["status"] };
  },

  async joinRequestState(roomId) {
    const { data, error } = await sb().rpc("join_request_state", { p_room: roomId });
    if (error) fail(error);
    const r = (data as Row[] | null)?.[0];
    return (r?.state as "none" | "pending" | "cooldown" | "rate_limited" | "unavailable" | "member") ?? "none";
  },

  async roomAccessState(roomId): Promise<AccessState> {
    const { data, error } = await sb().rpc("room_access_state", { p_room: roomId });
    if (error) fail(error);
    const r = (data as Row[] | null)?.[0];
    return (r?.state as AccessState) ?? "not_found";
  },

  async blockUser(roomId, userId) {
    const { error } = await sb().rpc("block_user", { p_room: roomId, p_user: userId });
    if (error) fail(error);
  },

  async myRooms(): Promise<RoomSummary[]> {
    const me = await uid();
    const summary = await sb().rpc("my_rooms_summary");
    let rooms: RoomSummary[];
    if (!summary.error && Array.isArray(summary.data)) {
      rooms = (summary.data as Row[]).map((r) => ({
        id: r.id, name: r.name, myRole: r.my_role, myStatus: r.my_status,
        pendingCount: typeof r.pending_count === "number" ? r.pending_count : undefined,
        plateTheme: isValidPlateTheme(r.plate_theme) ? r.plate_theme : "default",
        memberCount: typeof r.member_count === "number" ? r.member_count : undefined,
      }));
    } else {
      const { data, error } = await sb().from("memberships").select("role, status, rooms(id, name)").eq("user_id", me).neq("status", "declined");
      if (error) fail(error);
      rooms = (data as Row[]).filter((m) => m.rooms).map((m) => ({ id: m.rooms.id, name: m.rooms.name, myRole: m.role, myStatus: m.status }));
    }
    // Older my_rooms_summary has no pending_count: count directly.
    // memberships_select lets room admins read pending rows of their rooms.
    const needCount = rooms.filter((r) => r.pendingCount === undefined && r.myStatus === "approved" && isAdminRole(r.myRole));
    if (needCount.length) {
      const { data: pending } = await sb()
        .from("memberships")
        .select("room_id")
        .eq("status", "pending")
        .in("room_id", needCount.map((r) => r.id));
      const counts = new Map<string, number>();
      for (const row of (pending ?? []) as Row[]) counts.set(row.room_id, (counts.get(row.room_id) ?? 0) + 1);
      for (const r of needCount) r.pendingCount = counts.get(r.id) ?? 0;
    }
    for (const r of rooms) r.pendingCount ??= 0;
    return rooms;
  },

  async getRoom(roomId): Promise<Room | null> {
    const me = await uid();
    // Fresh access check (never the stale cache) before returning any room data.
    const { data: accessRows, error: accessErr } = await sb().rpc("room_access_state", { p_room: roomId });
    if (accessErr) fail(accessErr);
    const state = (accessRows as Row[] | null)?.[0]?.state as AccessState | undefined;
    if (state === "not_found" || state === null) return null;

    // Membership row for the caller. With the tightened memberships_select only
    // an approved own row or an admin's rows are directly readable.
    const { data: m } = await sb().from("memberships").select("role, status").eq("room_id", roomId).eq("user_id", me).maybeSingle();

    if (state === "member") {
      const { data: r, error: rErr } = await sb().from("rooms").select("*").eq("id", roomId).maybeSingle();
      if (rErr) fail(rErr);
      if (!r) return null;
      const approved = m?.status === "approved";
      return {
        id: r.id, name: r.name, college: r.college ?? null, code: approved ? r.code : null, amountMode: r.amount_mode, amount: r.amount,
        payersPerUpi: r.payers_per_upi, remindWeekBefore: r.remind_week_before, remindDayBefore: r.remind_day_before,
        remindOnDay: r.remind_on_day, remindWeekBeforeAt: hhmm(r.remind_week_before_at, "18:00"),
        remindDayBeforeAt: hhmm(r.remind_day_before_at, "18:00"), remindOnDayAt: hhmm(r.remind_on_day_at, "07:30"),
        sendBirthdayWish: r.send_birthday_wish ?? true, autoCelebrate: r.auto_celebrate ?? false,
        allowLinkJoinRequests: r.allow_link_join_requests ?? true,
        plateTheme: isValidPlateTheme(r.plate_theme) ? r.plate_theme : "default",
        createdBy: r.created_by, myRole: m?.role ?? "member", myStatus: m?.status ?? "approved",
      };
    }

    // state === "not_member": only a pending caller reaches here (e.g. the
    // waiting screen). pending_room_info is SECURITY DEFINER and returns the
    // caller's own pending membership row without exposing other rooms.
    const { data: pending } = await sb().rpc("pending_room_info", { p_room: roomId });
    const p = (pending as Row[] | null | undefined)?.[0];
    if (!p || p.my_status !== "pending") return null;
    return {
      id: p.id, name: p.name, college: null, code: null, amountMode: "suggested", amount: null,
      payersPerUpi: 20, remindWeekBefore: false, remindDayBefore: true, remindOnDay: true,
      remindWeekBeforeAt: "18:00", remindDayBeforeAt: "18:00", remindOnDayAt: "07:30",
      sendBirthdayWish: true, autoCelebrate: false, allowLinkJoinRequests: true,
      plateTheme: "default",
      createdBy: "", myRole: p.my_role, myStatus: p.my_status,
    };
  },

  async createRoom(input) {
    const nameError = roomNameError(input.name);
    if (nameError) throw new DataError("invalid_input", nameError);
    for (const a of input.upiAccounts) {
      if (a.qrImageUrl && !isAllowedMediaUrl(a.qrImageUrl, "upi-qr")) {
        throw new DataError("invalid_input", "Invalid QR image URL.");
      }
    }
    const { data, error } = await sb().rpc("create_room", {
      p_name: input.name.trim(),
      p_amount_mode: input.amountMode,
      p_amount: input.amount,
      p_payers_per_upi: input.payersPerUpi,
      p_remind_week_before: input.remindWeekBefore,
      p_remind_day_before: input.remindDayBefore,
      p_remind_on_day: input.remindOnDay,
      p_upi_accounts: input.upiAccounts.map((a) => ({ upi_id: a.upiId, payee_name: a.payeeName, owner_user_id: a.ownerUserId, qr_image_url: a.qrImageUrl ?? "" })),
      p_college: input.college.trim() || null,
    });
    if (error) fail(error);
    const roomId = data as string;
    // create_room() sets the basics; the reminder times and approval options go in here.
    const { upiAccounts: _upi, ...settings } = input;
    const { error: settingsError } = await sb().from("rooms").update(roomSettingsRow(settings)).eq("id", roomId);
    if (settingsError) fail(settingsError);
    const { data: r } = await sb().from("rooms").select("code").eq("id", roomId).single();
    return { roomId, code: r?.code as string };
  },

  async updateRoom(roomId, input) {
    const nameError = roomNameError(input.name);
    if (nameError) throw new DataError("invalid_input", nameError);
    const { error } = await sb().from("rooms").update(roomSettingsRow(input)).eq("id", roomId);
    if (error) fail(error);
  },

  async regenerateCode(roomId) {
    const { data, error } = await sb().rpc("regenerate_room_code", { p_room: roomId });
    if (error) fail(error);
    return data as string;
  },

  async deleteRoom(roomId) {
    const { error } = await sb().rpc("delete_room", { p_room: roomId });
    if (error) fail(error);
  },

  async leaveRoom(roomId) {
    // RPC handles moderator succession (co-moderator, else longest-serving
    // member), sole-member room deletion, and celebration cleanup.
    const { error } = await sb().rpc("leave_room", { p_room: roomId });
    if (error) fail(error);
  },

  async listMembers(roomId) {
    const { data, error } = await sb().rpc("room_members", { p_room: roomId });
    if (error) fail(error);
    return (data as Row[]).map(toMember);
  },

  async decideRequest(roomId, userId, approve) {
    const { error } = await sb().rpc("decide_request", { p_room: roomId, p_user: userId, p_approve: approve });
    if (error) fail(error);
  },

  async setMemberRole(roomId, userId, role) {
    const { error } = await sb().rpc("set_member_role", { p_room: roomId, p_user: userId, p_role: role });
    if (error) fail(error);
  },

  async removeMember(roomId, userId) {
    const { error } = await sb().rpc("remove_member", { p_room: roomId, p_user: userId });
    if (error) fail(error);
  },

  async setMemberBirthday(roomId, userId, birthday) {
    const { error } = await sb().rpc("set_member_birthday", { p_room: roomId, p_user: userId, p_month: birthday?.month ?? null, p_day: birthday?.day ?? null });
    if (error) fail(error);
  },

  async startBirthday(roomId, userId) {
    const { error } = await sb().rpc("start_birthday", { p_room: roomId, p_user: userId });
    if (error) fail(error);
  },

  onMembershipChange(roomId, cb) {
    let channel: ReturnType<ReturnType<typeof sb>["channel"]> | null = null;
    let closed = false;
    void uid().then((me) => {
      if (closed) return;
      channel = sb()
        .channel(`membership-${roomId}-${++channelSeq}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "memberships", filter: `user_id=eq.${me}` }, (payload) => {
          const row = payload.new as Row;
          if (row?.room_id === roomId && row.status) cb(row.status as MemberStatus);
        })
        .subscribe();
    });
    // Realtime can miss events on flaky mobile networks: poll as a backstop while visible.
    const poll = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const { data } = await sb().rpc("my_membership_in_room", { p_room: roomId });
      if (data?.error) return;
      const row = (data.data as Row[] | null)?.[0];
      if (row?.status) cb(row.status as MemberStatus);
    };
    const timer = setInterval(() => void poll(), 30_000);
    const onVis = () => {
      if (typeof document !== "undefined" && !document.hidden) void poll();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      closed = true;
      clearInterval(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      if (channel) void sb().removeChannel(channel);
    };
  },

  async listUpiAccounts(roomId) {
    const { data, error } = await sb().from("room_upi_accounts").select("*").eq("room_id", roomId).order("sort_order");
    if (error) fail(error);
    return (data as Row[]).map(toUpi);
  },

  async addUpiAccount(roomId, input) {
    if (input.qrImageUrl && !isAllowedMediaUrl(input.qrImageUrl, "upi-qr")) {
      throw new DataError("invalid_input", "Invalid QR image URL.");
    }
    const { data: existing } = await sb().from("room_upi_accounts").select("sort_order").eq("room_id", roomId).order("sort_order", { ascending: false }).limit(1);
    const order = ((existing?.[0]?.sort_order as number | undefined) ?? -1) + 1;
    const { error } = await sb().from("room_upi_accounts").insert({
      room_id: roomId, upi_id: input.upiId.trim(), payee_name: input.payeeName.trim(),
      owner_user_id: input.ownerUserId, qr_image_url: input.qrImageUrl, sort_order: order,
    });
    if (error) fail(error);
  },

  async updateUpiAccount(roomId, accountId, patch) {
    if (patch.qrImageUrl !== undefined && patch.qrImageUrl !== null && !isAllowedMediaUrl(patch.qrImageUrl, "upi-qr")) {
      throw new DataError("invalid_input", "Invalid QR image URL.");
    }
    let oldQrPath: string | null = null;
    if (patch.qrImageUrl !== undefined) {
      const { data: prev } = await sb().from("room_upi_accounts").select("qr_image_url").eq("id", accountId).eq("room_id", roomId).maybeSingle();
      const prevUrl = (prev as Row | null)?.qr_image_url as string | null | undefined;
      if (prevUrl && prevUrl !== patch.qrImageUrl) oldQrPath = qrStoragePath(prevUrl);
    }
    const row: Row = {};
    if (patch.upiId !== undefined) row.upi_id = patch.upiId.trim();
    if (patch.payeeName !== undefined) row.payee_name = patch.payeeName.trim();
    if (patch.ownerUserId !== undefined) row.owner_user_id = patch.ownerUserId;
    if (patch.qrImageUrl !== undefined) row.qr_image_url = patch.qrImageUrl;
    if (patch.active !== undefined) row.active = patch.active;
    if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
    const { error } = await sb().from("room_upi_accounts").update(row).eq("id", accountId).eq("room_id", roomId);
    if (error) fail(error);
    if (oldQrPath) await sb().storage.from(UPI_QR_BUCKET).remove([oldQrPath]).catch(() => {});
  },

  async deleteUpiAccount(roomId, accountId) {
    const { data: prev } = await sb().from("room_upi_accounts").select("qr_image_url").eq("id", accountId).eq("room_id", roomId).maybeSingle();
    const oldQrPath = qrStoragePath((prev as Row | null)?.qr_image_url);
    const { error } = await sb().from("room_upi_accounts").delete().eq("id", accountId).eq("room_id", roomId);
    if (error) fail(error);
    if (oldQrPath) await sb().storage.from(UPI_QR_BUCKET).remove([oldQrPath]).catch(() => {});
  },

  async uploadQrImage(roomId, file, replaceUrl) {
    await uid();
    return uploadMedia(UPI_QR_BUCKET, roomId, file, replaceUrl);
  },

  async upcomingCelebrations(roomId) {
    // Make sure upcoming birthdays have a celebration row even before the job runs.
    await sb().rpc("ensure_room_celebrations", { p_room: roomId });
    const [{ data, error }, names] = await Promise.all([
      sb().from("celebrations").select("*").eq("room_id", roomId).eq("decision", "celebrate")
        .in("status", ["upcoming", "live"]).lte("celebration_date", addDays(todayIST(), 7)).order("celebration_date"),
      memberNames(roomId),
    ]);
    if (error) fail(error);
    return currentCelebrations(data as Row[], names);
  },

  async adminCelebrations(roomId) {
    await sb().rpc("ensure_room_celebrations", { p_room: roomId });
    const [{ data, error }, names] = await Promise.all([
      sb().from("celebrations").select("*").eq("room_id", roomId).in("status", ["upcoming", "live"])
        .lte("celebration_date", addDays(todayIST(), DECISION_WINDOW_DAYS)).order("celebration_date"),
      memberNames(roomId),
    ]);
    if (error) fail(error);
    return currentCelebrations(data as Row[], names);
  },

  async setCelebrationDecision(celebrationId, decision) {
    const { error } = await sb().rpc("set_celebration_decision", { p_celebration: celebrationId, p_decision: decision });
    if (error) fail(error);
  },

  async getCelebration(id) {
    const { data, error } = await sb().from("celebrations").select("*").eq("id", id).maybeSingle();
    if (error) fail(error);
    if (!data) return null;
    const names = await memberNames(data.room_id);
    if (!names.approvedIds?.has(data.birthday_user_id)) return null;
    return toCelebration(data, names);
  },

  async openSurprise(id): Promise<Surprise> {
    const { data, error } = await sb().rpc("open_surprise", { p_celebration: id });
    if (error) fail(error);
    const r = (data as Row[])[0];
    if (!r) throw new DataError("not_found");
    return {
      celebrationId: r.celebration_id, roomId: r.room_id, birthdayName: r.birthday_name, date: r.celebration_date,
      upi: r.upi_account_id ? { id: r.upi_account_id, upiId: r.upi_id, payeeName: r.payee_name, qrImageUrl: toProxyMediaUrl(r.qr_image_url) } : null,
      amountMode: r.amount_mode, amount: r.amount, allUpiFull: r.all_upi_full, myPaidAt: r.my_paid_at, myClaimedAt: r.my_claimed_at ?? null, myRejectedAt: r.my_rejected_at ?? null, myAmount: r.my_amount,
      purpose: r.purpose ?? null, plan: r.plan ?? null, totalExpense: r.total_expense ?? null, splitAmount: r.split_amount ?? null,
    };
  },

  async markPaid(id, paid, amount) {
    const { error } = await sb().rpc("mark_paid", { p_celebration: id, p_paid: paid, p_amount: amount ?? null });
    if (error) fail(error);
  },

  async getPool(id): Promise<Pool> {
    const { data, error } = await sb().rpc("celebration_pool", { p_celebration: id });
    if (error) fail(error);
    const r = (data as Row[])[0] ?? { paid_count: 0, eligible_count: 0, total_amount: 0 };
    return { paidCount: r.paid_count, eligibleCount: r.eligible_count, totalAmount: r.total_amount };
  },

  async getPayers(id): Promise<Payer[]> {
    const { data, error } = await sb().rpc("celebration_payers", { p_celebration: id });
    if (error) fail(error);
    return (data as Row[]).map(toPayer);
  },

  onPoolChange(_id, cb) {
    // Other people's contributions are hidden by RLS, so poll slowly while the tab is visible.
    const INTERVAL_MS = 45_000;
    let lastPoll = Date.now();
    const poll = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      lastPoll = Date.now();
      cb();
    };
    const timer = setInterval(poll, INTERVAL_MS);
    const onVis = () => {
      if (typeof document !== "undefined" && !document.hidden && Date.now() - lastPoll >= INTERVAL_MS) {
        poll();
      }
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    };
  },

  async setCelebrationDetails(celebrationId, input) {
    const { error } = await sb().rpc("set_celebration_details", {
      p_celebration: celebrationId, p_purpose: input.purpose ?? "", p_total: input.totalExpense, p_plan: input.plan ?? "",
    });
    if (error) fail(error);
  },

  async recordCelebrationPayment(celebrationId, userId, paid, amount) {
    const { error } = await sb().rpc("record_celebration_payment", { p_celebration: celebrationId, p_user: userId, p_paid: paid, p_amount: amount ?? null });
    if (error) fail(error);
  },

  async listPolls(celebrationId) {
    const { data, error } = await sb().rpc("polls_view", { p_celebration: celebrationId });
    if (error) fail(error);
    const polls = new Map<string, Poll>();
    for (const r of data as Row[]) {
      let poll = polls.get(r.poll_id);
      if (!poll) {
        poll = {
          id: r.poll_id, roomId: "", celebrationId, question: r.question, status: r.status,
          winnerOptionId: r.winner_option_id, options: [], myVote: r.my_vote, totalVotes: 0,
        };
        polls.set(r.poll_id, poll);
      }
      poll.options.push({ id: r.option_id, label: r.label, price: r.price, votes: r.votes });
      poll.totalVotes += r.votes as number;
    }
    return [...polls.values()];
  },

  async createPoll(celebrationId, question, options) {
    const { error } = await sb().rpc("create_poll", {
      p_celebration: celebrationId, p_question: question, p_options: options.map((o) => ({ label: o.label, price: o.price ?? "" })),
    });
    if (error) fail(error);
  },

  async votePoll(pollId, optionId) {
    const { error } = await sb().rpc("vote_poll", { p_poll: pollId, p_option: optionId });
    if (error) fail(error);
  },

  async closePoll(pollId) {
    const { error } = await sb().rpc("close_poll", { p_poll: pollId });
    if (error) fail(error);
  },

  async deletePoll(pollId) {
    const { error } = await sb().rpc("delete_poll", { p_poll: pollId });
    if (error) fail(error);
  },

  async listExpenses(roomId) {
    const { data, error } = await sb().rpc("room_expenses", { p_room: roomId });
    if (error) fail(error);
    return (data as Row[]).map((r) => toExpense({ ...r, room_id: roomId }));
  },

  async listUpiChoices(roomId) {
    const { data, error } = await sb().rpc("room_upi_choices", { p_room: roomId });
    if (error) fail(error);
    return (data as Row[]).map((r) => ({ id: r.id, upiId: r.upi_id, payeeName: r.payee_name }));
  },

  async requestExpense(roomId, input) {
    const { error } = await sb().rpc("request_expense", {
      p_room: roomId, p_title: input.title, p_purpose: input.purpose ?? "", p_total: input.totalAmount,
      p_upi: input.upiAccountId, p_due: input.dueDate,
    });
    if (error) fail(error);
  },

  async decideExpense(expenseId, approve) {
    const { error } = await sb().rpc("decide_expense", { p_expense: expenseId, p_approve: approve });
    if (error) fail(error);
  },

  async markExpensePaid(expenseId, paid, amount) {
    const { error } = await sb().rpc("mark_expense_paid", { p_expense: expenseId, p_paid: paid, p_amount: amount ?? null });
    if (error) fail(error);
  },

  async getExpensePayers(expenseId) {
    const { data, error } = await sb().rpc("expense_payers", { p_expense: expenseId });
    if (error) fail(error);
    return (data as Row[]).map(toPayer);
  },

  async recordExpensePayment(expenseId, userId, paid, amount) {
    const { error } = await sb().rpc("record_expense_payment", { p_expense: expenseId, p_user: userId, p_paid: paid, p_amount: amount ?? null });
    if (error) fail(error);
  },

  async remindExpenseUnpaid(expenseId) {
    const { data, error } = await sb().rpc("remind_expense_unpaid", { p_expense: expenseId });
    if (error) fail(error);
    return (data ?? 0) as number;
  },

  async closeExpense(expenseId) {
    const { error } = await sb().rpc("close_expense", { p_expense: expenseId });
    if (error) fail(error);
  },

  async deleteExpense(expenseId) {
    const { error } = await sb().rpc("delete_expense", { p_expense: expenseId });
    if (error) fail(error);
  },

  async getWall(celebrationId) {
    const me = await uid();
    const { data: infoRows, error } = await sb().rpc("wall_info", { p_celebration: celebrationId });
    if (error) {
      if (error.message?.includes("not_found")) return null;
      fail(error);
    }
    const i = (infoRows as Row[])[0];
    if (!i) return null;
    const { data: wishRows, error: wishError } = await sb().rpc("wall_wishes", { p_celebration: celebrationId });
    if (wishError) fail(wishError);
    const { data: myRow } = await sb().from("memberships").select("role, status").eq("room_id", i.room_id).eq("user_id", me).maybeSingle();
    const { data: quotaRows } = await sb().rpc("instant_image_quota", { p_celebration: celebrationId, p_user: me });
    const q = (quotaRows as Row[] | null)?.[0];
    return {
      info: {
        celebrationId: i.celebration_id, roomId: i.room_id, roomName: i.room_name, birthdayName: i.birthday_name, date: i.celebration_date,
        revealed: i.revealed, isBirthdayPerson: i.is_birthday_person, canModerate: myRow?.status === "approved" && isAdminRole(myRow.role),
        plan: i.plan, wishCount: i.wish_count,
        instantQuota: q
          ? { memberCount: q.member_count, groupCap: q.group_cap, myUploads: q.my_uploads, totalUploads: q.total_uploads, reservedSlots: q.reserved_slots, remaining: q.remaining }
          : { memberCount: 0, groupCap: 0, myUploads: 0, totalUploads: 0, reservedSlots: 0, remaining: 0 },
      },
      wishes: (wishRows as Row[]).map((w) => ({
        id: w.id, celebrationId, authorId: w.author_id, authorName: w.author_name, message: w.message, imageUrl: toProxyMediaUrl(w.image_url),
        isPrivate: w.is_private, color: w.color, x: w.x, y: w.y, rotation: w.rotation, createdAt: w.created_at, mine: w.author_id === me,
      })),
    };
  },

  async uploadWishPhoto(celebrationId, file) {
    await uid();
    return uploadMedia("wish-media", celebrationId, file);
  },

  async addWish(celebrationId, input) {
    if (input.imageUrl && !isAllowedMediaUrl(input.imageUrl, "wish-media")) {
      throw new DataError("invalid_input", "Invalid image URL.");
    }
    const { error } = await sb().rpc("add_wish", {
      p_celebration: celebrationId,
      p_message: input.message,
      p_private: input.isPrivate,
      p_color: input.color,
      p_image_url: input.imageUrl ?? null,
    });
    if (error) fail(error);
  },

  async moveWish(wishId, x, y) {
    const { error } = await sb().rpc("move_wish", { p_wish: wishId, p_x: x, p_y: y });
    if (error) fail(error);
  },

  async deleteWish(wishId) {
    // One server call: it applies the same rule as delete_wish and also removes
    // the note's uploaded photo, which the browser isn't allowed to do.
    const res = await fetch("/api/wishes/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wishId }),
    });
    if (res.ok) return;
    // Already gone: the wall just needs to reload.
    if (res.status === 404) return;
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    fail({ message: body?.error ?? (res.status === 401 ? "not_signed_in" : "unknown") });
  },

  async listWishReactions(wishIds): Promise<WishReactionsMap> {
    if (wishIds.length === 0) return {};
    const me = await uid();
    const { data, error } = await sb()
      .from("wish_reactions")
      .select("wish_id, user_id, emoji")
      .in("wish_id", wishIds);
    if (error) {
      // Migration may not be run yet: keep the UI working smoothly with local state.
      if (isMissingWishReactionsError(error)) return {};
      return {};
    }
    return aggregateWishReactions(
      ((data as Row[] | null) ?? []).map((r) => ({
        wishId: String(r.wish_id),
        userId: String(r.user_id),
        emoji: String(r.emoji),
      })),
      me,
    );
  },

  async toggleWishReaction(wishId, emoji): Promise<boolean> {
    const me = await uid();
    const { data: deleted, error: delErr } = await sb()
      .from("wish_reactions")
      .delete()
      .eq("wish_id", wishId)
      .eq("user_id", me)
      .eq("emoji", emoji)
      .select("id");
    if (delErr) {
      if (isMissingWishReactionsError(delErr)) return true;
      fail(delErr);
    }
    if (Array.isArray(deleted) && deleted.length > 0) return false;
    const { error: insErr } = await sb()
      .from("wish_reactions")
      .insert({ wish_id: wishId, user_id: me, emoji });
    if (insErr) {
      if (isMissingWishReactionsError(insErr)) return true;
      // Duplicate insert from rapid double-tap: treat as already reacted.
      if (insErr.code === "23505") return true;
      fail(insErr);
    }
    return true;
  },

  async myBirthdayWalls() {
    const { data, error } = await sb().rpc("my_birthday_walls");
    if (error) fail(error);
    return (data as Row[]).map((r) => ({ celebrationId: r.celebration_id, roomId: r.room_id, roomName: r.room_name, date: r.celebration_date, wishCount: r.wish_count }));
  },

  async roomPastWalls(roomId) {
    const { data, error } = await sb().rpc("room_past_walls", { p_room: roomId });
    if (error) fail(error);
    return (data as Row[]).map((r) => {
      const avatar = toProxyMediaUrl(r.avatar_url);
      return {
        celebrationId: String(r.celebration_id),
        roomId: String(r.room_id),
        birthdayUserId: String(r.birthday_user_id),
        birthdayName: String(r.birthday_name),
        avatarUrl: isAllowedAvatarUrl(avatar) ? avatar : null,
        date: String(r.celebration_date),
        wishCount: Number(r.wish_count),
        isMe: Boolean(r.is_me),
      };
    });
  },

  async listNotifications() {
    const { data, error } = await sb().from("notifications").select("*").order("created_at", { ascending: false }).limit(50);
    if (error) fail(error);
    return (data as Row[]).map(toNotification);
  },

  async markNotificationsRead(ids) {
    const me = await uid();
    let q = sb().from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", me).is("read_at", null);
    if (ids) q = q.in("id", ids);
    const { error } = await q;
    if (error) fail(error);
  },

  onNotification(cb) {
    let channel: ReturnType<ReturnType<typeof sb>["channel"]> | null = null;
    let closed = false;
    void uid().then((me) => {
      if (closed) return;
      channel = sb()
        .channel(`notifications-${++channelSeq}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${me}` }, (payload) => cb(toNotification(payload.new as Row)))
        .subscribe();
    }).catch(() => {});
    return () => {
      closed = true;
      if (channel) void sb().removeChannel(channel);
    };
  },

  async savePushSubscription(sub) {
    const res = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub) });
    if (!res.ok) throw new DataError("unknown", "Could not save the push subscription.");
  },

  async contactAdmins(target) {
    const { data, error } = await sb().rpc("contact_admins_about_payment", {
      p_celebration: "celebrationId" in target ? target.celebrationId : null,
      p_expense: "expenseId" in target ? target.expenseId : null,
    });
    if (error) fail(error);
    return (data ?? []) as string[];
  },

  async deletePushSubscription(endpoint) {
    await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint }) });
  },
};
