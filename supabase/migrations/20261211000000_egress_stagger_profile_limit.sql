-- bdap: storage SELECT policies for own folder cleanup, staggered push
-- notification delivery, and 2-per-month profile update limit.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Allow users to SELECT their own uploaded objects in upi-qr & avatars so
--    client-side storage.remove() actually deletes old/replaced files.
-- ---------------------------------------------------------------------------
drop policy if exists upi_qr_select on storage.objects;
create policy upi_qr_select on storage.objects for select to authenticated
  using (bucket_id = 'upi-qr' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists avatars_select on storage.objects;
create policy avatars_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- 2. Stagger multi-user notifications with deliver_after waves so pushes do
--    not fire to every user at the exact same instant.
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists deliver_after timestamptz not null default now();

create index if not exists notifications_unpushed_deliver_idx
  on public.notifications (deliver_after, created_at)
  where pushed_at is null;

create or replace function public.claim_unpushed_notifications(p_since timestamptz, p_limit int default 40)
returns table (notification_id uuid, user_id uuid, title text, body text, url text, priority boolean)
language sql security definer set search_path = public as $$
  update notifications n
  set pushed_at = now()
  where n.id in (
    select q.id from notifications q
    where q.pushed_at is null
      and q.created_at >= p_since
      and q.deliver_after <= now()
    order by q.deliver_after, q.created_at
    limit least(greatest(p_limit, 1), 1000)
    for update skip locked
  )
  returning n.id, n.user_id, n.title, n.body, n.url, n.priority;
$$;
revoke execute on function public.claim_unpushed_notifications(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_unpushed_notifications(timestamptz, int) to service_role;

create or replace function public.queue_push_dispatch()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_url    text;
  v_secret text;
begin
  -- Only wake /api/push/dispatch if at least one row is due now; future waves
  -- are picked up by the 15-minute cron sweep.
  if not exists (
    select 1 from public.notifications
    where pushed_at is null
      and deliver_after <= now()
      and created_at >= now() - interval '2 hours'
  ) then
    return null;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'bdap_site_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'bdap_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/api/push/dispatch',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function public.queue_push_dispatch() from public, anon, authenticated;

-- Stagger member-wide reminders in waves of 15 users per 15-minute slot (max 45m).
-- Single-person wishes and admin decision alerts stay immediate.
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

create or replace function public.create_poll(p_celebration uuid, p_question text, p_options jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_poll uuid; v_opt jsonb; v_i int := 0;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_admin(v_cel.room_id) then
    raise exception 'not_allowed';
  end if;
  if jsonb_array_length(coalesce(p_options, '[]'::jsonb)) not between 2 and 8 then raise exception 'invalid_input: 2 to 8 options'; end if;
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

create or replace function public.approve_expense_internal(p_expense uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_exp expenses%rowtype;
begin
  select * into v_exp from expenses where id = p_expense;
  update expenses
     set status = 'approved', decided_by = auth.uid(), decided_at = now(),
         split_amount = ceil(v_exp.total_amount::numeric / greatest(1, public.room_member_count(v_exp.room_id)))::int
   where id = p_expense;
  insert into notifications (user_id, room_id, kind, title, body, url, priority, deliver_after)
  select m.user_id, v_exp.room_id, 'expense_approved', 'New split: ' || v_exp.title,
         'Your share is ₹' || ceil(v_exp.total_amount::numeric / greatest(1, public.room_member_count(v_exp.room_id)))::int
           || coalesce(' · due ' || to_char(v_exp.due_date, 'DD Mon'), '') || '.',
         '/rooms/' || v_exp.room_id || '?tab=expenses', true,
         now() + (least(floor((row_number() over (order by m.user_id) - 1) / 15)::int, 2) * interval '15 minutes')
  from memberships m where m.room_id = v_exp.room_id and m.status = 'approved';
end;
$$;
revoke execute on function public.approve_expense_internal(uuid) from public, anon, authenticated;

create or replace function public.remind_expense_unpaid(p_expense uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_exp   expenses%rowtype;
  v_count integer;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or v_exp.status <> 'approved' or not public.is_room_admin(v_exp.room_id) then
    raise exception 'not_allowed';
  end if;

  insert into notifications (user_id, room_id, kind, title, body, url, priority, deliver_after)
  select m.user_id, v_exp.room_id, 'expense_reminder',
         'Reminder: ' || v_exp.title,
         'Your ₹' || coalesce(v_exp.split_amount, v_exp.total_amount) || ' share is still pending'
           || coalesce(' · due ' || to_char(v_exp.due_date, 'DD Mon'), '') || '. Tap to pay.',
         '/rooms/' || v_exp.room_id || '?tab=expenses', true,
         now() + (least(floor((row_number() over (order by m.user_id) - 1) / 15)::int, 2) * interval '15 minutes')
  from memberships m
  left join expense_payments x on x.expense_id = p_expense and x.user_id = m.user_id
  where m.room_id = v_exp.room_id and m.status = 'approved'
    and m.user_id <> auth.uid()
    and x.paid_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.remind_expense_unpaid(uuid) from public, anon;
grant execute on function public.remind_expense_unpaid(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Limit profile updates (full_name / username) to twice per 30 days.
--    Avatar updates, onboarding inserts, and account delete/restore are exempt.
-- ---------------------------------------------------------------------------
create table if not exists public.profile_update_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists profile_update_events_user_created_idx
  on public.profile_update_events (user_id, created_at desc);

alter table public.profile_update_events enable row level security;

revoke all on table public.profile_update_events from public, anon, authenticated;
grant all on table public.profile_update_events to service_role;

create or replace function public.enforce_profile_update_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now    timestamptz := now();
  v_cutoff timestamptz := v_now - interval '30 days';
  v_count  int;
  v_oldest timestamptz;
  v_next   timestamptz;
begin
  -- Only enforce for authenticated profile edits on active accounts when name or username actually changes.
  if auth.uid() is null then
    return new;
  end if;
  if old.deleted_at is not null or new.deleted_at is not null then
    return new;
  end if;
  if btrim(new.full_name) is not distinct from btrim(old.full_name)
     and lower(btrim(new.username)) is not distinct from lower(btrim(old.username)) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('profile_limit:' || old.id::text));

  delete from public.profile_update_events
   where user_id = old.id
     and created_at < v_cutoff;

  select count(*)::int, min(created_at)
    into v_count, v_oldest
    from public.profile_update_events
   where user_id = old.id
     and created_at >= v_cutoff;

  if v_count >= 2 then
    v_next := v_oldest + interval '30 days';
    raise exception 'profile_update_limit: You can only update your profile twice a month. Next update available on %.',
      to_char(v_next at time zone 'Asia/Kolkata', 'DD Mon YYYY');
  end if;

  insert into public.profile_update_events (user_id, created_at)
  values (old.id, v_now);

  return new;
end;
$$;
revoke execute on function public.enforce_profile_update_limit() from public, anon, authenticated;

drop trigger if exists profiles_update_limit on public.profiles;
create trigger profiles_update_limit
  before update on public.profiles
  for each row execute function public.enforce_profile_update_limit();

create or replace function public.profile_update_status()
returns table (
  used_count int,
  max_updates int,
  remaining int,
  next_available_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me     uuid := auth.uid();
  v_cutoff timestamptz := now() - interval '30 days';
  v_count  int := 0;
  v_oldest timestamptz;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;

  select count(*)::int, min(created_at)
    into v_count, v_oldest
    from public.profile_update_events
   where user_id = v_me
     and created_at >= v_cutoff;

  return query select
    v_count,
    2,
    greatest(0, 2 - v_count),
    case when v_count >= 2 then v_oldest + interval '30 days' else null end;
end;
$$;
revoke execute on function public.profile_update_status() from public, anon;
grant execute on function public.profile_update_status() to authenticated;
