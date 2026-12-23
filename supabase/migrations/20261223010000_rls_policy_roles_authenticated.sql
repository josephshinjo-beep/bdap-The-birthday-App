-- Tighten RLS policy roles: public -> authenticated (2026-12-23 audit).
--
-- Several policies were created without TO <role>, so Postgres defaulted
-- them to the public role (applies to anon + authenticated). Every one of
-- them is gated by auth.uid() / is_room_member() / is_room_admin(), so
-- anonymous callers could never pass, and anon holds no table grants at
-- all. Restricting the policies to authenticated is defense in depth and
-- makes the dashboard read correctly. No behavior change for signed-in
-- users or the service role.
--
-- Also revoke TRUNCATE / REFERENCES / TRIGGER from anon and authenticated
-- on every public table: PostgREST never needs them, and TRUNCATE is not
-- subject to RLS, so the grant should not exist outside service_role.

alter policy rooms_admin_update on public.rooms to authenticated;
alter policy celebrations_select on public.celebrations to authenticated;
alter policy contributions_self_select on public.contributions to authenticated;
alter policy notifications_self_select on public.notifications to authenticated;
alter policy notifications_self_update on public.notifications to authenticated;
alter policy profiles_self_insert on public.profiles to authenticated;
alter policy profiles_self_select on public.profiles to authenticated;
alter policy profiles_self_update on public.profiles to authenticated;
alter policy push_self_all on public.push_subscriptions to authenticated;
alter policy upi_admin_all on public.room_upi_accounts to authenticated;

do $$
declare
  r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format(
      'revoke truncate, references, trigger on public.%I from anon, authenticated',
      r.tablename
    );
  end loop;
end $$;
