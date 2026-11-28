-- bdap: payment confirmation, poll notifications, birthday start notifications,
-- and the plan kept from the birthday person.
--
-- Run after 20261202000000_payment_notification_kinds.sql. Safe to run more than once.
--
-- 1. Notifications were unique per (person, celebration, kind), which is right for
--    reminders but silently dropped a later poll's notification (a poll deleted and
--    made again, or a second vote). Only the reminder kinds are unique now.
-- 2. "I've paid" is a claim: it notifies the room's admins at once, and only an admin
--    confirming it ("Received") counts it as paid. The payer hears when it's confirmed.
--    Same for birthday chip-ins and class splits.
-- 3. The birthday person never receives the celebration plan, on the day either.
-- 4. Starting a birthday by hand notifies everyone straight away instead of waiting
--    for the reminder job.

-- ---------------------------------------------------------------------------
-- 1. Uniqueness only for reminders
-- ---------------------------------------------------------------------------
drop index if exists public.notifications_reminder_once;
create unique index notifications_reminder_once
  on public.notifications (user_id, celebration_id, kind)
  where celebration_id is not null
    and kind in ('week_before', 'day_before', 'on_day', 'decision_needed', 'wish_reminder', 'birthday_wish', 'upi_full');

-- ---------------------------------------------------------------------------
-- 2. Payment claims
-- ---------------------------------------------------------------------------
alter table public.contributions add column if not exists claimed_at timestamptz;
alter table public.expense_payments add column if not exists claimed_at timestamptz;

-- A member says they paid a birthday chip-in (or takes it back before it's confirmed).
create or replace function public.mark_paid(p_celebration uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_mode amount_mode; v_split integer; v_row contributions%rowtype; v_name text;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_member(v_cel.room_id)
     or v_cel.decision <> 'celebrate' then
    raise exception 'not_found';
  end if;
  select * into v_row from contributions where celebration_id = p_celebration and user_id = auth.uid();
  if found and v_row.marked_paid_at is not null then raise exception 'already_confirmed'; end if;

  if not p_paid then
    update contributions set claimed_at = null where celebration_id = p_celebration and user_id = auth.uid();
    return;
  end if;

  select amount_mode into v_mode from rooms where id = v_cel.room_id;
  v_split := public.celebration_split(p_celebration);
  if v_split is not null then
    p_amount := coalesce(p_amount, v_split);
    if p_amount < v_split then raise exception 'invalid_input: your share is at least %', v_split; end if;
  elsif v_mode = 'fixed' then
    p_amount := null;
  end if;
  if p_amount is not null and (p_amount < 1 or p_amount > 100000) then raise exception 'invalid_input'; end if;

  insert into contributions (celebration_id, user_id, amount, claimed_at)
  values (p_celebration, auth.uid(), p_amount, now())
  on conflict on constraint contributions_pkey do update
    set claimed_at = coalesce(contributions.claimed_at, now()),
        amount = coalesce(excluded.amount, contributions.amount);

  select full_name into v_name from profiles where id = auth.uid();
  insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
  select m.user_id, v_cel.room_id, p_celebration, 'payment_claimed',
         split_part(v_name, ' ', 1) || ' says they paid',
         coalesce('₹' || coalesce(p_amount, v_split, (select amount from rooms where id = v_cel.room_id)) || ' for ', 'Their share for ')
           || split_part(bp.full_name, ' ', 1) || '''s birthday. Check and confirm it.',
         '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration, true
  from memberships m join profiles bp on bp.id = v_cel.birthday_user_id
  where m.room_id = v_cel.room_id and m.status = 'approved' and m.role in ('moderator', 'co_moderator')
    and m.user_id <> v_cel.birthday_user_id and m.user_id <> auth.uid();
end;
$$;

-- An admin confirms a payment arrived (or undoes it / says it didn't).
create or replace function public.record_celebration_payment(p_celebration uuid, p_user uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_split integer; v_was timestamptz;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or v_cel.birthday_user_id = p_user
     or not public.is_room_rep(v_cel.room_id) or v_cel.decision <> 'celebrate' then
    raise exception 'not_allowed';
  end if;
  if not exists (select 1 from memberships where room_id = v_cel.room_id and user_id = p_user and status = 'approved') then
    raise exception 'not_found';
  end if;
  select marked_paid_at into v_was from contributions where celebration_id = p_celebration and user_id = p_user;

  if not p_paid then
    update contributions set marked_paid_at = null, claimed_at = null, recorded_by = auth.uid()
     where celebration_id = p_celebration and user_id = p_user;
    return;
  end if;

  v_split := public.celebration_split(p_celebration);
  p_amount := coalesce(p_amount, (select amount from contributions where celebration_id = p_celebration and user_id = p_user),
                       v_split, (select amount from rooms where id = v_cel.room_id));
  if v_split is not null and p_amount < v_split then raise exception 'invalid_input: at least %', v_split; end if;
  insert into contributions (celebration_id, user_id, amount, claimed_at, marked_paid_at, recorded_by)
  values (p_celebration, p_user, p_amount, now(), now(), auth.uid())
  on conflict on constraint contributions_pkey do update
    set marked_paid_at = coalesce(contributions.marked_paid_at, now()),
        claimed_at = coalesce(contributions.claimed_at, now()),
        amount = coalesce(excluded.amount, contributions.amount),
        recorded_by = auth.uid();

  if v_was is null then
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url)
    select p_user, v_cel.room_id, p_celebration, 'payment_verified', 'Payment confirmed',
           'Your share for ' || split_part(bp.full_name, ' ', 1) || '''s birthday is confirmed. Thank you!',
           '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration
    from profiles bp where bp.id = v_cel.birthday_user_id;
  end if;
end;
$$;

-- A member says they paid a class split (or takes it back before it's confirmed).
create or replace function public.mark_expense_paid(p_expense uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_exp expenses%rowtype; v_row expense_payments%rowtype; v_name text;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or v_exp.status <> 'approved' or not public.is_room_member(v_exp.room_id) then raise exception 'not_found'; end if;
  select * into v_row from expense_payments where expense_id = p_expense and user_id = auth.uid();
  if found and v_row.paid_at is not null then raise exception 'already_confirmed'; end if;

  if not p_paid then
    update expense_payments set claimed_at = null where expense_id = p_expense and user_id = auth.uid();
    return;
  end if;

  p_amount := coalesce(p_amount, v_exp.split_amount);
  if p_amount < v_exp.split_amount then raise exception 'invalid_input: your share is at least %', v_exp.split_amount; end if;
  insert into expense_payments (expense_id, user_id, amount, claimed_at)
  values (p_expense, auth.uid(), p_amount, now())
  on conflict (expense_id, user_id) do update
    set claimed_at = coalesce(expense_payments.claimed_at, now()), amount = excluded.amount;

  select full_name into v_name from profiles where id = auth.uid();
  insert into notifications (user_id, room_id, kind, title, body, url, priority)
  select m.user_id, v_exp.room_id, 'payment_claimed',
         split_part(v_name, ' ', 1) || ' says they paid',
         coalesce('₹' || p_amount || ' for ', 'Their share for ') || v_exp.title || '. Check and confirm it.',
         '/rooms/' || v_exp.room_id || '/manage?tab=expenses', true
  from memberships m
  where m.room_id = v_exp.room_id and m.status = 'approved' and m.role in ('moderator', 'co_moderator')
    and m.user_id <> auth.uid();
end;
$$;

-- An admin confirms a class-split payment arrived (or undoes it).
create or replace function public.record_expense_payment(p_expense uuid, p_user uuid, p_paid boolean, p_amount integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_exp expenses%rowtype; v_was timestamptz;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or v_exp.status <> 'approved' or not public.is_room_rep(v_exp.room_id) then raise exception 'not_allowed'; end if;
  if not exists (select 1 from memberships where room_id = v_exp.room_id and user_id = p_user and status = 'approved') then
    raise exception 'not_found';
  end if;
  select paid_at into v_was from expense_payments where expense_id = p_expense and user_id = p_user;

  if not p_paid then
    update expense_payments set paid_at = null, claimed_at = null, recorded_by = auth.uid()
     where expense_id = p_expense and user_id = p_user;
    return;
  end if;

  p_amount := coalesce(p_amount, (select amount from expense_payments where expense_id = p_expense and user_id = p_user), v_exp.split_amount);
  if p_amount < v_exp.split_amount then raise exception 'invalid_input: at least %', v_exp.split_amount; end if;
  insert into expense_payments (expense_id, user_id, amount, claimed_at, paid_at, recorded_by)
  values (p_expense, p_user, p_amount, now(), now(), auth.uid())
  on conflict (expense_id, user_id) do update
    set paid_at = coalesce(expense_payments.paid_at, now()), claimed_at = coalesce(expense_payments.claimed_at, now()),
        amount = excluded.amount, recorded_by = auth.uid();

  if v_was is null then
    insert into notifications (user_id, room_id, kind, title, body, url)
    values (p_user, v_exp.room_id, 'payment_verified', 'Payment confirmed',
            'Your share for ' || v_exp.title || ' is confirmed. Thank you!', '/rooms/' || v_exp.room_id);
  end if;
end;
$$;

-- Who paid, with claims waiting for confirmation listed first.
drop function if exists public.celebration_payers(uuid);
create function public.celebration_payers(p_celebration uuid)
returns table (user_id uuid, full_name text, username text, upi_id text, amount integer, marked_paid_at timestamptz, recorded_by uuid, claimed_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_cel celebrations%rowtype;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_rep(v_cel.room_id) then
    raise exception 'not_found';
  end if;
  return query
  select p.id, p.full_name, p.username, a.upi_id, c.amount, c.marked_paid_at, c.recorded_by, c.claimed_at
  from memberships m
  join profiles p on p.id = m.user_id
  left join contributions c on c.celebration_id = p_celebration and c.user_id = m.user_id
  left join room_upi_accounts a on a.id = c.upi_account_id
  where m.room_id = v_cel.room_id and m.status = 'approved' and m.user_id <> v_cel.birthday_user_id
  order by (c.claimed_at is not null and c.marked_paid_at is null) desc, c.marked_paid_at nulls last, p.full_name;
end;
$$;

drop function if exists public.expense_payers(uuid);
create function public.expense_payers(p_expense uuid)
returns table (user_id uuid, full_name text, username text, amount integer, paid_at timestamptz, recorded_by uuid, claimed_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_exp expenses%rowtype;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or not public.is_room_rep(v_exp.room_id) then raise exception 'not_allowed'; end if;
  return query
  select p.id, p.full_name, p.username, x.amount, x.paid_at, x.recorded_by, x.claimed_at
  from memberships m
  join profiles p on p.id = m.user_id
  left join expense_payments x on x.expense_id = p_expense and x.user_id = m.user_id
  where m.room_id = v_exp.room_id and m.status = 'approved'
  order by (x.claimed_at is not null and x.paid_at is null) desc, x.paid_at nulls last, p.full_name;
end;
$$;

-- The caller's own claim, next to their confirmed payment.
drop function if exists public.open_surprise(uuid);
create function public.open_surprise(p_celebration uuid)
returns table (
  celebration_id uuid, room_id uuid, birthday_name text, celebration_date date,
  upi_account_id uuid, upi_id text, payee_name text, qr_image_url text,
  amount_mode public.amount_mode, amount integer, all_upi_full boolean,
  my_paid_at timestamptz, my_amount integer, my_claimed_at timestamptz,
  purpose text, plan text, total_expense integer, split_amount integer
)
language plpgsql security definer set search_path = public as $$
declare
  v_cel celebrations%rowtype;
  v_room rooms%rowtype;
  v_contrib contributions%rowtype;
  v_acc_id uuid;
  v_full boolean := false;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_member(v_cel.room_id)
     or v_cel.decision <> 'celebrate' then
    raise exception 'not_found';
  end if;
  select * into v_room from rooms where id = v_cel.room_id;

  select * into v_contrib from contributions c where c.celebration_id = p_celebration and c.user_id = auth.uid();
  if found and v_contrib.upi_account_id is not null
     and exists (select 1 from room_upi_accounts a where a.id = v_contrib.upi_account_id and a.active) then
    v_acc_id := v_contrib.upi_account_id;
  else
    perform pg_advisory_xact_lock(hashtext(p_celebration::text));
    select a.id, (coalesce(cnt.n, 0) >= v_room.payers_per_upi)
      into v_acc_id, v_full
    from room_upi_accounts a
    left join lateral (
      select count(*) as n from contributions c
      where c.celebration_id = p_celebration and c.upi_account_id = a.id
    ) cnt on true
    where a.room_id = v_cel.room_id and a.active
      and a.owner_user_id is distinct from v_cel.birthday_user_id
    order by (coalesce(cnt.n, 0) >= v_room.payers_per_upi),
             case when coalesce(cnt.n, 0) >= v_room.payers_per_upi then cnt.n else 0 end,
             a.sort_order, a.created_at
    limit 1;

    insert into contributions (celebration_id, user_id, upi_account_id)
    values (p_celebration, auth.uid(), v_acc_id)
    on conflict on constraint contributions_pkey do update set upi_account_id = excluded.upi_account_id
    returning * into v_contrib;

    if v_full then
      insert into notifications (user_id, room_id, celebration_id, kind, title, body, url)
      select m.user_id, v_room.id, p_celebration, 'upi_full', 'All UPI IDs are full',
             'Every UPI ID in ' || v_room.name || ' has reached ' || v_room.payers_per_upi || ' payers. Add another one.',
             '/rooms/' || v_room.id || '/manage/edit'
      from memberships m
      where m.room_id = v_room.id and m.status = 'approved' and m.role in ('moderator', 'co_moderator')
        and m.user_id <> v_cel.birthday_user_id
      on conflict do nothing;
    end if;
  end if;

  return query
  select v_cel.id, v_cel.room_id, p.full_name, v_cel.celebration_date,
         a.id, a.upi_id, a.payee_name, a.qr_image_url,
         v_room.amount_mode, v_room.amount, v_full,
         v_contrib.marked_paid_at, v_contrib.amount, v_contrib.claimed_at,
         v_cel.purpose, v_cel.plan, v_cel.total_expense, public.celebration_split(v_cel.id)
  from profiles p
  left join room_upi_accounts a on a.id = v_acc_id
  where p.id = v_cel.birthday_user_id;
end;
$$;

drop function if exists public.room_expenses(uuid);
create function public.room_expenses(p_room uuid)
returns table (
  id uuid, title text, purpose text, total_amount integer, split_amount integer,
  upi_account_id uuid, upi_id text, payee_name text, qr_image_url text,
  due_date date, status text, created_by uuid, created_by_name text,
  paid_count integer, eligible_count integer, collected integer,
  my_paid_at timestamptz, my_amount integer, my_claimed_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare v_rep boolean := public.is_room_rep(p_room);
begin
  if not public.is_room_member(p_room) then raise exception 'not_allowed'; end if;
  return query
  select e.id, e.title, e.purpose, e.total_amount, e.split_amount,
         a.id, a.upi_id, a.payee_name, a.qr_image_url,
         e.due_date, e.status, e.created_by, cp.full_name,
         (select count(*)::int from expense_payments x where x.expense_id = e.id and x.paid_at is not null),
         public.room_member_count(p_room),
         (select coalesce(sum(coalesce(x.amount, e.split_amount, 0)), 0)::int from expense_payments x where x.expense_id = e.id and x.paid_at is not null),
         mine.paid_at, mine.amount, mine.claimed_at
  from expenses e
  left join room_upi_accounts a on a.id = e.upi_account_id
  left join profiles cp on cp.id = e.created_by
  left join expense_payments mine on mine.expense_id = e.id and mine.user_id = auth.uid()
  where e.room_id = p_room
    and (e.status in ('approved', 'closed') or v_rep)
  order by (e.status = 'requested') desc, e.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The birthday person never gets the plan
-- ---------------------------------------------------------------------------
create or replace function public.wall_info(p_celebration uuid)
returns table (celebration_id uuid, room_id uuid, room_name text, birthday_name text, celebration_date date,
               revealed boolean, is_birthday_person boolean, plan text, wish_count integer)
language plpgsql stable security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_me boolean;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or not public.is_room_member(v_cel.room_id) then raise exception 'not_found'; end if;
  v_me := v_cel.birthday_user_id = auth.uid();
  if v_me and public.today_ist() < v_cel.celebration_date then raise exception 'not_found'; end if;
  return query
  select v_cel.id, v_cel.room_id, r.name, p.full_name, v_cel.celebration_date,
         public.today_ist() >= v_cel.celebration_date, v_me,
         case when not v_me and (v_cel.decision = 'celebrate' or public.is_room_admin(v_cel.room_id)) then v_cel.plan end,
         (select count(*)::int from wishes w where w.celebration_id = v_cel.id)
  from rooms r, profiles p
  where r.id = v_cel.room_id and p.id = v_cel.birthday_user_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Starting a birthday notifies everyone now
-- ---------------------------------------------------------------------------
create or replace function public.start_birthday(p_room uuid, p_user uuid, p_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_date  date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
  v_id    uuid;
  v_room  rooms%rowtype;
  v_first text;
begin
  if not public.is_room_admin(p_room) or p_user = auth.uid() then raise exception 'not_allowed'; end if;
  if not exists (select 1 from memberships where room_id = p_room and user_id = p_user and status = 'approved') then
    raise exception 'not_found';
  end if;
  if v_date < v_today or v_date > v_today + 365 then raise exception 'invalid_input'; end if;

  insert into celebrations (room_id, birthday_user_id, celebration_date, status, decision, decided_by, decided_at)
  values (p_room, p_user, v_date,
          case when v_date = v_today then 'live'::celebration_status else 'upcoming' end,
          'celebrate', auth.uid(), now())
  on conflict (room_id, birthday_user_id, celebration_date) do update
     set decision = 'celebrate', decided_by = excluded.decided_by, decided_at = excluded.decided_at,
         status = case when celebrations.status = 'done' then celebrations.status else excluded.status end
  returning id into v_id;

  if v_date = v_today then
    select * into v_room from rooms where id = p_room;
    select split_part(full_name, ' ', 1) into v_first from profiles where id = p_user;
    -- The same on-day reminder the reminder job sends, so it is never sent twice.
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
    select m.user_id, p_room, v_id, 'on_day', 'Today is ' || v_first || '''s birthday!',
           'Chip in and wish ' || v_first || ' before class.', '/rooms/' || p_room || '/surprise/' || v_id, true
    from memberships m
    where m.room_id = p_room and m.status = 'approved' and m.user_id <> p_user
    on conflict do nothing;
    if v_room.send_birthday_wish then
      insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
      values (p_user, p_room, v_id, 'birthday_wish', 'Happy birthday, ' || v_first || '! 🎉',
              'Everyone in ' || v_room.name || ' is wishing you a wonderful day.', '/rooms/' || p_room || '/wall/' || v_id, true)
      on conflict do nothing;
    end if;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissions for everything recreated here
-- ---------------------------------------------------------------------------
revoke execute on function public.open_surprise(uuid), public.room_expenses(uuid),
  public.celebration_payers(uuid), public.expense_payers(uuid) from public, anon;
grant execute on function
  public.mark_paid(uuid, boolean, integer), public.record_celebration_payment(uuid, uuid, boolean, integer),
  public.mark_expense_paid(uuid, boolean, integer), public.record_expense_payment(uuid, uuid, boolean, integer),
  public.celebration_payers(uuid), public.expense_payers(uuid), public.open_surprise(uuid), public.room_expenses(uuid),
  public.wall_info(uuid), public.start_birthday(uuid, uuid, date)
to authenticated;
