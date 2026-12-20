-- Member profile banners.
--
-- A banner only exists for accounts the owner enables by hand in the database.
-- To enable one account, set its template, e.g.:
--   update public.profiles set banner_theme = 'maple'
--    where username = 'your_username';   -- or: where id = '<user uuid>'
-- Templates: 'maple' | 'sakura' | 'ginkgo'. Clear it (null) to remove it.
-- The selected user then picks/switches the template in Edit profile; nobody
-- else sees the picker.
alter table public.profiles
  add column if not exists banner_theme text
  check (banner_theme in ('maple', 'sakura', 'ginkgo'));

comment on column public.profiles.banner_theme is
  'Profile banner template for hand-enabled accounts: maple | sakura | ginkgo | null.';

-- room_members: include banner_theme so member lists can show the banner icon.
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
  banner_theme   text,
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
         p.banner_theme,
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
