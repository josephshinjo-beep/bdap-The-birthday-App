-- bdap: room plate themes (default card + 12 illustrated banner templates)
-- and member_count in my_rooms_summary() for the room plate subtitle.

alter table public.rooms
  add column if not exists plate_theme text not null default 'default';

grant update (plate_theme) on public.rooms to authenticated;

drop function if exists public.my_rooms_summary();
create function public.my_rooms_summary()
returns table (
  id           uuid,
  name         text,
  my_role      public.member_role,
  my_status    public.member_status,
  pending_count integer,
  plate_theme  text,
  member_count integer
)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, m.role, m.status,
         case
           when m.status = 'approved' and m.role in ('moderator', 'co_moderator')
           then (select count(*)::int from memberships p
                 where p.room_id = r.id and p.status = 'pending')
           else 0
         end,
         r.plate_theme,
         case
           when m.status = 'approved'
           then (select count(*)::int from memberships a
                 where a.room_id = r.id and a.status = 'approved')
           else 0
         end
  from memberships m
  join rooms r on r.id = m.room_id
  where m.user_id = auth.uid() and m.status <> 'declined'
  order by r.created_at desc;
$$;
revoke execute on function public.my_rooms_summary() from public, anon;
grant execute on function public.my_rooms_summary() to authenticated;
