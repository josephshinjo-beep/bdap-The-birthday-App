-- bdap: undoing a confirmed payment tells the payer, and payment notices can repeat.
--
-- Two things were wrong around "Received" being un-ticked:
--
-- 1. The "one reminder per person, celebration and kind" index was written before
--    payment notices existed, so it also covered 'Payment confirmed', 'Payment not
--    received' and a member's "says they paid". Confirming a birthday payment,
--    undoing it and confirming again made the second insert fail on the unique
--    index; the whole function rolled back, so the payment stayed unconfirmed no
--    matter how many times the moderator pressed it. Payment kinds are now exempt.
--
-- 2. Unchecking only notified the payer when they had merely claimed (and never
--    been confirmed). Now it also notifies after a confirmation is taken back, so
--    the payer always learns the money isn't marked as received any more.
--
-- Safe to run more than once. Run after 20261208000100_remind_expense_unpaid.sql.

drop index if exists public.notifications_reminder_once;
create unique index notifications_reminder_once
  on public.notifications (user_id, celebration_id, kind)
  where celebration_id is not null
    and kind not in ('payment_claimed', 'payment_verified', 'payment_rejected', 'payment_help');

-- A moderator confirms (true) or says it didn't arrive (false) for a birthday.
create or replace function public.record_celebration_payment(p_celebration uuid, p_user uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_split integer; v_was timestamptz; v_claim timestamptz; v_amount integer;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or v_cel.birthday_user_id = p_user
     or not public.is_room_rep(v_cel.room_id) or v_cel.decision <> 'celebrate' then
    raise exception 'not_allowed';
  end if;
  if not exists (select 1 from memberships where room_id = v_cel.room_id and user_id = p_user and status = 'approved') then
    raise exception 'not_found';
  end if;
  select marked_paid_at, claimed_at, amount into v_was, v_claim, v_amount
    from contributions where celebration_id = p_celebration and user_id = p_user;

  if not p_paid then
    update contributions
       set marked_paid_at = null, claimed_at = null, recorded_by = auth.uid(),
           rejected_at = case when v_claim is not null or v_was is not null then now() else rejected_at end
     where celebration_id = p_celebration and user_id = p_user;
    if v_claim is not null or v_was is not null then
      insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
      select p_user, v_cel.room_id, p_celebration, 'payment_rejected', 'Payment not received',
             'A moderator didn''t get your ' || coalesce('₹' || v_amount || ' ', '') || 'payment for '
               || split_part(bp.full_name, ' ', 1) || '''s birthday. Pay again or contact them.',
             '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration, true
      from profiles bp where bp.id = v_cel.birthday_user_id
      on conflict do nothing;
    end if;
    return;
  end if;

  v_split := public.celebration_split(p_celebration);
  p_amount := coalesce(p_amount, v_amount, v_split, (select amount from rooms where id = v_cel.room_id));
  if v_split is not null and p_amount < v_split then raise exception 'invalid_input: at least %', v_split; end if;
  insert into contributions (celebration_id, user_id, amount, claimed_at, marked_paid_at, recorded_by)
  values (p_celebration, p_user, p_amount, now(), now(), auth.uid())
  on conflict on constraint contributions_pkey do update
    set marked_paid_at = coalesce(contributions.marked_paid_at, now()),
        claimed_at = coalesce(contributions.claimed_at, now()),
        rejected_at = null,
        amount = coalesce(excluded.amount, contributions.amount),
        recorded_by = auth.uid();

  if v_was is null then
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url)
    select p_user, v_cel.room_id, p_celebration, 'payment_verified', 'Payment confirmed',
           'Your share for ' || split_part(bp.full_name, ' ', 1) || '''s birthday is confirmed. Thank you!',
           '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration
    from profiles bp where bp.id = v_cel.birthday_user_id
    on conflict do nothing;
  end if;
end;
$$;

-- A moderator confirms (true) or says it didn't arrive (false) for a class split.
create or replace function public.record_expense_payment(p_expense uuid, p_user uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_exp expenses%rowtype; v_was timestamptz; v_claim timestamptz; v_amount integer;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or v_exp.status <> 'approved' or not public.is_room_rep(v_exp.room_id) then raise exception 'not_allowed'; end if;
  if not exists (select 1 from memberships where room_id = v_exp.room_id and user_id = p_user and status = 'approved') then
    raise exception 'not_found';
  end if;
  select paid_at, claimed_at, amount into v_was, v_claim, v_amount from expense_payments where expense_id = p_expense and user_id = p_user;

  if not p_paid then
    update expense_payments
       set paid_at = null, claimed_at = null, recorded_by = auth.uid(),
           rejected_at = case when v_claim is not null or v_was is not null then now() else rejected_at end
     where expense_id = p_expense and user_id = p_user;
    if v_claim is not null or v_was is not null then
      insert into notifications (user_id, room_id, kind, title, body, url, priority)
      values (p_user, v_exp.room_id, 'payment_rejected', 'Payment not received',
              'A moderator didn''t get your ' || coalesce('₹' || v_amount || ' ', '') || 'payment for ' || v_exp.title || '. Pay again or contact them.',
              '/rooms/' || v_exp.room_id, true);
    end if;
    return;
  end if;

  p_amount := coalesce(p_amount, v_amount, v_exp.split_amount);
  if p_amount < v_exp.split_amount then raise exception 'invalid_input: at least %', v_exp.split_amount; end if;
  insert into expense_payments (expense_id, user_id, amount, claimed_at, paid_at, recorded_by)
  values (p_expense, p_user, p_amount, now(), now(), auth.uid())
  on conflict (expense_id, user_id) do update
    set paid_at = coalesce(expense_payments.paid_at, now()), claimed_at = coalesce(expense_payments.claimed_at, now()),
        rejected_at = null, amount = excluded.amount, recorded_by = auth.uid();

  if v_was is null then
    insert into notifications (user_id, room_id, kind, title, body, url)
    values (p_user, v_exp.room_id, 'payment_verified', 'Payment confirmed',
            'Your share for ' || v_exp.title || ' is confirmed. Thank you!', '/rooms/' || v_exp.room_id);
  end if;
end;
$$;

revoke execute on function public.record_celebration_payment(uuid, uuid, boolean, integer) from public, anon;
revoke execute on function public.record_expense_payment(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.record_celebration_payment(uuid, uuid, boolean, integer) to authenticated;
grant execute on function public.record_expense_payment(uuid, uuid, boolean, integer) to authenticated;
