-- bdap: the "Remind unpaid" button asks the database how many people it will tell.
--
-- The screen used to work that number out itself (members − paid − yourself),
-- which drifts from what remind_expense_unpaid() actually does: it walks approved
-- memberships and skips anyone with a confirmed payment (and the caller). Undoing
-- a confirmation, or a payer leaving the room, could leave the two disagreeing.
-- room_expenses now returns that same number, so the button and the reminder can
-- never show different counts.
--
-- Safe to run more than once. Run after 20261209000100_payment_undo_notice.sql.

drop function if exists public.room_expenses(uuid);
create function public.room_expenses(p_room uuid)
returns table (
  id uuid, title text, purpose text, total_amount integer, split_amount integer,
  upi_account_id uuid, upi_id text, payee_name text, qr_image_url text,
  due_date date, status text, created_by uuid, created_by_name text,
  paid_count integer, eligible_count integer, collected integer,
  my_paid_at timestamptz, my_amount integer, my_claimed_at timestamptz, my_rejected_at timestamptz,
  unpaid_count integer
)
language plpgsql stable security definer set search_path = public as $$
declare v_rep boolean := public.is_room_rep(p_room);
begin
  if not public.is_room_member(p_room) then raise exception 'not_allowed'; end if;
  return query
  select e.id, e.title, e.purpose, e.total_amount, e.split_amount,
         a.id, a.upi_id, a.payee_name, a.qr_image_url,
         e.due_date, e.status, e.created_by, cp.full_name,
         (select count(*)::int from expense_payments x where x.expense_id = e.id and x.paid_at is not null),
         public.room_member_count(p_room),
         (select coalesce(sum(coalesce(x.amount, e.split_amount, 0)), 0)::int from expense_payments x where x.expense_id = e.id and x.paid_at is not null),
         mine.paid_at, mine.amount, mine.claimed_at, mine.rejected_at,
         -- Exactly who remind_expense_unpaid() would notify.
         (select count(*)::int
            from memberships m
            left join expense_payments x on x.expense_id = e.id and x.user_id = m.user_id
           where m.room_id = p_room and m.status = 'approved'
             and m.user_id <> auth.uid() and x.paid_at is null)
  from expenses e
  left join room_upi_accounts a on a.id = e.upi_account_id
  left join profiles cp on cp.id = e.created_by
  left join expense_payments mine on mine.expense_id = e.id and mine.user_id = auth.uid()
  where e.room_id = p_room
    and (e.status in ('approved', 'closed') or v_rep)
  order by (e.status = 'requested') desc, e.created_at desc;
end;
$$;

revoke execute on function public.room_expenses(uuid) from public, anon;
grant execute on function public.room_expenses(uuid) to authenticated;
