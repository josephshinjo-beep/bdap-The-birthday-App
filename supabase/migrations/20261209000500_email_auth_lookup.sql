-- bdap: check whether an email already has a verified password account.
-- Server-only (service_role): never exposed to anon or authenticated callers.
-- Safe to run more than once.

create or replace function public.email_auth_status(p_email text)
returns table (
  user_exists boolean,
  email_confirmed boolean,
  has_password boolean
)
language sql stable security definer set search_path = public, auth as $$
  select
    true,
    u.email_confirmed_at is not null,
    coalesce(u.encrypted_password, '') <> ''
  from auth.users u
  where lower(u.email) = lower(btrim(p_email))
    and u.deleted_at is null
  limit 1;
$$;

revoke execute on function public.email_auth_status(text) from public, anon, authenticated;
grant execute on function public.email_auth_status(text) to service_role;
