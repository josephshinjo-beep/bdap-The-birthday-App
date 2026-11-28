-- bdap: a moderator can say a payment didn't arrive, and the payer sees it.
--
-- Run after 20261203000000_payment_rejected_kind.sql. Safe to run more than once.
-- Before this, "not received" cleared the claim, which looked the same as never
-- claiming. Now it's recorded (rejected_at), the payer is notified, and their screen
-- says so until they pay and claim again.

alter table public.contributions add column if not exists rejected_at timestamptz;
alter table public.expense_payments add column if not exists rejected_at timestamptz;

-- Claiming again clears an earlier rejection.
create or replace function public.clear_rejection_on_claim()
returns trigger language plpgsql as $$
begin
  if new.claimed_at is not null and (old.claimed_at is null or old.claimed_at is distinct from new.claimed_at) then
    new.rejected_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists contributions_clear_rejection on public.contributions;
create trigger contributions_clear_rejection before update on public.contributions
  for each row execute function public.clear_rejection_on_claim();
drop trigger if exists expense_payments_clear_rejection on public.expense_payments;
create trigger expense_payments_clear_rejection before update on public.expense_payments
  for each row execute function public.clear_rejection_on_claim();

-- An admin confirms (true) or says it didn't arrive (false).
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
           rejected_at = case when v_claim is not null and v_was is null then now() else rejected_at end
     where celebration_id = p_celebration and user_id = p_user;
    if v_claim is not null and v_was is null then
      insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
      select p_user, v_cel.room_id, p_celebration, 'payment_rejected', 'Payment not received',
             'A moderator didn''t get your ' || coalesce('₹' || v_amount || ' ', '') || 'payment for '
               || split_part(bp.full_name, ' ', 1) || '''s birthday. Pay again or contact them.',
             '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration, true
      from profiles bp where bp.id = v_cel.birthday_user_id;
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
    from profiles bp where bp.id = v_cel.birthday_user_id;
  end if;
end;
$$;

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
           rejected_at = case when v_claim is not null and v_was is null then now() else rejected_at end
     where expense_id = p_expense and user_id = p_user;
    if v_claim is not null and v_was is null then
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

-- The caller's own rejection, beside their claim and confirmation.
drop function if exists public.open_surprise(uuid);
create function public.open_surprise(p_celebration uuid)
returns table (
  celebration_id uuid, room_id uuid, birthday_name text, celebration_date date,
  upi_account_id uuid, upi_id text, payee_name text, qr_image_url text,
  amount_mode public.amount_mode, amount integer, all_upi_full boolean,
  my_paid_at timestamptz, my_amount integer, my_claimed_at timestamptz, my_rejected_at timestamptz,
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
         v_contrib.marked_paid_at, v_contrib.amount, v_contrib.claimed_at, v_contrib.rejected_at,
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
  my_paid_at timestamptz, my_amount integer, my_claimed_at timestamptz, my_rejected_at timestamptz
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
         mine.paid_at, mine.amount, mine.claimed_at, mine.rejected_at
  from expenses e
  left join room_upi_accounts a on a.id = e.upi_account_id
  left join profiles cp on cp.id = e.created_by
  left join expense_payments mine on mine.expense_id = e.id and mine.user_id = auth.uid()
  where e.room_id = p_room
    and (e.status in ('approved', 'closed') or v_rep)
  order by (e.status = 'requested') desc, e.created_at desc;
end;
$$;

revoke execute on function public.open_surprise(uuid), public.room_expenses(uuid) from public, anon;
grant execute on function
  public.record_celebration_payment(uuid, uuid, boolean, integer), public.record_expense_payment(uuid, uuid, boolean, integer),
  public.open_surprise(uuid), public.room_expenses(uuid)
to authenticated;
