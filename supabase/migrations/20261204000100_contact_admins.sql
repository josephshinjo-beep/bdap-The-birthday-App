-- bdap: "Contact admin" on a payment that wasn't received.
--
-- Run after 20261204000000_payment_help_kind.sql. Safe to run more than once.
-- Sends the room's moderators a priority notification about the caller's payment for a
-- birthday (p_celebration) or a class split (p_expense). Never the birthday person.
-- At most once every 10 minutes per person and payment. Returns the moderators'
-- first names so the screen can say who was told. No contact details are shared.

create or replace function public.contact_admins_about_payment(p_celebration uuid default null, p_expense uuid default null)
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_room   uuid;
  v_bday   uuid;
  v_what   text;
  v_url    text;
  v_amount integer;
  v_name   text;
  v_names  text[];
begin
  if (p_celebration is null) = (p_expense is null) then raise exception 'invalid_input'; end if;

  if p_celebration is not null then
    select c.room_id, c.birthday_user_id, split_part(p.full_name, ' ', 1) || '''s birthday'
      into v_room, v_bday, v_what
      from celebrations c join profiles p on p.id = c.birthday_user_id
     where c.id = p_celebration;
    if not found or v_bday = auth.uid() then raise exception 'not_found'; end if;
    select amount into v_amount from contributions where celebration_id = p_celebration and user_id = auth.uid();
    v_url := '/rooms/' || v_room || '/surprise/' || p_celebration;
  else
    select e.room_id, e.title into v_room, v_what from expenses e where e.id = p_expense;
    if not found then raise exception 'not_found'; end if;
    select amount into v_amount from expense_payments where expense_id = p_expense and user_id = auth.uid();
    v_url := '/rooms/' || v_room || '/manage?tab=expenses';
  end if;
  if not public.is_room_member(v_room) then raise exception 'not_found'; end if;

  select coalesce(array_agg(split_part(p.full_name, ' ', 1) order by m.role, p.full_name), '{}')
    into v_names
    from memberships m join profiles p on p.id = m.user_id
   where m.room_id = v_room and m.status = 'approved' and m.role in ('moderator', 'co_moderator')
     and m.user_id <> auth.uid() and m.user_id is distinct from v_bday;

  -- Already asked in the last 10 minutes: don't notify again, just say who knows.
  select full_name into v_name from profiles where id = auth.uid();
  if exists (
    select 1 from notifications n
     where n.kind = 'payment_help' and n.room_id = v_room and n.created_at > now() - interval '10 minutes'
       and n.body like split_part(v_name, ' ', 1) || ' %' and n.url = v_url
  ) then
    return v_names;
  end if;

  insert into notifications (user_id, room_id, celebration_id, kind, title, body, url, priority)
  select m.user_id, v_room, p_celebration, 'payment_help', 'Payment help needed',
         split_part(v_name, ' ', 1) || ' says their ' || coalesce('₹' || v_amount || ' ', '') || 'payment for ' || v_what
           || ' was marked not received. Please check with them.',
         v_url, true
    from memberships m
   where m.room_id = v_room and m.status = 'approved' and m.role in ('moderator', 'co_moderator')
     and m.user_id <> auth.uid() and m.user_id is distinct from v_bday;

  return v_names;
end;
$$;
revoke execute on function public.contact_admins_about_payment(uuid, uuid) from public, anon;
grant execute on function public.contact_admins_about_payment(uuid, uuid) to authenticated;
