-- Include the birthday person's avatar_url in room_past_walls() so the past
-- wishes calendar can show their avatar icon directly on their birthday date.
-- Must drop first because the RETURNS TABLE signature changes.

drop function if exists public.room_past_walls(uuid);

create function public.room_past_walls(p_room uuid)
returns table (
  celebration_id uuid,
  room_id uuid,
  birthday_user_id uuid,
  birthday_name text,
  avatar_url text,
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
    p.avatar_url,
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
