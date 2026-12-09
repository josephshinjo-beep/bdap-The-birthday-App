-- bdap: profile avatars storage bucket + durable per-user password-change rate limit.
-- Safe to run more than once.

-- 1. Storage bucket for user-uploaded profile pictures (compressed client-side before upload).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 2. Durable per-user rate limiting for logged-in password changes.
create table if not exists public.password_change_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists password_change_events_user_created_idx
  on public.password_change_events (user_id, created_at desc);

alter table public.password_change_events enable row level security;

revoke all on table public.password_change_events from public, anon, authenticated;
grant all on table public.password_change_events to service_role;

create or replace function public.consume_password_change_attempt(
  p_user_id uuid,
  p_window_seconds int default 900,
  p_max_attempts int default 5
)
returns table (
  allowed boolean,
  retry_after_seconds int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_cutoff timestamptz;
  v_count int;
  v_oldest timestamptz;
  v_retry int;
begin
  if p_user_id is null then
    return query select false, p_window_seconds;
    return;
  end if;

  -- Serialize concurrent attempts from the same user across serverless workers.
  perform pg_advisory_xact_lock(hashtext('pw_limit:' || p_user_id::text));

  v_cutoff := v_now - make_interval(secs => greatest(1, p_window_seconds));

  delete from public.password_change_events
   where user_id = p_user_id
     and created_at < v_cutoff;

  select count(*)::int, min(created_at)
    into v_count, v_oldest
    from public.password_change_events
   where user_id = p_user_id
     and created_at >= v_cutoff;

  if v_count >= greatest(1, p_max_attempts) then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((v_oldest + make_interval(secs => greatest(1, p_window_seconds))) - v_now)))::int
    );
    return query select false, v_retry;
    return;
  end if;

  insert into public.password_change_events (user_id, created_at)
  values (p_user_id, v_now);

  return query select true, 0;
end;
$$;

revoke execute on function public.consume_password_change_attempt(uuid, int, int) from public, anon, authenticated;
grant execute on function public.consume_password_change_attempt(uuid, int, int) to service_role;
