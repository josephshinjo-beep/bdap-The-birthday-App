-- Past wishes calendar:
-- 1. Remove the 30-day cutoff from my_birthday_walls() so users can always
--    revisit their own past birthday walls (up to 1.5 years with photos,
--    written wishes kept indefinitely). Still enforces current membership and
--    pre-birthday secrecy (<= today_ist()).
-- 2. Add room_past_walls(p_room) so approved room members can browse past
--    birthday walls in their room via a calendar. Uses the existing
--    celebrations_room_idx (room_id, celebration_date) index.

create or replace function public.my_birthday_walls()
returns table (celebration_id uuid, room_id uuid, room_name text, celebration_date date, wish_count integer)
language sql stable security definer set search_path = public as $$
  select c.id, c.room_id, r.name, c.celebration_date,
         (select count(*)::int from wishes w where w.celebration_id = c.id)
  from celebrations c join rooms r on r.id = c.room_id
  where c.birthday_user_id = auth.uid()
    and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
    and c.celebration_date <= public.today_ist()
  order by c.celebration_date desc;
$$;
revoke execute on function public.my_birthday_walls() from public, anon;
grant execute on function public.my_birthday_walls() to authenticated;

create or replace function public.room_past_walls(p_room uuid)
returns table (
  celebration_id uuid,
  room_id uuid,
  birthday_user_id uuid,
  birthday_name text,
  celebration_date date,
  wish_count integer,
  is_me boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_room_member(p_room) then
    raise exception 'not_allowed';
  end if;

  return query
  select
    c.id,
    c.room_id,
    c.birthday_user_id,
    p.full_name,
    c.celebration_date,
    (select count(*)::int from wishes w where w.celebration_id = c.id) as wish_count,
    (c.birthday_user_id = auth.uid()) as is_me
  from celebrations c
  join profiles p on p.id = c.birthday_user_id
  where c.room_id = p_room
    and c.celebration_date <= public.today_ist()
    and public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
    and exists (select 1 from wishes w where w.celebration_id = c.id)
  order by c.celebration_date desc, p.full_name asc;
end;
$$;
revoke execute on function public.room_past_walls(uuid) from public, anon;
grant execute on function public.room_past_walls(uuid) to authenticated;
