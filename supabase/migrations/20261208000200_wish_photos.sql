-- bdap: photos and stickers on birthday-wall notes.
-- Images are compressed in the browser before upload, stored in the public
-- "wish-media" bucket (unguessable paths), and swept away once the birthday is
-- over by /api/cron/reminders (see src/lib/wish-media.ts). Safe to run twice.

alter table public.wishes add column if not exists image_url text;

-- A note needs a few words or a picture (or both).
alter table public.wishes drop constraint if exists wishes_message_check;
alter table public.wishes drop constraint if exists wishes_message_or_image_check;
alter table public.wishes add constraint wishes_message_or_image_check
  check (char_length(btrim(message)) <= 500 and (image_url is not null or char_length(btrim(message)) >= 1));

-- New signature carries the uploaded picture. The birthday person still can't post.
drop function if exists public.add_wish(uuid, text, boolean, text);
create or replace function public.add_wish(p_celebration uuid, p_message text, p_private boolean, p_color text, p_image_url text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_id uuid;
begin
  select * into v_cel from celebrations where id = p_celebration;
  -- Any birthday can get wishes (celebrated or wish only), never from the birthday person.
  if not found or v_cel.birthday_user_id = auth.uid() or not public.is_room_member(v_cel.room_id) then
    raise exception 'not_found';
  end if;
  if (select count(*) from wishes where celebration_id = p_celebration and author_id = auth.uid()) >= 5 then
    raise exception 'invalid_input: up to 5 notes each';
  end if;
  if coalesce(btrim(p_message), '') = '' and p_image_url is null then
    raise exception 'invalid_input: write something or add a photo';
  end if;
  insert into wishes (celebration_id, author_id, message, is_private, color, x, y, rotation, image_url)
  values (p_celebration, auth.uid(), left(btrim(coalesce(p_message, '')), 500),
          coalesce(p_private, false), coalesce(p_color, 'sun'),
          4 + random() * 70, 4 + random() * 72, -6 + random() * 12, p_image_url)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_wish(uuid, text, boolean, text, text) from public, anon;
grant execute on function public.add_wish(uuid, text, boolean, text, text) to authenticated;

-- Return the picture too (drop is needed because the OUT row type changes).
drop function if exists public.wall_wishes(uuid);
create or replace function public.wall_wishes(p_celebration uuid)
returns table (id uuid, author_id uuid, author_name text, message text, is_private boolean, color text,
               x real, y real, rotation real, created_at timestamptz, image_url text)
language plpgsql stable security definer set search_path = public as $$
declare v_cel celebrations%rowtype; v_me boolean;
begin
  select * into v_cel from celebrations where celebrations.id = p_celebration;
  if not found or not public.is_room_member(v_cel.room_id) then raise exception 'not_found'; end if;
  v_me := v_cel.birthday_user_id = auth.uid();
  if v_me and public.today_ist() < v_cel.celebration_date then raise exception 'not_found'; end if;
  return query
  select w.id, w.author_id, p.full_name, w.message, w.is_private, w.color, w.x, w.y, w.rotation, w.created_at, w.image_url
  from wishes w join profiles p on p.id = w.author_id
  where w.celebration_id = p_celebration
    and (v_me or not w.is_private or w.author_id = auth.uid())
  order by w.created_at;
end;
$$;
revoke execute on function public.wall_wishes(uuid) from public, anon;
grant execute on function public.wall_wishes(uuid) to authenticated;

-- Storage: uploads live in a folder named after the uploader, so only they can
-- add or remove their own files. The service role sweeps expired ones.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wish-media', 'wish-media', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists wish_media_insert on storage.objects;
create policy wish_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'wish-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists wish_media_delete on storage.objects;
create policy wish_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'wish-media' and (storage.foldername(name))[1] = auth.uid()::text);
