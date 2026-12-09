-- bdap: divide payers automatically across active eligible UPI IDs.
-- Instead of a manual payers_per_upi setting on the room, each celebration
-- divides approved payers (everyone except the birthday person) evenly across
-- the active UPI IDs that do not belong to the birthday person.
-- Safe to run more than once.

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
  v_eligible_payers integer;
  v_eligible_upis integer;
  v_per_upi integer;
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

    select count(*)::int into v_eligible_payers
    from memberships m
    where m.room_id = v_cel.room_id
      and m.status = 'approved'
      and m.user_id <> v_cel.birthday_user_id;

    select count(*)::int into v_eligible_upis
    from room_upi_accounts a
    where a.room_id = v_cel.room_id
      and a.active
      and a.owner_user_id is distinct from v_cel.birthday_user_id;

    v_per_upi := greatest(1, ceil(greatest(1, v_eligible_payers)::numeric / greatest(1, v_eligible_upis))::int);

    select a.id, (coalesce(cnt.n, 0) >= v_per_upi)
      into v_acc_id, v_full
    from room_upi_accounts a
    left join lateral (
      select count(*) as n from contributions c
      where c.celebration_id = p_celebration and c.upi_account_id = a.id
    ) cnt on true
    where a.room_id = v_cel.room_id and a.active
      and a.owner_user_id is distinct from v_cel.birthday_user_id
    order by (coalesce(cnt.n, 0) >= v_per_upi),
             case when coalesce(cnt.n, 0) >= v_per_upi then cnt.n else 0 end,
             a.sort_order, a.created_at
    limit 1;

    insert into contributions (celebration_id, user_id, upi_account_id)
    values (p_celebration, auth.uid(), v_acc_id)
    on conflict on constraint contributions_pkey do update set upi_account_id = excluded.upi_account_id
    returning * into v_contrib;

    if v_full then
      insert into notifications (user_id, room_id, celebration_id, kind, title, body, url)
      select m.user_id, v_room.id, p_celebration, 'upi_full', 'All UPI IDs are full',
             'Every UPI ID in ' || v_room.name || ' has reached ' || v_per_upi || ' payers. Add another one.',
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

revoke execute on function public.open_surprise(uuid) from public, anon;
grant execute on function public.open_surprise(uuid) to authenticated;
