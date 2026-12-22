-- bdap: birthdays of members who left a room must not keep showing, and
-- row level security must be on for every table in the public schema.
-- Safe to run more than once.

-- 1. Departed members -------------------------------------------------------
-- Leave/remove delete the membership row and the existing AFTER DELETE
-- trigger cleans future celebrations. Cover the other path too: a status
-- change away from 'approved' (declined/pending) must clean up the same way,
-- and unread notifications about a departed member's future birthday must
-- go even when the celebration itself is kept for confirmed-payment history.

create or replace function public.cleanup_departed_celebrations(p_room uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  -- Unread heads-ups about this person's future birthday in this room.
  delete from notifications n
  using celebrations c
  where n.celebration_id = c.id
    and c.room_id = p_room
    and c.birthday_user_id = p_user
    and c.celebration_date >= public.today_ist()
    and c.status <> 'done'
    and n.read_at is null;

  -- Future celebrations, unless money was already confirmed (history stays).
  delete from celebrations c
  where c.room_id = p_room
    and c.birthday_user_id = p_user
    and c.celebration_date >= public.today_ist()
    and c.status <> 'done'
    and not exists (
      select 1 from contributions x
      where x.celebration_id = c.id and x.marked_paid_at is not null
    );
end;
$$;
revoke execute on function public.cleanup_departed_celebrations(uuid, uuid) from public, anon, authenticated;

create or replace function public.cleanup_celebrations_on_membership_delete()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.cleanup_departed_celebrations(old.room_id, old.user_id);
  return old;
end;
$$;
revoke execute on function public.cleanup_celebrations_on_membership_delete() from public, anon, authenticated;

create or replace function public.cleanup_celebrations_on_membership_status()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'approved' and new.status <> 'approved' then
    perform public.cleanup_departed_celebrations(new.room_id, new.user_id);
  end if;
  return new;
end;
$$;
revoke execute on function public.cleanup_celebrations_on_membership_status() from public, anon, authenticated;

drop trigger if exists memberships_cleanup_celebrations_status on public.memberships;
create trigger memberships_cleanup_celebrations_status
  after update of status on public.memberships
  for each row execute function public.cleanup_celebrations_on_membership_status();

-- One-time sweep of anything already orphaned: future celebrations whose
-- birthday person is not a current approved member (confirmed-payment
-- history and past celebrations are preserved), plus their unread
-- notifications.
delete from notifications n
using celebrations c
where n.celebration_id = c.id
  and c.celebration_date >= public.today_ist()
  and c.status <> 'done'
  and n.read_at is null
  and not public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id);

delete from celebrations c
where c.celebration_date >= public.today_ist()
  and c.status <> 'done'
  and not public.celebration_birthday_is_current_member(c.room_id, c.birthday_user_id)
  and not exists (
    select 1 from contributions x
    where x.celebration_id = c.id and x.marked_paid_at is not null
  );

-- 2. RLS on every public table ---------------------------------------------
-- Audit 2026-12-22: all 22 existing public tables already had RLS enabled
-- (server-only tables intentionally have no policies, so anon/authenticated
-- are denied and only service_role / SECURITY DEFINER functions reach them).
-- This loop keeps that guarantee for any table added since, without touching
-- existing policies or grants.
do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
  loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;
end;
$$;
