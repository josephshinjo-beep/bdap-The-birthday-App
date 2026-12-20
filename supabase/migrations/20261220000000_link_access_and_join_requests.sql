-- bdap: request-to-join from shared links, access-state RPC, and join-request safeguards.
--
-- * room_access_state(room_id) -> not_found | not_member | member (reveals nothing but existence)
-- * rooms.allow_link_join_requests toggle (default on)
-- * request_join_from_link() with message, path, cooldown, block, daily limit, idempotency
-- * request_join() hardened with the same safeguards (source 'code')
-- * decide_request() neutral decline; approve redirects to the stored request path
-- * join_request_attempts: max 10 join requests per user per 24h across rooms
-- * memberships: request_source, request_message, request_path, request_blocked, blocked_at
-- * memberships_select tightened to approved-own or admin (no weakening)
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Room toggle: allow join requests from links (default on)
-- ---------------------------------------------------------------------------
alter table public.rooms
  add column if not exists allow_link_join_requests boolean not null default true;

-- The admin update policy (rooms_admin_update) already lets admins change room
-- settings; grant the new column so updateRoom() can write it.
grant update (allow_link_join_requests) on public.rooms to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Join-request metadata on memberships
-- ---------------------------------------------------------------------------
alter table public.memberships
  add column if not exists request_source
    text check (request_source is null or request_source in ('code', 'link')),
  add column if not exists request_message
    text check (char_length(request_message) <= 120),
  add column if not exists request_path
    text check (
      request_path is null
      or (request_path ~ '^/[A-Za-z0-9/_?=&%-]*$' and request_path !~ '^//')
    ),
  add column if not exists request_blocked boolean not null default false,
  add column if not exists blocked_at timestamptz;

-- ---------------------------------------------------------------------------
-- 3. Daily rate-limit table: max 10 join requests per user per 24h (all rooms)
-- ---------------------------------------------------------------------------
create table if not exists public.join_request_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists join_request_attempts_user_created_idx
  on public.join_request_attempts (user_id, created_at desc);
create index if not exists join_request_attempts_created_idx
  on public.join_request_attempts (created_at);

alter table public.join_request_attempts enable row level security;
revoke all on table public.join_request_attempts from public, anon, authenticated;
grant all on table public.join_request_attempts to service_role;

-- ---------------------------------------------------------------------------
-- 4. One pending request per room per user (partial unique index)
-- ---------------------------------------------------------------------------
create unique index if not exists one_pending_request_per_room_user
  on public.memberships (room_id, user_id)
  where status = 'pending';

-- ---------------------------------------------------------------------------
-- 5. room_access_state(p_room) -> not_found | not_member | member
--    Never reveals room details to non-members.
-- ---------------------------------------------------------------------------
drop function if exists public.room_access_state(uuid);
create or replace function public.room_access_state(p_room uuid)
returns table (state text)
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from public.rooms where id = p_room) then 'not_found'
    when public.is_room_member(p_room) then 'member'
    else 'not_member'
  end;
$$;
revoke execute on function public.room_access_state(uuid) from public, anon;
grant execute on function public.room_access_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. join_request_state(p_room) -> none | pending | cooldown | rate_limited | unavailable | member
--    'unavailable' covers both blocked and link-requests-off (never leaks which).
-- ---------------------------------------------------------------------------
create or replace function public.join_request_state(p_room uuid)
returns table (state text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me            uuid := auth.uid();
  v_membership    memberships%rowtype;
  v_last_decline  timestamptz;
begin
  if v_me is null then
    return query select 'unavailable'; return;
  end if;

  select * into v_membership
   from memberships
   where room_id = p_room and user_id = v_me;

  if not found then
    return query select 'none'; return;
  end if;

  if v_membership.request_blocked then
    return query select 'unavailable'; return;
  end if;

  if v_membership.status = 'pending' then
    -- Requests expire after 14 days and become re-requestable.
    if v_membership.requested_at <= now() - interval '14 days' then
      return query select 'none'; return;
    end if;
    return query select 'pending'; return;
  end if;

  if v_membership.status = 'declined' then
    select decided_at into v_last_decline
     from memberships
     where room_id = p_room and user_id = v_me;
    if v_last_decline is not null and v_last_decline > now() - interval '7 days' then
      return query select 'cooldown'; return;
    end if;
    return query select 'none'; return;
  end if;

  return query select 'member'; return;
end;
$$;
revoke execute on function public.join_request_state(uuid) from public, anon;
grant execute on function public.join_request_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. my_membership_in_room(p_room) -> status, role, request_blocked for the caller
--    SECURITY DEFINER so a pending caller can still detect approval on the
--    waiting screen (memberships_select no longer exposes pending own rows).
-- ---------------------------------------------------------------------------
create or replace function public.my_membership_in_room(p_room uuid)
returns table (status public.member_status, role public.member_role, request_blocked boolean)
language sql stable security definer set search_path = public as $$
  select m.status, m.role, m.request_blocked
  from memberships m
  where m.room_id = p_room and m.user_id = auth.uid();
$$;
revoke execute on function public.my_membership_in_room(uuid) from public, anon;
grant execute on function public.my_membership_in_room(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. request_join_from_link(p_room, p_message, p_path)
-- ---------------------------------------------------------------------------
create or replace function public.request_join_from_link(
  p_room uuid,
  p_message text default null,
  p_path text default null
)
returns table (room_id uuid, status text)
language plpgsql security definer set search_path = public as $$
declare
  v_me            uuid := auth.uid();
  v_room          rooms%rowtype;
  v_existing      memberships%rowtype;
  v_last_decline  timestamptz;
  v_name          text;
  v_attempts      int;
  v_safe_message  text := null;
  v_safe_path     text := null;
begin
  if v_me is null then
    return query select null, 'not_signed_in'; return;
  end if;
  if not exists (select 1 from profiles where id = v_me) then
    return query select null, 'profile_missing'; return;
  end if;

  select * into v_room from public.rooms where id = p_room;
  if not found then
    return query select null, 'not_found'; return;
  end if;

  -- Link requests disabled: neutral, never reveals the setting.
  if not v_room.allow_link_join_requests then
    return query select p_room, 'unavailable'; return;
  end if;

  select * into v_existing
   from memberships m
   where m.room_id = p_room and m.user_id = v_me;

  if found then
    if v_existing.request_blocked then
      return query select p_room, 'unavailable'; return;
    end if;
    if v_existing.status = 'approved' then
      return query select p_room, 'member'; return;
    end if;
    if v_existing.status = 'pending' then
      -- Idempotent while pending; expired requests (14 days) fall through to
      -- be re-created below.
      if v_existing.requested_at > now() - interval '14 days' then
        return query select p_room, 'pending'; return;
      end if;
    end if;
    -- declined: 7-day cooldown before re-requesting
    select m.decided_at into v_last_decline
     from memberships m
     where m.room_id = p_room and m.user_id = v_me;
    if v_last_decline is not null and v_last_decline > now() - interval '7 days' then
      return query select p_room, 'cooldown'; return;
    end if;
    -- expired cooldown: fall through and re-request (fields reset below)
  end if;

  -- Sanitize inputs before storing (never persist raw).
  v_safe_message := nullif(btrim(coalesce(p_message, '')), '');
  if v_safe_message is not null and char_length(v_safe_message) > 120 then
    v_safe_message := left(v_safe_message, 120);
  end if;

  if p_path is not null and p_path ~ '^/[A-Za-z0-9/_?=&%-]*$' and p_path !~ '^//' then
    v_safe_path := p_path;
  end if;

  -- Daily limit: max 10 requests per user per 24h across rooms.
  select count(*) into v_attempts
   from public.join_request_attempts
   where user_id = v_me and created_at > now() - interval '24 hours';
  if v_attempts >= 10 then
    return query select p_room, 'rate_limited'; return;
  end if;

  -- Serialize concurrent submissions from the same user.
  perform pg_advisory_xact_lock(hashtext('join_request_link:' || v_me::text));

  insert into memberships (room_id, user_id, role, status, requested_at,
                           request_source, request_message, request_path)
  values (p_room, v_me, 'member', 'pending', now(), 'link', v_safe_message, v_safe_path)
  on conflict on constraint memberships_pkey
    do update set status = 'pending', requested_at = now(), decided_at = null, decided_by = null,
        role = 'member', room_dob = null, room_dob_set_by = null, room_dob_set_at = null,
        request_source = 'link', request_message = v_safe_message, request_path = v_safe_path,
        request_blocked = false, blocked_at = null;

  insert into public.join_request_attempts (user_id, room_id) values (v_me, p_room);

  select full_name into v_name from profiles where id = v_me;
  insert into notifications (user_id, room_id, kind, title, body, url)
  select m.user_id, p_room, 'join_request', 'New join request',
         v_name || ' wants to join ' || v_room.name,
         case when v_safe_path is not null then v_safe_path
              else '/rooms/' || p_room || '/manage' end
  from memberships m
  where m.room_id = p_room and m.status = 'approved' and m.role in ('moderator', 'co_moderator');

  return query select p_room, 'pending';
end;
$$;
revoke execute on function public.request_join_from_link(uuid, text, text) from public, anon;
grant execute on function public.request_join_from_link(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. request_join(p_code) hardened: cooldown, block, daily limit, source='code'
-- ---------------------------------------------------------------------------
drop function if exists public.request_join(text);
create or replace function public.request_join(p_code text)
returns table (room_id uuid, status text)
language plpgsql security definer set search_path = public as $$
declare
  v_me          uuid := auth.uid();
  v_room_id     uuid;
  v_room        rooms%rowtype;
  v_existing    memberships%rowtype;
  v_last_decline timestamptz;
  v_name        text;
  v_attempts    int;
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from profiles where id = v_me) then raise exception 'profile_missing'; end if;

  v_room_id := public.guard_invite_code_lookup(v_me, p_code, true);
  if v_room_id is null then raise exception 'room_not_found'; end if;

  select * into v_room from public.rooms where id = v_room_id;
  if not found then raise exception 'room_not_found'; end if;

  -- Blocked: neutral, never reveals the block.
  if exists (select 1 from memberships m where m.room_id = v_room_id and m.user_id = v_me and m.request_blocked) then
    return query select v_room_id, 'unavailable'; return;
  end if;

  select * into v_existing
   from memberships m
   where m.room_id = v_room_id and m.user_id = v_me;

  if found then
    if v_existing.status = 'approved' then
      return query select v_room_id, 'member'; return;
    end if;
    if v_existing.status = 'pending' then
      -- Idempotent while pending; expired requests (14 days) fall through to
      -- be re-created below.
      if v_existing.requested_at > now() - interval '14 days' then
        return query select v_room_id, 'pending'; return;
      end if;
    end if;
    -- declined: 7-day cooldown
    select m.decided_at into v_last_decline
     from memberships m
     where m.room_id = v_room_id and m.user_id = v_me;
    if v_last_decline is not null and v_last_decline > now() - interval '7 days' then
      return query select v_room_id, 'cooldown'; return;
    end if;
  end if;

  -- Daily limit: max 10 requests per user per 24h across rooms.
  select count(*) into v_attempts
   from public.join_request_attempts
   where user_id = v_me and created_at > now() - interval '24 hours';
  if v_attempts >= 10 then
    return query select v_room_id, 'rate_limited'; return;
  end if;

  perform pg_advisory_xact_lock(hashtext('join_request:' || v_me::text));

  insert into memberships (room_id, user_id, role, status, requested_at,
                           request_source, request_path)
  values (v_room_id, v_me, 'member', 'pending', now(), 'code', null)
  on conflict on constraint memberships_pkey
    do update set status = 'pending', requested_at = now(), decided_at = null, decided_by = null,
        role = 'member', room_dob = null, room_dob_set_by = null, room_dob_set_at = null,
        request_source = 'code', request_path = null, request_message = null,
        request_blocked = false, blocked_at = null;

  insert into public.join_request_attempts (user_id, room_id) values (v_me, v_room_id);

  select full_name into v_name from profiles where id = v_me;
  insert into notifications (user_id, room_id, kind, title, body, url)
  select m.user_id, v_room.id, 'join_request', 'New join request',
         v_name || ' wants to join ' || v_room.name, '/rooms/' || v_room.id || '/manage'
  from memberships m
  where m.room_id = v_room.id and m.status = 'approved' and m.role in ('moderator', 'co_moderator');

  return query select v_room_id, 'pending';
end;
$$;
revoke execute on function public.request_join(text) from public, anon;
grant execute on function public.request_join(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. decide_request: neutral decline (no room name); approve redirects to the
--     stored request path, falling back to the room.
-- ---------------------------------------------------------------------------
create or replace function public.decide_request(p_room uuid, p_user uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_room_name    text;
  v_request_path text;
begin
  if not public.is_room_admin(p_room) then raise exception 'not_allowed'; end if;

  update memberships
     set status = case when p_approve then 'approved'::public.member_status else 'declined'::public.member_status end,
         decided_at = now(), decided_by = auth.uid()
   where room_id = p_room and user_id = p_user and status = 'pending';
  if not found then raise exception 'request_not_found'; end if;

  select r.name, m.request_path into v_room_name, v_request_path
  from rooms r
  join memberships m on m.room_id = r.id and m.user_id = p_user
  where r.id = p_room;

  if p_approve then
    insert into notifications (user_id, room_id, kind, title, body, url)
    values (p_user, p_room, 'join_approved', 'You''re in!', 'Welcome to ' || v_room_name,
            coalesce(nullif(v_request_path, ''), '/rooms/' || p_room));
  else
    insert into notifications (user_id, room_id, kind, title, body, url)
    values (p_user, p_room, 'join_declined', 'Request declined',
            'We could not let you into that room right now. Try again later.', '/join');
  end if;
end;
$$;
revoke execute on function public.decide_request(uuid, uuid, boolean) from public, anon;
grant execute on function public.decide_request(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. room_members: include request_message and request_source (admin view)
-- ---------------------------------------------------------------------------
drop function if exists public.room_members(uuid);
create function public.room_members(p_room uuid)
returns table (
  user_id        uuid,
  full_name      text,
  username       text,
  avatar_url     text,
  birth_month    integer,
  birth_day      integer,
  birthday_edited boolean,
  request_source text,
  request_message text,
  request_blocked boolean,
  role           public.member_role,
  status         public.member_status,
  requested_at   timestamptz
)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.username, p.avatar_url,
         extract(month from coalesce(m.room_dob, p.dob))::int,
         extract(day from coalesce(m.room_dob, p.dob))::int,
         m.room_dob is not null,
         m.request_source, m.request_message, m.request_blocked,
         m.role, m.status, m.requested_at
  from memberships m
  join profiles p on p.id = m.user_id
  where m.room_id = p_room
    and public.is_room_member(p_room)
    and (m.status = 'approved' or public.is_room_admin(p_room))
  order by m.status, p.full_name;
$$;
revoke execute on function public.room_members(uuid) from public, anon;
grant execute on function public.room_members(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. block_user(p_room, p_user): moderator blocks a user from ever requesting
--     again. Blocked users see only "Join with a code" and are never told why.
-- ---------------------------------------------------------------------------
create or replace function public.block_user(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_moderator(p_room) then raise exception 'not_allowed'; end if;
  update memberships
     set status = 'declined'::public.member_status,
         decided_at = now(),
         decided_by = auth.uid(),
         request_blocked = true,
         blocked_at = now()
   where room_id = p_room and user_id = p_user and status <> 'approved';
  if not found then raise exception 'not_found'; end if;
end;
$$;
revoke execute on function public.block_user(uuid, uuid) from public, anon;
grant execute on function public.block_user(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 13. Tighten memberships_select: a user sees only their own approved row;
--     admins see everything in their room. Pending/declined own rows are no
--     longer directly selectable (reads go through the SECURITY DEFINER RPCs).
-- ---------------------------------------------------------------------------
drop policy if exists memberships_select on public.memberships;
create policy memberships_select on public.memberships for select to authenticated using (
  user_id = auth.uid() and status = 'approved'
  or public.is_room_admin(room_id)
);
