-- Custom member banners uploaded from admin.bdap.surf.
-- Artwork lives in the public member-banners storage bucket at <slug>
-- (decorative artwork only, same as the built-in public banner files).
-- profiles.banner_theme stores 'custom:<slug>' for these.
create table if not exists public.custom_banners (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  storage_path text not null,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.custom_banners enable row level security;
revoke all on public.custom_banners from anon, authenticated;
grant select on public.custom_banners to authenticated;
drop policy if exists custom_banners_read_active on public.custom_banners;
create policy custom_banners_read_active
  on public.custom_banners for select to authenticated
  using (active = true);

alter table public.profiles drop constraint if exists profiles_banner_theme_check;
alter table public.profiles add constraint profiles_banner_theme_check
  check (banner_theme is null or banner_theme ~ '^(maple|sakura|ginkgo|custom:[a-z0-9][a-z0-9-]{1,39})$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('member-banners', 'member-banners', true, 2097152,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 2097152,
      allowed_mime_types = array['image/png','image/jpeg','image/webp'];
