-- bdap: allow Google profile-photo URLs as avatars, stored/displayed directly
-- (owner decision: no download into Supabase Storage, to save storage).
-- Only the exact lh3.googleusercontent.com host over https is allowed, and
-- only for the avatars bucket; wish-media and upi-qr stay /media/-only.
-- Mirrors isGoogleAvatarUrl/isAllowedAvatarUrl in src/lib/google-avatar.ts
-- and CSP img-src in next.config.ts. Safe to run more than once.

create or replace function public.is_allowed_media_url(p_url text, p_bucket text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_url is not null
    and p_bucket in ('avatars', 'wish-media', 'upi-qr')
    and p_url !~ '\.\.'
    and (
      (
        char_length(p_url) <= 300
        and p_url ~ ('^/media/' || p_bucket || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$')
      )
      or (
        p_bucket = 'avatars'
        and char_length(p_url) <= 2048
        and p_url ~ '^https://lh3\.googleusercontent\.com/[A-Za-z0-9._~%/-]+(=[A-Za-z0-9._-]+)?(\?[A-Za-z0-9._~%&=+-]*)?$'
      )
    );
$$;
revoke execute on function public.is_allowed_media_url(text, text) from public, anon;
grant execute on function public.is_allowed_media_url(text, text) to authenticated, service_role;

-- Re-assert the avatar check constraint against the updated function.
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or public.is_allowed_media_url(avatar_url, 'avatars'));
