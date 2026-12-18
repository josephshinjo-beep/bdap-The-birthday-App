-- bdap: security hardening for media URL allowlists, server-side length caps,
-- rooms RLS (hide room details/code from pending members), account deletion
-- PII scrubbing, push endpoint allowlist, and storage upload lockdown.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Media URL allowlist (only /media/<bucket>/<uuid>/<file>.<ext>)
--    Rejects javascript:, data:, external http(s) URLs, and path traversal.
-- ---------------------------------------------------------------------------
create or replace function public.is_allowed_media_url(p_url text, p_bucket text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_url is not null
    and p_bucket in ('avatars', 'wish-media', 'upi-qr')
    and char_length(p_url) <= 300
    and p_url !~ '\.\.'
    and p_url ~ ('^/media/' || p_bucket || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$');
$$;
revoke execute on function public.is_allowed_media_url(text, text) from public, anon;
grant execute on function public.is_allowed_media_url(text, text) to authenticated, service_role;

-- Clear any legacy external Google OAuth avatar URLs before enabling the check.
update public.profiles
   set avatar_url = null
 where avatar_url is not null
   and not public.is_allowed_media_url(avatar_url, 'avatars');

alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or public.is_allowed_media_url(avatar_url, 'avatars'));

alter table public.wishes drop constraint if exists wishes_image_url_check;
alter table public.wishes add constraint wishes_image_url_check
  check (image_url is null or public.is_allowed_media_url(image_url, 'wish-media'));

alter table public.room_upi_accounts drop constraint if exists room_upi_accounts_qr_image_url_check;
alter table public.room_upi_accounts add constraint room_upi_accounts_qr_image_url_check
  check (qr_image_url is null or public.is_allowed_media_url(qr_image_url, 'upi-qr'));

alter table public.notifications drop constraint if exists notifications_url_check;
alter table public.notifications add constraint notifications_url_check
  check (url ~ '^/[A-Za-z0-9/_?=&%-]*$' and url !~ '^//');

alter table public.push_subscriptions drop constraint if exists push_subscriptions_endpoint_check;
alter table public.push_subscriptions add constraint push_subscriptions_endpoint_check
  check (
    char_length(endpoint) <= 1000
    and endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'
  );

-- ---------------------------------------------------------------------------
-- 2. Wish message length cap (up to 1000 chars) + RPC input validation
-- ---------------------------------------------------------------------------
alter table public.wishes drop constraint if exists wishes_message_or_image_check;
alter table public.wishes add constraint wishes_message_or_image_check
  check (char_length(btrim(message)) <= 1000 and (image_url is not null or char_length(btrim(message)) >= 1));

create or replace function public.add_wish(p_celebration uuid, p_message text, p_private boolean, p_color text, p_image_url text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_cel celebrations%rowtype;
  v_id uuid;
  v_msg text := btrim(coalesce(p_message, ''));
  v_color text := coalesce(p_color, 'sun');
  v_image_url text := nullif(btrim(coalesce(p_image_url, '')), '');
begin
  select * into v_cel from celebrations where id = p_celebration;
  -- Any birthday can get wishes (celebrated or wish only), never from the birthday person.
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_member(v_cel.room_id) then
    raise exception 'not_found';
  end if;
  if (select count(*) from wishes where celebration_id = p_celebration and author_id = auth.uid()) >= 5 then
    raise exception 'invalid_input: up to 5 notes each';
  end if;
  if char_length(v_msg) > 1000 then
    raise exception 'invalid_input: message must be 1000 characters or less';
  end if;
  if v_msg = '' and v_image_url is null then
    raise exception 'invalid_input: write something or add a photo';
  end if;
  if v_color not in ('sun', 'pink', 'mint', 'sky', 'white') then
    raise exception 'invalid_input: invalid note color';
  end if;
  if v_image_url is not null and not public.is_allowed_media_url(v_image_url, 'wish-media') then
    raise exception 'invalid_input: invalid image url';
  end if;

  insert into wishes (celebration_id, author_id, message, is_private, color, x, y, rotation, image_url)
  values (p_celebration, auth.uid(), v_msg, coalesce(p_private, false), v_color,
          4 + random() * 70, 4 + random() * 72, -6 + random() * 12, v_image_url)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_wish(uuid, text, boolean, text, text) from public, anon;
grant execute on function public.add_wish(uuid, text, boolean, text, text) to authenticated;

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
  v_me      uuid := auth.uid();
  v_id      uuid;
  v_acc     jsonb;
  v_i       int := 0;
  v_name    text := btrim(coalesce(p_name, ''));
  v_college text := nullif(btrim(coalesce(p_college, '')), '');
  v_qr_url  text;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from profiles where id = v_me and deleted_at is null) then raise exception 'profile_missing'; end if;
  if char_length(v_name) not between 1 and 80 then raise exception 'invalid_input: room name must be 1 to 80 characters'; end if;
  if v_college is not null and char_length(v_college) > 120 then raise exception 'invalid_input: college must be 120 characters or less'; end if;
  if jsonb_array_length(coalesce(p_upi_accounts, '[]'::jsonb)) > 10 then raise exception 'invalid_input'; end if;

  -- Serialize concurrent create_room calls from the same user so two tabs can't race past 6.
  perform pg_advisory_xact_lock(hashtext('create_room:' || v_me::text));
  if (select count(*) from public.rooms where created_by = v_me) >= 6 then
    raise exception 'room_limit: You can only create up to 6 rooms per account.';
  end if;

  insert into rooms (name, college, code, amount_mode, amount, payers_per_upi,
                     remind_week_before, remind_day_before, remind_on_day, created_by)
  values (v_name, v_college, generate_room_code(), p_amount_mode,
          case when p_amount_mode = 'any' then null else p_amount end,
          p_payers_per_upi, p_remind_week_before, p_remind_day_before, p_remind_on_day, v_me)
  returning id into v_id;

  insert into memberships (room_id, user_id, role, status, decided_at, decided_by)
  values (v_id, v_me, 'moderator', 'approved', now(), v_me);

  for v_acc in select * from jsonb_array_elements(coalesce(p_upi_accounts, '[]'::jsonb)) loop
    v_qr_url := nullif(btrim(coalesce(v_acc->>'qr_image_url', '')), '');
    if v_qr_url is not null and not public.is_allowed_media_url(v_qr_url, 'upi-qr') then
      raise exception 'invalid_input: invalid qr image url';
    end if;
    insert into room_upi_accounts (room_id, upi_id, payee_name, owner_user_id, qr_image_url, sort_order)
    values (v_id, btrim(v_acc->>'upi_id'), btrim(v_acc->>'payee_name'),
            case when v_acc ? 'owner_user_id' then nullif(v_acc->>'owner_user_id', '')::uuid else v_me end,
            v_qr_url, v_i);
    v_i := v_i + 1;
  end loop;

  return v_id;
end;
$$;
revoke execute on function public.create_room(text, public.amount_mode, integer, integer, boolean, boolean, boolean, jsonb, text) from public, anon;
grant execute on function public.create_room(text, public.amount_mode, integer, integer, boolean, boolean, boolean, jsonb, text) to authenticated;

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
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_admin(v_cel.room_id) then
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

create or replace function public.request_expense(p_room uuid, p_title text, p_purpose text, p_total integer, p_upi uuid, p_due date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text;
  v_title text := btrim(coalesce(p_title, ''));
  v_purpose text := nullif(btrim(coalesce(p_purpose, '')), '');
begin
  if not public.is_room_rep(p_room) then raise exception 'not_allowed'; end if;
  if char_length(v_title) not between 1 and 80 then
    raise exception 'invalid_input: title must be 1 to 80 characters';
  end if;
  if v_purpose is not null and char_length(v_purpose) > 200 then
    raise exception 'invalid_input: purpose must be 200 characters or less';
  end if;
  if p_total is null or p_total not between 1 and 1000000 then
    raise exception 'invalid_input: invalid total amount';
  end if;
  if p_upi is not null and not exists (select 1 from room_upi_accounts where id = p_upi and room_id = p_room and active) then
    raise exception 'invalid_input: choose one of the room''s UPI IDs';
  end if;
  insert into expenses (room_id, title, purpose, total_amount, upi_account_id, due_date, created_by)
  values (p_room, v_title, v_purpose, p_total, p_upi, p_due, auth.uid())
  returning id into v_id;

  if public.is_room_admin(p_room) then
    perform public.approve_expense_internal(v_id);
  else
    select full_name into v_name from profiles where id = auth.uid();
    insert into notifications (user_id, room_id, kind, title, body, url)
    select m.user_id, p_room, 'expense_request', 'Split request: ' || v_title,
           v_name || ' wants to split ₹' || p_total || '. Approve it before the class sees it.',
           '/rooms/' || p_room || '/manage?tab=expenses'
    from memberships m
    where m.room_id = p_room and m.status = 'approved' and m.role in ('moderator', 'co_moderator');
  end if;
  return v_id;
end;
$$;
revoke execute on function public.request_expense(uuid, text, text, integer, uuid, date) from public, anon;
grant execute on function public.request_expense(uuid, text, text, integer, uuid, date) to authenticated;

create or replace function public.set_celebration_details(p_celebration uuid, p_purpose text, p_total integer, p_plan text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_cel celebrations%rowtype;
  v_purpose text := nullif(btrim(coalesce(p_purpose, '')), '');
  v_plan text := nullif(btrim(coalesce(p_plan, '')), '');
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_admin(v_cel.room_id) then
    raise exception 'not_allowed';
  end if;
  if v_purpose is not null and char_length(v_purpose) > 120 then
    raise exception 'invalid_input: purpose must be 120 characters or less';
  end if;
  if v_plan is not null and char_length(v_plan) > 500 then
    raise exception 'invalid_input: plan must be 500 characters or less';
  end if;
  if p_total is not null and p_total not between 1 and 1000000 then
    raise exception 'invalid_input: invalid total amount';
  end if;
  update celebrations
     set purpose = v_purpose,
         total_expense = p_total,
         plan = v_plan
   where id = p_celebration;
end;
$$;
revoke execute on function public.set_celebration_details(uuid, text, integer, text) from public, anon;
grant execute on function public.set_celebration_details(uuid, text, integer, text) to authenticated;

create or replace function public.restore_my_profile(p_full_name text, p_username text, p_dob date)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_full_name, ''));
  v_user text := lower(btrim(coalesce(p_username, '')));
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if char_length(v_name) not between 1 and 80 then raise exception 'invalid_input: name must be 1 to 80 characters'; end if;
  if v_user !~ '^[a-z0-9._]{3,24}$' then raise exception 'invalid_input: invalid username'; end if;
  update profiles
     set full_name = v_name,
         username = v_user,
         dob = p_dob,
         avatar_url = null,
         deleted_at = null,
         updated_at = now()
   where id = auth.uid() and deleted_at is not null;
  if not found then raise exception 'not_found'; end if;
end;
$$;
revoke execute on function public.restore_my_profile(text, text, date) from public, anon;
grant execute on function public.restore_my_profile(text, text, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. rooms RLS: pending / declined users cannot read the full room row or code
-- ---------------------------------------------------------------------------
drop policy if exists rooms_select on public.rooms;
create policy rooms_select on public.rooms for select to authenticated using (
  created_by = (select auth.uid()) or public.is_room_member(id)
);

-- Safe summary RPCs for /rooms and /rooms/[id]/waiting (never returns code).
create or replace function public.my_rooms_summary()
returns table (id uuid, name text, my_role public.member_role, my_status public.member_status)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, m.role, m.status
  from memberships m
  join rooms r on r.id = m.room_id
  where m.user_id = auth.uid() and m.status <> 'declined'
  order by r.created_at desc;
$$;
revoke execute on function public.my_rooms_summary() from public, anon;
grant execute on function public.my_rooms_summary() to authenticated;

create or replace function public.pending_room_info(p_room uuid)
returns table (id uuid, name text, my_role public.member_role, my_status public.member_status)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, m.role, m.status
  from memberships m
  join rooms r on r.id = m.room_id
  where m.room_id = p_room and m.user_id = auth.uid();
$$;
revoke execute on function public.pending_room_info(uuid) from public, anon;
grant execute on function public.pending_room_info(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Account deletion: scrub full_name as well as avatar_url, username, dob
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_urls text[];
begin
  if v_me is null then raise exception 'not_signed_in'; end if;

  -- Read photo URLs before the notes go: /api/account/delete uses them + folder listing to purge storage.
  select coalesce(array_agg(image_url) filter (where image_url is not null), '{}')
    into v_urls
    from wishes
   where author_id = v_me;

  -- Hand over any room where this person was the only admin.
  with handover as (
    select m.room_id,
           (select y.user_id
              from memberships y
             where y.room_id = m.room_id and y.user_id <> v_me and y.status = 'approved'
             order by y.requested_at
             limit 1) as heir
      from memberships m
     where m.user_id = v_me and m.role = 'moderator' and m.status = 'approved'
       and not exists (
         select 1 from memberships x
          where x.room_id = m.room_id and x.user_id <> v_me and x.status = 'approved'
            and x.role in ('moderator', 'co_moderator'))
  )
  update memberships mm
     set role = 'co_moderator'
    from handover h
   where mm.room_id = h.room_id and mm.user_id = h.heir;

  update memberships set decided_by = null where decided_by = v_me;
  update contributions set recorded_by = null where recorded_by = v_me;
  update expense_payments set recorded_by = null where recorded_by = v_me;
  update expenses set created_by = null, decided_by = null where created_by = v_me or decided_by = v_me;
  update polls set created_by = null where created_by = v_me;
  update room_upi_accounts set owner_user_id = null where owner_user_id = v_me;

  delete from celebrations where birthday_user_id = v_me;
  delete from wishes where author_id = v_me;
  delete from poll_votes where user_id = v_me;
  delete from notifications where user_id = v_me;
  delete from push_subscriptions where user_id = v_me;
  delete from memberships where user_id = v_me;

  delete from rooms r
   where r.created_by = v_me
     and not exists (select 1 from memberships m where m.room_id = r.id);

  -- Scrub all PII on the tombstone profile row.
  update profiles
     set full_name = 'Deleted user',
         username = 'deleted_' || left(replace(v_me::text, '-', ''), 16),
         dob = date '1900-01-02',
         avatar_url = null,
         deleted_at = now(),
         updated_at = now()
   where id = v_me;

  return v_urls;
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Storage lockdown: force all image uploads through /api/media/upload so
--    magic bytes are validated server-side before hitting Storage.
-- ---------------------------------------------------------------------------
drop policy if exists avatars_insert on storage.objects;
drop policy if exists avatars_update on storage.objects;
drop policy if exists upi_qr_insert on storage.objects;
drop policy if exists wish_media_insert on storage.objects;
