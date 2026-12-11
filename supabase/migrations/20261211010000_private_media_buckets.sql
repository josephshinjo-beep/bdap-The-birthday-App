-- bdap: make storage buckets private so direct unauthenticated
-- /storage/v1/object/public/* URL spamming is blocked at Supabase, and rewrite
-- existing public URLs to the edge-cached /media/<bucket>/<path> proxy route.
--
-- IMPORTANT DEPLOY ORDER: deploy the Next.js app (with /media/[bucket]/[...path])
-- before or at the same time as applying this migration.
-- Safe to run more than once.

update storage.buckets
   set public = false
 where id in ('upi-qr', 'wish-media', 'avatars');

update public.profiles
   set avatar_url = regexp_replace(
     avatar_url,
     '^https?://[^/]+/storage/v1/object/public/(avatars)/([^?#]+)(?:[?#].*)?$',
     '/media/\1/\2'
   )
 where avatar_url ~ '^https?://[^/]+/storage/v1/object/public/avatars/';

update public.room_upi_accounts
   set qr_image_url = regexp_replace(
     qr_image_url,
     '^https?://[^/]+/storage/v1/object/public/(upi-qr)/([^?#]+)(?:[?#].*)?$',
     '/media/\1/\2'
   )
 where qr_image_url ~ '^https?://[^/]+/storage/v1/object/public/upi-qr/';

update public.wishes
   set image_url = regexp_replace(
     image_url,
     '^https?://[^/]+/storage/v1/object/public/(wish-media)/([^?#]+)(?:[?#].*)?$',
     '/media/\1/\2'
   )
 where image_url ~ '^https?://[^/]+/storage/v1/object/public/wish-media/';
