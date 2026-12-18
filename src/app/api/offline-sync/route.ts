// Executes queued offline mutations on behalf of the authenticated user.
// Runs both from the foreground app on reconnect and from the Service Worker
// Background Sync event when internet returns even with the browser closed.
import { NextResponse, type NextRequest } from "next/server";
import { isSameSiteOrigin } from "@/lib/auth-guard";
import { sanitizeDbError } from "@/lib/db-error";
import { isAllowedMediaUrl } from "@/lib/media-url";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { hasSupabase } from "@/lib/supabase/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { canDeleteWish } from "@/lib/wish-access";
import { WISH_MEDIA_BUCKET, wishMediaPath } from "@/lib/wish-media-url";
import type {
  CelebrationDecision,
  CelebrationDetailsInput,
  ExpenseInput,
  MemberStatus,
  PollOptionInput,
  ProfileInput,
  Role,
  RoomSettingsInput,
  UpiAccountInput,
  WishInput,
} from "@/lib/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

interface SyncItem {
  id: string;
  op: string;
  args: Record<string, unknown>;
  optimisticId?: string;
}

const PERMANENT_ERRORS = [
  "not_allowed",
  "not_found",
  "invalid_input",
  "username_taken",
  "profile_update_limit",
  "room_limit",
  "poll_limit",
  "already_confirmed",
  "profile_missing",
  "room_not_found",
];

function isPermanentError(err: { message?: string; code?: string } | null | undefined): boolean {
  const msg = err?.message ?? "";
  if (err?.code === "23505" || err?.code === "23514" || err?.code === "22P02") return true;
  return PERMANENT_ERRORS.some((k) => msg.includes(k));
}

function roomSettingsRow(input: RoomSettingsInput): Row {
  return {
    name: input.name.trim(),
    college: input.college.trim() || null,
    amount_mode: input.amountMode,
    amount: input.amountMode === "any" ? null : input.amount,
    payers_per_upi: input.payersPerUpi,
    remind_week_before: input.remindWeekBefore,
    remind_day_before: input.remindDayBefore,
    remind_on_day: input.remindOnDay,
    remind_week_before_at: input.remindWeekBeforeAt,
    remind_day_before_at: input.remindDayBeforeAt,
    remind_on_day_at: input.remindOnDayAt,
    send_birthday_wish: input.sendBirthdayWish,
    auto_celebrate: input.autoCelebrate,
  };
}

async function runOp(
  sb: Awaited<ReturnType<typeof getServerSupabase>>,
  user: { id: string },
  op: string,
  a: Record<string, unknown>,
  idMap: Map<string, string>,
  optimisticId?: string,
): Promise<{ ok: boolean; permanent?: boolean; error?: string }> {
  const fail = (err: { message?: string; code?: string } | null) => ({
    ok: false,
    permanent: isPermanentError(err),
    error: sanitizeDbError(err).message,
  });

  switch (op) {
    case "saveProfile": {
      const input = a.input as ProfileInput;
      const fields = {
        full_name: input.fullName.trim(),
        username: input.username.toLowerCase(),
        dob: input.dob,
        avatar_url: null,
      };
      const read = await sb.from("profiles").select("id, full_name, username, deleted_at").eq("id", user.id).maybeSingle();
      let existing: Row | null = read.data;
      if (read.error) {
        const retry = await sb.from("profiles").select("id, full_name, username").eq("id", user.id).maybeSingle();
        if (retry.error) return fail(retry.error);
        existing = retry.data;
      }
      if (existing && !existing.deleted_at && existing.full_name === fields.full_name && existing.username === fields.username) {
        return { ok: true };
      }
      const editable = { full_name: fields.full_name, username: fields.username };
      const { error } = existing
        ? existing.deleted_at
          ? await sb.rpc("restore_my_profile", { p_full_name: fields.full_name, p_username: fields.username, p_dob: fields.dob })
          : await sb.from("profiles").update(editable).eq("id", user.id)
        : await sb.from("profiles").insert({ id: user.id, ...fields });
      return error ? fail(error) : { ok: true };
    }

    case "updateRoom": {
      const { error } = await sb.from("rooms").update(roomSettingsRow(a.input as RoomSettingsInput)).eq("id", a.roomId as string);
      return error ? fail(error) : { ok: true };
    }

    case "addUpiAccount": {
      const roomId = a.roomId as string;
      const input = a.input as UpiAccountInput;
      if (input.qrImageUrl && !isAllowedMediaUrl(input.qrImageUrl, "upi-qr")) {
        return { ok: false, permanent: true, error: "Invalid QR image URL." };
      }
      const { data: existing } = await sb
        .from("room_upi_accounts")
        .select("sort_order")
        .eq("room_id", roomId)
        .order("sort_order", { ascending: false })
        .limit(1);
      const order = ((existing?.[0]?.sort_order as number | undefined) ?? -1) + 1;
      const { data: inserted, error } = await sb
        .from("room_upi_accounts")
        .insert({
          room_id: roomId,
          upi_id: input.upiId.trim(),
          payee_name: input.payeeName.trim(),
          owner_user_id: input.ownerUserId,
          qr_image_url: input.qrImageUrl,
          sort_order: order,
        })
        .select("id")
        .single();
      if (!error && optimisticId && inserted?.id) {
        idMap.set(optimisticId, inserted.id as string);
      }
      return error ? fail(error) : { ok: true };
    }

    case "updateUpiAccount": {
      const rawId = a.accountId as string;
      const accountId = idMap.get(rawId) ?? rawId;
      if (accountId.startsWith("offline-")) {
        return { ok: false, permanent: true, error: "not_found" };
      }
      const patch = a.patch as Partial<UpiAccountInput> & { active?: boolean; sortOrder?: number };
      const row: Row = {};
      if (patch.upiId !== undefined) row.upi_id = patch.upiId.trim();
      if (patch.payeeName !== undefined) row.payee_name = patch.payeeName.trim();
      if (patch.ownerUserId !== undefined) row.owner_user_id = patch.ownerUserId;
      if (patch.qrImageUrl !== undefined) {
        if (patch.qrImageUrl !== null && !isAllowedMediaUrl(patch.qrImageUrl, "upi-qr")) {
          return { ok: false, permanent: true, error: "Invalid QR image URL." };
        }
        row.qr_image_url = patch.qrImageUrl;
      }
      if (patch.active !== undefined) row.active = patch.active;
      if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
      const { error } = await sb
        .from("room_upi_accounts")
        .update(row)
        .eq("id", accountId)
        .eq("room_id", a.roomId as string);
      return error ? fail(error) : { ok: true };
    }

    case "deleteUpiAccount": {
      const rawId = a.accountId as string;
      const accountId = idMap.get(rawId) ?? rawId;
      if (accountId.startsWith("offline-")) {
        return { ok: true };
      }
      const { error } = await sb
        .from("room_upi_accounts")
        .delete()
        .eq("id", accountId)
        .eq("room_id", a.roomId as string);
      return error ? fail(error) : { ok: true };
    }

    case "decideRequest": {
      const { error } = await sb.rpc("decide_request", { p_room: a.roomId, p_user: a.userId, p_approve: a.approve });
      return error ? fail(error) : { ok: true };
    }

    case "setMemberRole": {
      const { error } = await sb.rpc("set_member_role", { p_room: a.roomId, p_user: a.userId, p_role: a.role });
      return error ? fail(error) : { ok: true };
    }

    case "removeMember": {
      const { error } = await sb.rpc("remove_member", { p_room: a.roomId, p_user: a.userId });
      return error ? fail(error) : { ok: true };
    }

    case "setMemberBirthday": {
      const b = a.birthday as { month: number; day: number } | null;
      const { error } = await sb.rpc("set_member_birthday", { p_room: a.roomId, p_user: a.userId, p_month: b?.month ?? null, p_day: b?.day ?? null });
      return error ? fail(error) : { ok: true };
    }

    case "startBirthday": {
      const { error } = await sb.rpc("start_birthday", { p_room: a.roomId, p_user: a.userId });
      return error ? fail(error) : { ok: true };
    }

    case "leaveRoom": {
      const { error } = await sb.from("memberships").delete().eq("room_id", a.roomId as string).eq("user_id", user.id);
      return error ? fail(error) : { ok: true };
    }

    case "setCelebrationDecision": {
      const { error } = await sb.rpc("set_celebration_decision", { p_celebration: a.celebrationId, p_decision: a.decision as CelebrationDecision });
      return error ? fail(error) : { ok: true };
    }

    case "setCelebrationDetails": {
      const input = a.input as CelebrationDetailsInput;
      const { error } = await sb.rpc("set_celebration_details", {
        p_celebration: a.celebrationId,
        p_purpose: input.purpose ?? "",
        p_total: input.totalExpense,
        p_plan: input.plan ?? "",
      });
      return error ? fail(error) : { ok: true };
    }

    case "recordCelebrationPayment": {
      const { error } = await sb.rpc("record_celebration_payment", {
        p_celebration: a.celebrationId,
        p_user: a.userId,
        p_paid: a.paid,
        p_amount: a.amount ?? null,
      });
      return error ? fail(error) : { ok: true };
    }

    case "markPaid": {
      const { error } = await sb.rpc("mark_paid", { p_celebration: a.celebrationId, p_paid: a.paid, p_amount: a.amount ?? null });
      return error ? fail(error) : { ok: true };
    }

    case "createPoll": {
      const opts = a.options as PollOptionInput[];
      const { error } = await sb.rpc("create_poll", {
        p_celebration: a.celebrationId,
        p_question: a.question,
        p_options: opts.map((o) => ({ label: o.label, price: o.price ?? "" })),
      });
      return error ? fail(error) : { ok: true };
    }

    case "votePoll": {
      const { error } = await sb.rpc("vote_poll", { p_poll: a.pollId, p_option: a.optionId });
      return error ? fail(error) : { ok: true };
    }

    case "closePoll": {
      const { error } = await sb.rpc("close_poll", { p_poll: a.pollId });
      return error ? fail(error) : { ok: true };
    }

    case "deletePoll": {
      const { error } = await sb.rpc("delete_poll", { p_poll: a.pollId });
      return error ? fail(error) : { ok: true };
    }

    case "requestExpense": {
      const input = a.input as ExpenseInput;
      const rawUpi = input.upiAccountId;
      const resolvedUpi = rawUpi && rawUpi.startsWith("offline-") ? (idMap.get(rawUpi) ?? null) : rawUpi;
      const { error } = await sb.rpc("request_expense", {
        p_room: a.roomId,
        p_title: input.title,
        p_purpose: input.purpose ?? "",
        p_total: input.totalAmount,
        p_upi: resolvedUpi,
        p_due: input.dueDate,
      });
      return error ? fail(error) : { ok: true };
    }

    case "decideExpense": {
      const { error } = await sb.rpc("decide_expense", { p_expense: a.expenseId, p_approve: a.approve });
      return error ? fail(error) : { ok: true };
    }

    case "markExpensePaid": {
      const { error } = await sb.rpc("mark_expense_paid", { p_expense: a.expenseId, p_paid: a.paid, p_amount: a.amount ?? null });
      return error ? fail(error) : { ok: true };
    }

    case "recordExpensePayment": {
      const { error } = await sb.rpc("record_expense_payment", {
        p_expense: a.expenseId,
        p_user: a.userId,
        p_paid: a.paid,
        p_amount: a.amount ?? null,
      });
      return error ? fail(error) : { ok: true };
    }

    case "closeExpense": {
      const { error } = await sb.rpc("close_expense", { p_expense: a.expenseId });
      return error ? fail(error) : { ok: true };
    }

    case "deleteExpense": {
      const { error } = await sb.rpc("delete_expense", { p_expense: a.expenseId });
      return error ? fail(error) : { ok: true };
    }

    case "addWish": {
      const input = a.input as WishInput;
      if (input.imageUrl && !isAllowedMediaUrl(input.imageUrl, "wish-media")) {
        return { ok: false, permanent: true, error: "Invalid image URL." };
      }
      const { error } = await sb.rpc("add_wish", {
        p_celebration: a.celebrationId,
        p_message: input.message,
        p_private: input.isPrivate,
        p_color: input.color,
        p_image_url: input.imageUrl ?? null,
      });
      return error ? fail(error) : { ok: true };
    }

    case "moveWish": {
      const { error } = await sb.rpc("move_wish", { p_wish: a.wishId, p_x: a.x, p_y: a.y });
      return error ? fail(error) : { ok: true };
    }

    case "deleteWish": {
      const wishId = String(a.wishId ?? "");
      const admin = getAdminSupabase();
      const { data: wish } = await admin.from("wishes").select("id, author_id, image_url, celebration_id").eq("id", wishId).maybeSingle();
      if (!wish) return { ok: true };
      if (wish.author_id !== user.id) {
        const { data: cel } = await admin.from("celebrations").select("room_id, birthday_user_id").eq("id", wish.celebration_id).maybeSingle();
        if (!cel) return { ok: false, permanent: true, error: "not_allowed" };
        const { data: member } = await admin.from("memberships").select("role, status").eq("room_id", cel.room_id).eq("user_id", user.id).maybeSingle();
        const allowed = canDeleteWish({
          viewerId: user.id,
          authorId: wish.author_id,
          birthdayUserId: cel.birthday_user_id,
          role: (member?.role as Role | undefined) ?? null,
          status: (member?.status as MemberStatus | undefined) ?? null,
        });
        if (!allowed) return { ok: false, permanent: true, error: "not_allowed" };
      }
      const path = wish.image_url ? wishMediaPath(wish.image_url) : null;
      if (path) {
        const { error: storageError } = await admin.storage.from(WISH_MEDIA_BUCKET).remove([path]);
        if (storageError) return { ok: false, permanent: false, error: storageError.message };
      }
      const { error } = await admin.from("wishes").delete().eq("id", wishId);
      return error ? fail(error) : { ok: true };
    }

    case "markNotificationsRead": {
      const ids = a.ids as string[] | undefined;
      let q = sb.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
      if (ids) q = q.in("id", ids);
      const { error } = await q;
      return error ? fail(error) : { ok: true };
    }

    default:
      return { ok: false, permanent: true, error: "unknown_op" };
  }
}

export async function POST(request: NextRequest) {
  if (!hasSupabase) return NextResponse.json({ error: "Not configured" }, { status: 500 });
  if (!isSameSiteOrigin(request)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });

  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { items?: SyncItem[] } | null;
  const items = Array.isArray(body?.items) ? body.items.slice(0, 50) : [];
  const idMap = new Map<string, string>();
  const results: { id: string; ok: boolean; permanent?: boolean; error?: string }[] = [];

  for (const item of items) {
    if (!item || typeof item.id !== "string" || typeof item.op !== "string") continue;
    try {
      const res = await runOp(supabase, data.user, item.op, item.args ?? {}, idMap, item.optimisticId);
      results.push({ id: item.id, ...res });
    } catch (err) {
      console.error("offline-sync op failed", item.op, err instanceof Error ? err.message : err);
      results.push({ id: item.id, ok: false, error: "Couldn't sync change. Please try again." });
    }
  }

  return NextResponse.json({ results });
}
