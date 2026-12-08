-- bdap: an admin raises a reminder for a class split. Only people who haven't paid
-- (no confirmed payment yet) are notified, and never the admin who pressed the button.
-- The notification is inserted like any other, so the push trigger in
-- 20261129000000_push_all_notifications.sql delivers it. Returns how many people were
-- told so the screen can confirm it. Safe to run more than once.

create or replace function public.remind_expense_unpaid(p_expense uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_exp   expenses%rowtype;
  v_count integer;
begin
  select * into v_exp from expenses where id = p_expense;
  if not found or v_exp.status <> 'approved' or not public.is_room_admin(v_exp.room_id) then
    raise exception 'not_allowed';
  end if;

  insert into notifications (user_id, room_id, kind, title, body, url, priority)
  select m.user_id, v_exp.room_id, 'expense_reminder',
         'Reminder: ' || v_exp.title,
         'Your ₹' || coalesce(v_exp.split_amount, v_exp.total_amount) || ' share is still pending'
           || coalesce(' · due ' || to_char(v_exp.due_date, 'DD Mon'), '') || '. Tap to pay.',
         '/rooms/' || v_exp.room_id || '?tab=expenses', true
  from memberships m
  left join expense_payments x on x.expense_id = p_expense and x.user_id = m.user_id
  where m.room_id = v_exp.room_id and m.status = 'approved'
    and m.user_id <> auth.uid()
    and x.paid_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.remind_expense_unpaid(uuid) from public, anon;
grant execute on function public.remind_expense_unpaid(uuid) to authenticated;
