-- bdap: revoke all anonymous (anon) table and RPC grants.
--
-- Tables added after 20261126000000_grants.sql (wishes, polls, poll_options,
-- poll_votes, expenses, expense_payments) received default anon privileges, and
-- several RPCs lacked explicit REVOKE EXECUTE ... FROM PUBLIC, anon.
--
-- Every route in the app (including /rooms/[id]/wall/[celebrationId]) requires
-- login (AuthGate + is_room_member()), so NO public/anon RPCs or table grants
-- remain. Zero anon grants = zero unauthenticated PostgREST surface.
-- Safe to run more than once.

-- 1. Tables: revoke all anon privileges (and default PUBLIC privileges).
revoke all on table
  public.wishes,
  public.polls,
  public.poll_options,
  public.poll_votes,
  public.expenses,
  public.expense_payments
from public, anon;

revoke all on all tables in schema public from anon;

-- 2. Functions / RPCs: revoke EXECUTE from PUBLIC and anon everywhere login is
--    required (every function in public), and grant explicitly to the caller
--    roles that actually need them.

-- Trigger functions (invoked by Postgres internals, never via RPC):
revoke execute on function public.clear_rejection_on_claim() from public, anon, authenticated;
revoke execute on function public.lock_profile_dob() from public, anon, authenticated;

-- Date helper (used inside SQL policies/RPCs; safe for authenticated):
revoke execute on function public.today_ist() from public, anon;
grant execute on function public.today_ist() to authenticated, service_role;

-- Authenticated app RPCs & helpers (each enforces auth.uid() / membership / role):
revoke execute on function
  public.can_view_celebration(uuid),
  public.celebration_split(uuid),
  public.close_expense(uuid),
  public.close_poll(uuid),
  public.decide_expense(uuid, boolean),
  public.delete_expense(uuid),
  public.delete_poll(uuid),
  public.delete_room(uuid),
  public.delete_wish(uuid),
  public.ensure_room_celebrations(uuid),
  public.is_room_rep(uuid),
  public.mark_expense_paid(uuid, boolean, integer),
  public.move_wish(uuid, real, real),
  public.my_birthday_walls(),
  public.poll_view(uuid),
  public.record_celebration_payment(uuid, uuid, boolean, integer),
  public.record_expense_payment(uuid, uuid, boolean, integer),
  public.request_expense(uuid, text, text, integer, uuid, date),
  public.room_member_count(uuid),
  public.room_upi_choices(uuid),
  public.set_celebration_decision(uuid, public.celebration_decision),
  public.set_celebration_details(uuid, text, integer, text),
  public.vote_poll(uuid, uuid),
  public.wall_info(uuid)
from public, anon;

grant execute on function
  public.can_view_celebration(uuid),
  public.celebration_split(uuid),
  public.close_expense(uuid),
  public.close_poll(uuid),
  public.decide_expense(uuid, boolean),
  public.delete_expense(uuid),
  public.delete_poll(uuid),
  public.delete_room(uuid),
  public.delete_wish(uuid),
  public.ensure_room_celebrations(uuid),
  public.is_room_rep(uuid),
  public.mark_expense_paid(uuid, boolean, integer),
  public.move_wish(uuid, real, real),
  public.my_birthday_walls(),
  public.poll_view(uuid),
  public.record_celebration_payment(uuid, uuid, boolean, integer),
  public.record_expense_payment(uuid, uuid, boolean, integer),
  public.request_expense(uuid, text, text, integer, uuid, date),
  public.room_member_count(uuid),
  public.room_upi_choices(uuid),
  public.set_celebration_decision(uuid, public.celebration_decision),
  public.set_celebration_details(uuid, text, integer, text),
  public.vote_poll(uuid, uuid),
  public.wall_info(uuid)
to authenticated;
