-- bdap: nudge admins to add an extra UPI ID once a room passes 20 approved
-- members while still collecting through a single UPI ID (many payments to
-- one personal ID can be rejected / hit limits; the existing rotation then
-- spreads payers across accounts). Also stops keeping QR images in the
-- database: QRs are generated on the fly from the UPI ID, so stored QR URLs
-- are cleared here and the client no longer uploads QR images.
-- Rules mirror src/lib/upi-capacity.ts. Safe to run more than once.

-- One row per room that has been alerted, so joins don't spam admins:
-- re-notify only after 7 days, or once 10 more members have joined.
create table if not exists public.room_upi_capacity_alerts (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  last_notified_at timestamptz not null default now(),
  last_member_count integer not null
);
alter table public.room_upi_capacity_alerts enable row level security;
-- No policies: only the definer functions below touch this table.
revoke all on table public.room_upi_capacity_alerts from public, anon, authenticated;

-- Insert the admin notification if the room qualifies and dedupe allows.
-- Reuses kind 'upi_full' with celebration_id null (the celebration variant
-- always carries a celebration id), so no enum change is needed. Inserting
-- into notifications also queues the push via notifications_push_dispatch.
create or replace function public.maybe_notify_upi_capacity(p_room uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_members integer;
  v_upis integer;
  v_room_name text;
  v_last_at timestamptz;
  v_last_count integer;
begin
  select name into v_room_name from rooms where id = p_room;
  if v_room_name is null then
    return false;
  end if;

  select count(*) into v_members
  from memberships where room_id = p_room and status = 'approved';
  select count(*) into v_upis
  from room_upi_accounts where room_id = p_room and active;

  if v_members <= 20 or v_upis <> 1 then
    return false;
  end if;

  select last_notified_at, last_member_count into v_last_at, v_last_count
  from room_upi_capacity_alerts where room_id = p_room;

  if v_last_at is not null
     and v_last_at > now() - interval '7 days'
     and v_members < v_last_count + 10 then
    return false;
  end if;

  insert into room_upi_capacity_alerts (room_id, last_notified_at, last_member_count)
  values (p_room, now(), v_members)
  on conflict (room_id) do update
    set last_notified_at = excluded.last_notified_at,
        last_member_count = excluded.last_member_count;

  insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
  select m.user_id, p_room, null, 'upi_full',
         'Add an extra UPI ID',
         v_room_name || ' has ' || v_members || ' members but only one UPI ID. '
           || 'Many payments to a single UPI ID can get rejected or hit limits — '
           || 'add another UPI ID so payments are spread out.',
         '/rooms/' || p_room || '/manage/extras#upis',
         true
  from memberships m
  where m.room_id = p_room
    and m.status = 'approved'
    and m.role in ('moderator', 'co_moderator');

  return true;
end;
$$;
revoke execute on function public.maybe_notify_upi_capacity(uuid) from public, anon, authenticated;

-- Admin-facing check, called when an admin opens the room so rooms that
-- already passed 20 members before this feature still get the alert.
create or replace function public.check_upi_capacity_alert(p_room uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from memberships
    where room_id = p_room and user_id = auth.uid()
      and status = 'approved' and role in ('moderator', 'co_moderator')
  ) then
    return false;
  end if;
  return public.maybe_notify_upi_capacity(p_room);
end;
$$;
revoke execute on function public.check_upi_capacity_alert(uuid) from public, anon;
grant execute on function public.check_upi_capacity_alert(uuid) to authenticated;

-- Fire the moment an approval takes the room past 20 members.
create or replace function public.on_membership_approved_upi_capacity()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    perform public.maybe_notify_upi_capacity(new.room_id);
  end if;
  return new;
end;
$$;
revoke execute on function public.on_membership_approved_upi_capacity() from public, anon, authenticated;

drop trigger if exists memberships_upi_capacity_alert on public.memberships;
create trigger memberships_upi_capacity_alert
  after insert or update of status on public.memberships
  for each row execute function public.on_membership_approved_upi_capacity();

-- Also fire if the room drops back to a single active UPI ID (one paused or
-- deleted) while it already has more than 20 members.
create or replace function public.on_upi_accounts_changed_capacity()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.maybe_notify_upi_capacity(coalesce(new.room_id, old.room_id));
  return coalesce(new, old);
end;
$$;
revoke execute on function public.on_upi_accounts_changed_capacity() from public, anon, authenticated;

drop trigger if exists room_upi_accounts_capacity_alert on public.room_upi_accounts;
create trigger room_upi_accounts_capacity_alert
  after update of active or delete on public.room_upi_accounts
  for each row execute function public.on_upi_accounts_changed_capacity();

-- QR images are generated from the UPI ID on the fly; nothing needs the
-- stored image any more. Clear the URLs (the orphan sweep in the reminder
-- job removes the now-unreferenced files from the upi-qr bucket).
update public.room_upi_accounts set qr_image_url = null where qr_image_url is not null;
