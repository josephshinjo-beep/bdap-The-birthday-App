-- Track PWA install + last activity for admin monitoring.
alter table public.profiles
  add column if not exists pwa_installed_at timestamptz,
  add column if not exists pwa_last_seen_at timestamptz,
  add column if not exists last_active_at timestamptz;

create or replace function public.record_client_activity(p_standalone boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  update public.profiles
  set last_active_at = now(),
      pwa_installed_at = case when p_standalone then coalesce(pwa_installed_at, now()) else pwa_installed_at end,
      pwa_last_seen_at = case when p_standalone then now() else pwa_last_seen_at end
  where id = auth.uid() and deleted_at is null;
end;
$$;

revoke all on function public.record_client_activity(boolean) from public, anon;
grant execute on function public.record_client_activity(boolean) to authenticated;
