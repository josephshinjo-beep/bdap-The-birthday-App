-- bdap: emoji reactions on birthday wall wishes (Bday Wall).
-- Safe to run more than once.

create table if not exists public.wish_reactions (
  id          uuid primary key default gen_random_uuid(),
  wish_id     uuid not null references public.wishes (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  emoji       text not null check (emoji in ('❤️', '🎂', '🎉', '🔥')),
  created_at  timestamptz not null default now(),
  unique (wish_id, user_id, emoji)
);

-- FK indexes for fast lookups per wish and efficient delete cascades.
create index if not exists wish_reactions_wish_id_idx on public.wish_reactions (wish_id);
create index if not exists wish_reactions_user_id_idx on public.wish_reactions (user_id);

alter table public.wish_reactions enable row level security;

-- Revoke default anon/public grants (matches 20261218000000_revoke_anon_grants.sql).
revoke all on table public.wish_reactions from public, anon;
grant select, insert, delete on table public.wish_reactions to authenticated;
grant all on table public.wish_reactions to service_role;

-- Mirror wishes access rules: approved members of the wish's room only,
-- respecting pre-birthday secrecy and private wishes.
drop policy if exists wish_reactions_select on public.wish_reactions;
create policy wish_reactions_select on public.wish_reactions
  for select to authenticated
  using (
    exists (
      select 1
      from public.wishes w
      join public.celebrations c on c.id = w.celebration_id
      where w.id = wish_reactions.wish_id
        and public.is_room_member(c.room_id)
        and not (c.birthday_user_id = (select auth.uid()) and public.today_ist() < c.celebration_date)
        and (c.birthday_user_id = (select auth.uid()) or not w.is_private or w.author_id = (select auth.uid()))
    )
  );

drop policy if exists wish_reactions_insert on public.wish_reactions;
create policy wish_reactions_insert on public.wish_reactions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.wishes w
      join public.celebrations c on c.id = w.celebration_id
      where w.id = wish_reactions.wish_id
        and public.is_room_member(c.room_id)
        and not (c.birthday_user_id = (select auth.uid()) and public.today_ist() < c.celebration_date)
        and (c.birthday_user_id = (select auth.uid()) or not w.is_private or w.author_id = (select auth.uid()))
    )
  );

drop policy if exists wish_reactions_delete on public.wish_reactions;
create policy wish_reactions_delete on public.wish_reactions
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.wishes w
      join public.celebrations c on c.id = w.celebration_id
      where w.id = wish_reactions.wish_id
        and public.is_room_member(c.room_id)
    )
  );
