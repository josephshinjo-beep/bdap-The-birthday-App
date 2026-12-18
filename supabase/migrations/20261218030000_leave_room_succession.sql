-- bdap: everyone can leave a room (moderator succession), and a birthday
-- surprise never shows for someone who left / was removed / deleted their
-- account.
--
-- Root cause fixed here: celebrations rows survived membership deletion
-- (leave/remove only deleted the membership), and the listing RLS policy,
-- open_surprise, wall_info and can_view_celebration never checked that the
-- birthday person is still an approved member — so the surprise box kept
-- showing for people no longer in the room.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Is the birthday person still a current approved member (not deleted)?
-- ---------------------------------------------------------------------------
create or replace function public.celebration_birthday_is_current_member(p_room uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from memberships m
    join profiles p on p.id = m.user_id
    where m.room_id = p_room and m.user_id = p_user
      and m.status = 'approved' and p.deleted_at is null
  );
$$;
revoke execute on function public.celebration_birthday_is_current_member(uuid, uuid) from public, anon;
grant execute on function public.celebration_birthday_is_current_member(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Cleanup: when a membership goes away (leave, remove, account deletion,
--    or any direct delete), drop that person's not-yet-happened celebrations
--    in the room. A celebration with a confirmed payment is KEPT so payment
--    history survives; the guards in section 4 keep it hidden from everyone.
--    Polls/wishes/notifications/contributions cascade with the celebration.
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_celebrations_on_membership_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from celebrations c
   where c.room_id = old.room_id
     and c.birthday_user_id = old.user_id
     and c.celebration_date >= public.today_ist()
     and c.status <> 'done'
     and not exists (
       select 1 from contributions x
        where x.celebration_id = c.id and x.marked_paid_at is not null
     );
  return old;
end;
$$;
revoke execute on function public.cleanup_celebrations_on_membership_delete() from public, anon, authenticated;

drop trigger if exists memberships_cleanup_celebrations on public.memberships;
create trigger memberships_cleanup_celebrations
  after delete on public.memberships
  for each row execute function public.cleanup_celebrations_on_membership_delete();

-- One-off sweep for celebrations orphaned before this migration.
delete from celebrations c
 where c.celebration_date >= public.today_ist()
   and c.status <> 'done'
   and not public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
   and not exists (
     select 1 from contributions x
      where x.celebration_id = c.id and x.marked_paid_at is not null
   );

-- ---------------------------------------------------------------------------
-- 3. leave_room: every role may leave. Moderator succession goes to the
--    longest-serving approved co-moderator, else the longest-serving
--    approved member, so a room is never orphaned. A sole member leaving
--    deletes the room (same cascade as delete_room). Longest-serving is by
--    decided_at (approval time), falling back to requested_at.
--    Returns one row: room_deleted, new_moderator_id (null if none needed).
-- ---------------------------------------------------------------------------
create or replace function public.leave_room(p_room uuid)
returns table (room_deleted boolean, new_moderator_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_mine memberships%rowtype;
  v_heir uuid;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  -- Serialize leaves/joins per room so two moderators can't both "leave first".
  perform pg_advisory_xact_lock(hashtext('leave_room:' || p_room::text));

  select * into v_mine from memberships where room_id = p_room and user_id = v_me;
  if not found then raise exception 'not_found'; end if;

  if v_mine.role = 'moderator' and v_mine.status = 'approved' then
    select m.user_id into v_heir
      from memberships m
      join profiles p on p.id = m.user_id
     where m.room_id = p_room and m.user_id <> v_me
       and m.status = 'approved' and p.deleted_at is null
     order by (m.role = 'co_moderator') desc,
              coalesce(m.decided_at, m.requested_at), m.requested_at, m.user_id
     limit 1;

    if v_heir is null then
      -- Nobody approved left: the room goes with its last member.
      delete from rooms where id = p_room;
      return query select true, null::uuid;
      return;
    end if;

    update memberships set role = 'moderator'
     where room_id = p_room and user_id = v_heir;
  end if;

  -- Trigger cleans up my future celebrations in this room.
  delete from memberships where room_id = p_room and user_id = v_me;

  return query select false, v_heir;
end;
$$;
revoke execute on function public.leave_room(uuid) from public, anon;
grant execute on function public.leave_room(uuid) to authenticated;

-- Direct membership deletes are no longer a leave path (they skip
-- succession); leave_room/remove_member/delete_my_account are definer RPCs.
drop policy if exists memberships_leave on public.memberships;

-- remove_member keeps its rules; the trigger now cleans celebrations.
-- (Body unchanged from 20261128000100, restated for clarity/idempotence.)
create or replace function public.remove_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'not_allowed'; end if;
  delete from memberships where room_id = p_room and user_id = p_user and role <> 'moderator'
    and (role in ('member', 'class_rep') or public.is_room_moderator(p_room));
end;
$$;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.remove_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Defense in depth: even a kept (paid) orphan celebration never shows.
-- ---------------------------------------------------------------------------
drop policy if exists celebrations_select on public.celebrations;
create policy celebrations_select on public.celebrations for select using (
  public.is_room_member(room_id)
  and birthday_user_id <> auth.uid()
  and (decision = 'celebrate' or public.is_room_admin(room_id))
  and public.celebration_birthday_is_current_member(room_id, birthday_user_id)
);

create or replace function public.can_view_celebration(p_celebration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from celebrations c
    where c.id = p_celebration and c.birthday_user_id <> auth.uid()
      and public.is_room_member(c.room_id)
      and (c.decision = 'celebrate' or public.is_room_admin(c.room_id))
      and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
  );
$$;
revoke execute on function public.can_view_celebration(uuid) from public, anon;
grant execute on function public.can_view_celebration(uuid) to authenticated;

-- My own wall only while I'm still in that room.
create or replace function public.my_birthday_walls()
returns table (celebration_id uuid, room_id uuid, room_name text, celebration_date date, wish_count integer)
language sql stable security definer set search_path = public as $$
  select c.id, c.room_id, r.name, c.celebration_date,
         (select count(*)::int from wishes w where w.celebration_id = c.id)
  from celebrations c join rooms r on r.id = c.room_id
  where c.birthday_user_id = auth.uid()
    and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
    and c.celebration_date between public.today_ist() - 30 and public.today_ist()
  order by c.celebration_date desc;
$$;
revoke execute on function public.my_birthday_walls() from public, anon;
grant execute on function public.my_birthday_walls() to authenticated;

-- open_surprise / wall_info: latest bodies + current-member guard.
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
     or v_cel.decision <> 'celebrate'
     or not public.celebration_birthday_is_current_member(v_cel.room_id, v_cel.birthday_user_id) then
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

create or replace function public.wall_info(p_celebration uuid)
returns table (celebration_id uuid, room_id uuid, room_name text, birthday_name text, celebration_date date,
               revealed boolean, is_birthday_person boolean, plan text, wish_count integer)
language plpgsql stable security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_me boolean;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or not public.is_room_member(v_cel.room_id)
     or not public.celebration_birthday_is_current_member(v_cel.room_id, v_cel.birthday_user_id)
  then raise exception 'not_found'; end if;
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

revoke execute on function public.open_surprise(uuid) from public, anon;
grant execute on function public.open_surprise(uuid) to authenticated;
revoke execute on function public.wall_info(uuid) from public, anon;
grant execute on function public.wall_info(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Don't create/remind celebrations for deleted profiles; ensure also
--    self-heals orphaned future celebrations for the room being viewed.
--    (Latest bodies + deleted_at filters.)
-- ---------------------------------------------------------------------------
create or replace function public.ensure_room_celebrations(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_room_member(p_room) then raise exception 'not_allowed'; end if;
  insert into celebrations (room_id, birthday_user_id, celebration_date, status, decision)
  select m.room_id, m.user_id, public.next_birthday(coalesce(m.room_dob, p.dob), v_today),
         case when public.next_birthday(coalesce(m.room_dob, p.dob), v_today) = v_today then 'live'::celebration_status else 'upcoming' end,
         case when r.auto_celebrate then 'celebrate'::celebration_decision else 'pending' end
  from memberships m
  join profiles p on p.id = m.user_id
  join rooms r on r.id = m.room_id
  where m.room_id = p_room and m.status = 'approved' and p.deleted_at is null
    and public.next_birthday(coalesce(m.room_dob, p.dob), v_today) <= v_today + 30
  on conflict do nothing;
  delete from celebrations c
   where c.room_id = p_room and c.celebration_date >= v_today and c.status <> 'done'
     and not public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
     and not exists (select 1 from contributions x where x.celebration_id = c.id and x.marked_paid_at is not null);
  update celebrations set status = 'live' where room_id = p_room and celebration_date = v_today and status = 'upcoming';
  update celebrations set status = 'done' where room_id = p_room and celebration_date < v_today and status <> 'done';
end;
$$;

create or replace function public.prepare_due_reminders(p_now timestamptz default now())
returns table (notification_id uuid, user_id uuid, title text, body text, url text, priority boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (p_now at time zone 'Asia/Kolkata')::date;
  v_time  time := (p_now at time zone 'Asia/Kolkata')::time;
begin
  insert into celebrations (room_id, birthday_user_id, celebration_date, status, decision)
  select m.room_id, m.user_id, public.next_birthday(coalesce(m.room_dob, p.dob), v_today),
         case when public.next_birthday(coalesce(m.room_dob, p.dob), v_today) = v_today then 'live'::celebration_status else 'upcoming' end,
         case when r.auto_celebrate then 'celebrate'::celebration_decision else 'pending' end
  from memberships m
  join profiles p on p.id = m.user_id
  join rooms r on r.id = m.room_id
  where m.status = 'approved' and p.deleted_at is null and public.next_birthday(coalesce(m.room_dob, p.dob), v_today) <= v_today + 30
  on conflict do nothing;

  update celebrations set status = 'live' where celebration_date = v_today and status = 'upcoming';
  update celebrations set status = 'done' where celebration_date < v_today and status <> 'done';

  -- Clean up poll history (poll_options + poll_votes cascade automatically) and expired poll notifications.
  delete from public.polls p
  using public.celebrations c
  where p.celebration_id = c.id
    and (c.celebration_date < v_today or c.status = 'done');

  delete from public.notifications n
  using public.celebrations c
  where n.celebration_id = c.id
    and n.kind = 'poll_open'
    and (c.celebration_date < v_today or c.status = 'done');

  delete from public.invite_code_attempts
  where created_at < p_now - interval '1 hour';

  return query
  with c as (
    select cel.id as cel_id, cel.room_id, cel.birthday_user_id as bday_id, cel.decision,
           cel.celebration_date - v_today as days,
           r.name as room_name, r.remind_week_before, r.remind_day_before, r.remind_on_day,
           r.remind_week_before_at, r.remind_day_before_at, r.remind_on_day_at, r.send_birthday_wish,
           split_part(bp.full_name, ' ', 1) as first,
           (select count(*) from wishes w where w.celebration_id = cel.id) as wish_count
    from celebrations cel
    join rooms r on r.id = cel.room_id
    join profiles bp on bp.id = cel.birthday_user_id and bp.deleted_at is null
    join memberships bm on bm.room_id = cel.room_id and bm.user_id = cel.birthday_user_id and bm.status = 'approved'
    where cel.celebration_date between v_today and v_today + 30
  ),
  member_kinds as (
    select c.*, k.kind
    from c
    cross join lateral (values
      (case when c.decision = 'celebrate' and c.days = 7 and c.remind_week_before and v_time >= c.remind_week_before_at then 'week_before' end),
      (case when c.decision = 'celebrate' and c.days = 1 and c.remind_day_before and v_time >= c.remind_day_before_at then 'day_before' end),
      (case when c.decision = 'celebrate' and c.days = 0 and c.remind_on_day and v_time >= c.remind_on_day_at then 'on_day' end),
      (case when c.decision <> 'celebrate' and c.days = 0 and c.remind_on_day and v_time >= c.remind_on_day_at then 'wish_reminder' end)
    ) as k(kind)
    where k.kind is not null
  ),
  due as (
    select m.user_id, mk.room_id, mk.cel_id, mk.kind::notification_kind as kind,
      case mk.kind
        when 'week_before'   then mk.first || '''s birthday is in a week'
        when 'day_before'    then 'Psst. ' || mk.first || '''s birthday is tomorrow'
        when 'on_day'        then 'Today is ' || mk.first || '''s birthday!'
        else 'It''s ' || mk.first || '''s birthday today 🎂' end as title,
      case mk.kind
        when 'week_before'   then 'Start planning in ' || mk.room_name || '. Don''t tell ' || mk.first || '.'
        when 'day_before'    then 'A gift is waiting for you to unwrap. Don''t tell ' || mk.first || '.'
        when 'on_day'        then 'Chip in and wish ' || mk.first || ' before class.'
        else 'Send ' || mk.first || ' a wish on their birthday wall.' end as body,
      case when mk.kind = 'wish_reminder' then '/rooms/' || mk.room_id || '/wall/' || mk.cel_id
           else '/rooms/' || mk.room_id || '/surprise/' || mk.cel_id end as url,
      now() + (least(floor((row_number() over (order by mk.room_id, m.user_id, mk.cel_id) - 1) / 15)::int, 3) * interval '15 minutes') as deliver_after
    from member_kinds mk
    join memberships m on m.room_id = mk.room_id and m.status = 'approved' and m.user_id <> mk.bday_id

    union all
    select c.bday_id, c.room_id, c.cel_id, 'birthday_wish'::notification_kind,
           'Happy birthday, ' || c.first || '! 🎉',
           case when c.wish_count > 0
                then 'Your birthday wall has ' || c.wish_count || ' notes from ' || c.room_name || '. Go and read them!'
                else 'Everyone in ' || c.room_name || ' is wishing you a wonderful day.' end,
           '/rooms/' || c.room_id || '/wall/' || c.cel_id,
           now()
    from c
    where c.days = 0 and c.send_birthday_wish and v_time >= c.remind_on_day_at

    union all
    select m.user_id, c.room_id, c.cel_id, 'decision_needed'::notification_kind,
           'Celebrate ' || c.first || '''s birthday?',
           'Choose "Celebrate" or "Just wish" in ' || c.room_name || '. Nothing goes out until you decide.',
           '/rooms/' || c.room_id || '/manage?tab=birthdays',
           now()
    from c
    join memberships m on m.room_id = c.room_id and m.status = 'approved'
      and m.role in ('moderator', 'co_moderator') and m.user_id <> c.bday_id
    where c.decision = 'pending'
  ),
  ins as (
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority, deliver_after)
    select d.user_id, d.room_id, d.cel_id, d.kind, d.title, d.body, d.url,
           d.kind in ('week_before', 'day_before', 'on_day', 'birthday_wish'),
           d.deliver_after
    from due d
    on conflict do nothing
    returning notifications.id, notifications.user_id, notifications.title, notifications.body,
              notifications.url, notifications.priority, notifications.deliver_after
  )
  select ins.id, ins.user_id, ins.title, ins.body, ins.url, ins.priority
  from ins
  where ins.deliver_after <= now();
end;
$$;

grant execute on function public.ensure_room_celebrations(uuid) to authenticated;
revoke execute on function public.prepare_due_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.prepare_due_reminders(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Rejoining after a decline starts clean: no stale room birthday override
--    or old role from the previous membership row.
--    (Latest request_join body + room_dob/role reset on re-request.)
-- ---------------------------------------------------------------------------
create or replace function public.request_join(p_code text)
returns table (room_id uuid, status public.member_status)
language plpgsql security definer set search_path = public as $$
declare
  v_me       uuid := auth.uid();
  v_room_id  uuid;
  v_room     rooms%rowtype;
  v_existing memberships%rowtype;
  v_name     text;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from profiles where id = v_me) then raise exception 'profile_missing'; end if;

  v_room_id := public.guard_invite_code_lookup(v_me, p_code, true);
  if v_room_id is null then raise exception 'room_not_found'; end if;

  select * into v_room from rooms where id = v_room_id;
  if not found then raise exception 'room_not_found'; end if;

  select * into v_existing from memberships m where m.room_id = v_room.id and m.user_id = v_me;
  if found and v_existing.status <> 'declined' then
    return query select v_room.id, v_existing.status; return;
  end if;

  insert into memberships (room_id, user_id, role, status, requested_at)
  values (v_room.id, v_me, 'member', 'pending', now())
  on conflict on constraint memberships_pkey
    do update set status = 'pending', requested_at = now(), decided_at = null, decided_by = null,
        role = 'member', room_dob = null, room_dob_set_by = null, room_dob_set_at = null;

  select full_name into v_name from profiles where id = v_me;
  insert into notifications (user_id, room_id, kind, title, body, url)
  select m.user_id, v_room.id, 'join_request', 'New join request',
         v_name || ' wants to join ' || v_room.name, '/rooms/' || v_room.id || '/manage'
  from memberships m
  where m.room_id = v_room.id and m.status = 'approved' and m.role in ('moderator', 'co_moderator');

  return query select v_room.id, 'pending'::public.member_status;
end;
$$;

revoke execute on function public.request_join(text) from public, anon;
grant execute on function public.request_join(text) to authenticated;
