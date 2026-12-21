-- Clearer text-Instant error. Photo Instants (image_url not null, caption
-- allowed) are governed only by the photo quota and never hit this rule.
-- Safe to run more than once.

create or replace function public.add_wish(p_celebration uuid, p_message text, p_private boolean, p_color text, p_image_url text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_cel celebrations%rowtype;
  v_id uuid;
  v_msg text := btrim(coalesce(p_message, ''));
  v_color text := coalesce(p_color, 'sun');
  v_image_url text := nullif(btrim(coalesce(p_image_url, '')), '');
  v_remaining integer;
begin
  select * into v_cel from celebrations where id = p_celebration;
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_member(v_cel.room_id) then
    raise exception 'not_found';
  end if;
  -- Serialize quota check + insert per wall so parallel uploads cannot
  -- both pass the same last slot.
  perform pg_advisory_xact_lock(hashtext('instant-quota:' || p_celebration::text));
  if v_image_url is not null then
    select remaining into v_remaining
      from public.instant_image_quota(p_celebration, auth.uid());
    if coalesce(v_remaining, 0) <= 0 then
      raise exception 'invalid_input: photo limit reached for this Instant wall';
    end if;
  elsif (select count(*) from wishes
          where celebration_id = p_celebration and author_id = auth.uid()
            and image_url is null) >= 1 then
    raise exception 'invalid_input: you already left a text Instant. Add a photo to post another, or delete your note first.';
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
