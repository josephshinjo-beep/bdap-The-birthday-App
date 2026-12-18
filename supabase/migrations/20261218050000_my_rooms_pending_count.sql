-- bdap: dashboard room cards show pending join requests waiting on admins.
-- my_rooms_summary gains pending_count (0 for non-admins). The client also
-- counts directly via memberships RLS, so the badge works before this runs;
-- this just makes it one query. Safe to run more than once.

drop function if exists public.my_rooms_summary();
create function public.my_rooms_summary()
returns table (id uuid, name text, my_role public.member_role, my_status public.member_status, pending_count integer)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, m.role, m.status,
         case
           when m.status = 'approved' and m.role in ('moderator', 'co_moderator')
           then (select count(*)::int from memberships p
                 where p.room_id = r.id and p.status = 'pending')
           else 0
         end
  from memberships m
  join rooms r on r.id = m.room_id
  where m.user_id = auth.uid() and m.status <> 'declined'
  order by r.created_at desc;
$$;
revoke execute on function public.my_rooms_summary() from public, anon;
grant execute on function public.my_rooms_summary() to authenticated;
