-- bdap: persistent poster cache in private Storage + metadata table.
--
-- Stores generated 1080x1920 lossless PNG posters so repeated views across users
-- and serverless cold starts don't re-render via next/og.
-- Automatically invalidated when wishes change (wish_hash mismatch) and swept by
-- /api/cron/reminders after the birthday passes or after 2 days without opens.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('poster-cache', 'poster-cache', false, 5242880, array['image/png', 'image/webp'])
on conflict (id) do update
   set public = false,
       file_size_limit = 5242880,
       allowed_mime_types = array['image/png', 'image/webp'];

create table if not exists public.poster_cache (
  celebration_id uuid not null references public.celebrations (id) on delete cascade,
  theme          text not null,
  wish_hash      text not null,
  storage_path   text not null,
  last_opened_at timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  primary key (celebration_id, theme)
);

create index if not exists poster_cache_last_opened_idx
  on public.poster_cache (last_opened_at);

alter table public.poster_cache enable row level security;
revoke all on table public.poster_cache from public, anon, authenticated;
grant all on table public.poster_cache to service_role;
