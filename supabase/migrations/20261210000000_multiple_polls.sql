-- More than one vote per birthday.
--
-- Before this, a unique index allowed only one question per celebration. Admins
-- can now ask a few (cake flavour, gift, timing…) without a second birthday.
-- Existing polls are untouched.
--
-- Run after 20261209000600_avatars_and_pw_rate_limit.sql. Safe to run more than once.

drop index if exists public.polls_one_per_celebration;
create index if not exists polls_celebration_idx on public.polls (celebration_id, created_at) where celebration_id is not null;

-- One row per option across every question of the celebration, so the client can
-- group them into separate votes in one round trip. Same columns as poll_view(),
-- plus created_at to keep questions in the order they were asked.
create or replace function public.polls_view(p_celebration uuid)
returns table (poll_id uuid, question text, status text, winner_option_id uuid,
               option_id uuid, label text, price integer, sort_order integer,
               votes integer, my_vote uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_view_celebration(p_celebration) then raise exception 'not_found'; end if;
  return query
  select p.id, p.question, p.status, p.winner_option_id, o.id, o.label, o.price, o.sort_order,
         (select count(*)::int from poll_votes v where v.option_id = o.id),
         (select v.option_id from poll_votes v where v.poll_id = p.id and v.user_id = auth.uid()),
         p.created_at
  from polls p join poll_options o on o.poll_id = p.id
  where p.celebration_id = p_celebration
  order by p.created_at, o.sort_order;
end;
$$;

revoke execute on function public.polls_view(uuid) from public, anon;
grant execute on function public.polls_view(uuid) to authenticated;
