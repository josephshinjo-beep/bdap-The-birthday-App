-- bdap: 6-room creation limit per account (unlimited joins), invite code brute-force
-- rate limiting, 4-poll cap per birthday person in a room, and automatic cleanup of
-- poll history after the birthday passes. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Limit room creation to 6 rooms per account (joins via code remain unlimited).
-- ---------------------------------------------------------------------------
create index if not exists rooms_created_by_idx on public.rooms (created_by);

create or replace function public.create_room(
  p_name text,
  p_amount_mode public.amount_mode default 'suggested',
  p_amount integer default 50,
  p_payers_per_upi integer default 20,
  p_remind_week_before boolean default false,
  p_remind_day_before boolean default true,
  p_remind_on_day boolean default true,
  p_upi_accounts jsonb default '[]'::jsonb,
  p_college text default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me  uuid := auth.uid();
  v_id  uuid;
  v_acc jsonb;
  v_i   int := 0;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from profiles where id = v_me) then raise exception 'profile_missing'; end if;
  if jsonb_array_length(coalesce(p_upi_accounts, '[]'::jsonb)) > 10 then raise exception 'invalid_input'; end if;

  -- Serialize concurrent create_room calls from the same user so two tabs can't race past 6.
  perform pg_advisory_xact_lock(hashtext('create_room:' || v_me::text));
  if (select count(*) from public.rooms where created_by = v_me) >= 6 then
    raise exception 'room_limit: You can only create up to 6 rooms per account.';
  end if;

  insert into rooms (name, college, code, amount_mode, amount, payers_per_upi,
                     remind_week_before, remind_day_before, remind_on_day, created_by)
  values (btrim(p_name), nullif(btrim(coalesce(p_college, '')), ''), generate_room_code(), p_amount_mode,
          case when p_amount_mode = 'any' then null else p_amount end,
          p_payers_per_upi, p_remind_week_before, p_remind_day_before, p_remind_on_day, v_me)
  returning id into v_id;

  insert into memberships (room_id, user_id, role, status, decided_at, decided_by)
  values (v_id, v_me, 'moderator', 'approved', now(), v_me);

  for v_acc in select * from jsonb_array_elements(coalesce(p_upi_accounts, '[]'::jsonb)) loop
    insert into room_upi_accounts (room_id, upi_id, payee_name, owner_user_id, qr_image_url, sort_order)
    values (v_id, btrim(v_acc->>'upi_id'), btrim(v_acc->>'payee_name'),
            case when v_acc ? 'owner_user_id' then nullif(v_acc->>'owner_user_id', '')::uuid else v_me end,
            nullif(v_acc->>'qr_image_url', ''), v_i);
    v_i := v_i + 1;
  end loop;

  return v_id;
end;
$$;
revoke execute on function public.create_room(text, public.amount_mode, integer, integer, boolean, boolean, boolean, jsonb, text) from public, anon;
grant execute on function public.create_room(text, public.amount_mode, integer, integer, boolean, boolean, boolean, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Invite-code brute-force protection for preview_room() & request_join().
--    Unlimited room joins stay allowed; wrong/rapid guesses are rate-limited.
-- ---------------------------------------------------------------------------
create table if not exists public.invite_code_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  code       text not null,
  found_room boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists invite_code_attempts_user_created_idx
  on public.invite_code_attempts (user_id, created_at desc);

create index if not exists invite_code_attempts_created_idx
  on public.invite_code_attempts (created_at);

alter table public.invite_code_attempts enable row level security;

revoke all on table public.invite_code_attempts from public, anon, authenticated;
grant all on table public.invite_code_attempts to service_role;

create or replace function public.guard_invite_code_lookup(
  p_user_id uuid,
  p_code text,
  p_allow_recent_hit boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now           timestamptz := now();
  v_cutoff        timestamptz := v_now - interval '15 minutes';
  v_code          text := upper(btrim(coalesce(p_code, '')));
  v_total         int;
  v_failed        int;
  v_oldest_total  timestamptz;
  v_oldest_failed timestamptz;
  v_retry         int;
  v_room_id       uuid;
begin
  if p_user_id is null then
    raise exception 'not_signed_in';
  end if;

  perform pg_advisory_xact_lock(hashtext('invite_limit:' || p_user_id::text));

  delete from public.invite_code_attempts
   where user_id = p_user_id
     and created_at < v_cutoff;

  select
    count(*)::int,
    count(*) filter (where not found_room)::int,
    min(created_at),
    min(created_at) filter (where not found_room)
    into v_total, v_failed, v_oldest_total, v_oldest_failed
    from public.invite_code_attempts
   where user_id = p_user_id
     and created_at >= v_cutoff;

  -- Check rate limits BEFORE looking up the room so locked-out callers learn nothing.
  if v_failed >= 10 then
    v_retry := greatest(1, ceil(extract(epoch from ((v_oldest_failed + interval '15 minutes') - v_now)))::int);
    raise exception 'rate_limited: Too many wrong room codes. Try again in % minute(s).',
      greatest(1, ceil(v_retry / 60.0)::int);
  end if;

  if v_total >= 30 then
    v_retry := greatest(1, ceil(extract(epoch from ((v_oldest_total + interval '15 minutes') - v_now)))::int);
    raise exception 'rate_limited: Too many room code checks. Try again in % minute(s).',
      greatest(1, ceil(v_retry / 60.0)::int);
  end if;

  if v_code ~ '^[A-Z0-9]{6}$' then
    select r.id into v_room_id from public.rooms r where r.code = v_code;
  end if;

  -- Reusing a valid code right after preview_room() doesn't burn an extra lookup slot.
  if not (
    p_allow_recent_hit
    and v_room_id is not null
    and exists (
      select 1 from public.invite_code_attempts a
      where a.user_id = p_user_id
        and a.code = v_code
        and a.found_room
        and a.created_at >= v_cutoff
    )
  ) then
    insert into public.invite_code_attempts (user_id, code, found_room, created_at)
    values (p_user_id, left(coalesce(nullif(v_code, ''), '-'), 32), v_room_id is not null, v_now);
  end if;

  return v_room_id;
end;
$$;
revoke execute on function public.guard_invite_code_lookup(uuid, text, boolean) from public, anon, authenticated;

create or replace function public.preview_room(p_code text)
returns table (room_id uuid, name text, member_count integer, moderator_name text, my_status public.member_status)
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me      uuid := auth.uid();
  v_room_id uuid;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;

  v_room_id := public.guard_invite_code_lookup(v_me, p_code, false);
  if v_room_id is null then
    return;
  end if;

  return query
  select r.id, r.name,
    (select count(*)::int from memberships m where m.room_id = r.id and m.status = 'approved'),
    (select split_part(p.full_name, ' ', 1) from memberships m join profiles p on p.id = m.user_id
       where m.room_id = r.id and m.role = 'moderator' limit 1),
    (select m.status from memberships m where m.room_id = r.id and m.user_id = v_me)
  from rooms r
  where r.id = v_room_id;
end;
$$;
revoke execute on function public.preview_room(text) from public, anon;
grant execute on function public.preview_room(text) to authenticated;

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
    do update set status = 'pending', requested_at = now(), decided_at = null, decided_by = null;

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

-- ---------------------------------------------------------------------------
-- 3. Limit polls to 4 per birthday person (celebration) in a room.
-- ---------------------------------------------------------------------------
create or replace function public.create_poll(p_celebration uuid, p_question text, p_options jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_poll uuid; v_opt jsonb; v_i int := 0;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_admin(v_cel.room_id) then
    raise exception 'not_allowed';
  end if;
  if v_cel.status = 'done' or v_cel.celebration_date < public.today_ist() then
    raise exception 'invalid_input: This birthday has already passed.';
  end if;
  if jsonb_array_length(coalesce(p_options, '[]'::jsonb)) not between 2 and 8 then
    raise exception 'invalid_input: 2 to 8 options';
  end if;

  perform pg_advisory_xact_lock(hashtext('poll_limit:' || p_celebration::text));
  if (select count(*) from public.polls where celebration_id = p_celebration) >= 4 then
    raise exception 'poll_limit: You can only have up to 4 polls for a birthday.';
  end if;

  insert into polls (room_id, celebration_id, question, created_by)
  values (v_cel.room_id, p_celebration, btrim(p_question), auth.uid())
  returning id into v_poll;

  for v_opt in select * from jsonb_array_elements(p_options) loop
    insert into poll_options (poll_id, label, price, sort_order)
    values (v_poll, btrim(v_opt->>'label'), nullif(v_opt->>'price', '')::int, v_i);
    v_i := v_i + 1;
  end loop;

  if v_cel.decision = 'celebrate' then
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, deliver_after)
    select m.user_id, v_cel.room_id, p_celebration, 'poll_open', 'Vote: ' || btrim(p_question),
           'Pick one before the vote closes. Don''t tell ' || split_part(bp.full_name, ' ', 1) || '.',
           '/rooms/' || v_cel.room_id || '/surprise/' || p_celebration,
           now() + (least(floor((row_number() over (order by m.user_id) - 1) / 15)::int, 2) * interval '15 minutes')
    from memberships m join profiles bp on bp.id = v_cel.birthday_user_id
    where m.room_id = v_cel.room_id and m.status = 'approved' and m.user_id <> v_cel.birthday_user_id
    on conflict do nothing;
  end if;
  return v_poll;
end;
$$;
revoke execute on function public.create_poll(uuid, text, jsonb) from public, anon;
grant execute on function public.create_poll(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Remove poll history (polls, options, votes, and poll_open alerts) once a
--    birthday ends, both on each reminder sweep and immediately for past days.
-- ---------------------------------------------------------------------------
create index if not exists notifications_poll_open_celebration_idx
  on public.notifications (celebration_id)
  where kind = 'poll_open';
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
  where m.status = 'approved' and public.next_birthday(coalesce(m.room_dob, p.dob), v_today) <= v_today + 30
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
    join profiles bp on bp.id = cel.birthday_user_id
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
revoke execute on function public.prepare_due_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.prepare_due_reminders(timestamptz) to service_role;
