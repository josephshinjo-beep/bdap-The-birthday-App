-- Wish-only celebrations: members see the wish board + Instants, notified
-- 2-3 days before (staggered), with no payment and no voting.

create or replace function public.member_celebrations(p_room uuid)
returns table (id uuid, room_id uuid, birthday_user_id uuid, celebration_date date,
  status public.celebration_status, decision public.celebration_decision,
  purpose text, total_expense integer, plan text)
language sql stable security definer set search_path = public as $$
  select c.id, c.room_id, c.birthday_user_id, c.celebration_date, c.status, c.decision,
    case when c.decision = 'celebrate' then c.purpose end,
    case when c.decision = 'celebrate' then c.total_expense end,
    case when c.decision = 'celebrate' then c.plan end
  from celebrations c
  where c.room_id = p_room and c.decision in ('celebrate', 'wish_only')
    and c.status in ('upcoming', 'live')
    and c.celebration_date <= public.today_ist() + 7
    and c.birthday_user_id <> auth.uid()
    and public.is_room_member(c.room_id)
    and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
  order by c.celebration_date;
$$;
revoke execute on function public.member_celebrations(uuid) from public, anon;
grant execute on function public.member_celebrations(uuid) to authenticated;

create or replace function public.member_celebration(p_celebration uuid)
returns table (id uuid, room_id uuid, birthday_user_id uuid, celebration_date date,
  status public.celebration_status, decision public.celebration_decision,
  purpose text, total_expense integer, plan text)
language sql stable security definer set search_path = public as $$
  select c.id, c.room_id, c.birthday_user_id, c.celebration_date, c.status, c.decision,
    case when c.decision = 'celebrate' then c.purpose end,
    case when c.decision = 'celebrate' then c.total_expense end,
    case when c.decision = 'celebrate' then c.plan end
  from celebrations c
  where c.id = p_celebration and c.decision in ('celebrate', 'wish_only')
    and c.birthday_user_id <> auth.uid()
    and public.is_room_member(c.room_id)
    and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id);
$$;
revoke execute on function public.member_celebration(uuid) from public, anon;
grant execute on function public.member_celebration(uuid) to authenticated;

-- No voting on wish-only (payments already hard-gated to celebrate).
create or replace function public.create_poll(p_celebration uuid, p_question text, p_options jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_cel celebrations%rowtype;
  v_poll uuid;
  v_opt jsonb;
  v_i int := 0;
  v_q text := btrim(coalesce(p_question, ''));
  v_label text;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_admin(v_cel.room_id) or v_cel.decision <> 'celebrate' then
    raise exception 'not_allowed';
  end if;
  if v_cel.status = 'done' or v_cel.celebration_date < public.today_ist() then
    raise exception 'invalid_input: This birthday has already passed.';
  end if;
  if char_length(v_q) not between 1 and 120 then
    raise exception 'invalid_input: question must be 1 to 120 characters';
  end if;
  if jsonb_array_length(coalesce(p_options, '[]'::jsonb)) not between 2 and 8 then
    raise exception 'invalid_input: 2 to 8 options';
  end if;

  perform pg_advisory_xact_lock(hashtext('poll_limit:' || p_celebration::text));
  if (select count(*) from public.polls where celebration_id = p_celebration) >= 4 then
    raise exception 'poll_limit: You can only have up to 4 polls for a birthday.';
  end if;

  insert into polls (room_id, celebration_id, question, created_by)
  values (v_cel.room_id, p_celebration, v_q, auth.uid())
  returning id into v_poll;

  for v_opt in select * from jsonb_array_elements(p_options) loop
    v_label := btrim(coalesce(v_opt->>'label', ''));
    if char_length(v_label) not between 1 and 60 then
      raise exception 'invalid_input: option label must be 1 to 60 characters';
    end if;
    insert into poll_options (poll_id, label, price, sort_order)
    values (v_poll, v_label, nullif(v_opt->>'price', '')::int, v_i);
    v_i := v_i + 1;
  end loop;

  if v_cel.decision = 'celebrate' then
    insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, deliver_after)
    select m.user_id, v_cel.room_id, p_celebration, 'poll_open', 'Vote: ' || v_q,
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

-- Staggered wish-wall-open notification in the reminder job.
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
           cel.celebration_date - v_today as days, cel.decided_at,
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
    -- Wish-only: wall opens 2-3 days before. Each member has a stable hash
    -- slot (12 x 15min from 18:00 IST) so notifications spread out instead
    -- of bursting; rows are inserted only when their slot arrives.
    select m.user_id, c.room_id, c.cel_id, 'wish_wall_open'::notification_kind,
           c.first || '''s wish wall is open',
           'Add your note or photo in ' || c.room_name || '. No collection, just wishes. Don''t tell ' || c.first || '.',
           '/rooms/' || c.room_id || '/wall/' || c.cel_id,
           p_now
    from c
    join memberships m on m.room_id = c.room_id and m.status = 'approved' and m.user_id <> c.bday_id
    where c.decision = 'wish_only' and c.days between 2 and 3
      and p_now >= greatest(
            ((v_today + (c.days - 3))::timestamp + interval '18 hours') at time zone 'Asia/Kolkata',
            coalesce(c.decided_at, '-infinity'::timestamptz))
          + ((abs(hashtext(c.cel_id::text || ':' || m.user_id::text)) % 12) * interval '15 minutes')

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
           d.kind in ('week_before', 'day_before', 'on_day', 'birthday_wish', 'wish_wall_open'),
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
