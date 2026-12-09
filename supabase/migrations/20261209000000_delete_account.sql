-- bdap: "delete my account".
--
-- What goes: username, date of birth, avatar; room memberships; the birthday
-- celebrations (and their walls); the notes this person wrote, with their
-- photos; votes; notifications; push subscriptions.
--
-- What stays: the name, and the payment rows (contributions and expense
-- payments). Payment rows are the room's collection records (amount + date), so
-- the totals admins already saw keep adding up; they point at the profile row,
-- which keeps only the name so each payer still reads correctly. The handle is
-- released, so @username becomes free for someone else.
-- If the person signs up again, onboarding reclaims the same row (and can see
-- their own past payments).
--
-- Wish photo files live in storage, which SQL can't delete: /api/account/delete
-- removes them with the service role, using the URLs this function returns.

alter table public.profiles add column if not exists deleted_at timestamptz;

-- Date of birth may only change while a profile is being deleted or reclaimed.
create or replace function public.lock_profile_dob()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.dob is distinct from old.dob
     and auth.uid() is not null
     and not (new.deleted_at is not null or old.deleted_at is not null) then
    raise exception 'dob_locked: your date of birth can''t be changed after it''s saved';
  end if;
  return new;
end;
$$;

create or replace function public.delete_my_account()
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_urls text[];
begin
  if v_me is null then raise exception 'not_signed_in'; end if;

  -- Read the photo URLs before the notes go: the route uses them to empty storage.
  select coalesce(array_agg(image_url) filter (where image_url is not null), '{}')
    into v_urls
    from wishes
   where author_id = v_me;

  -- Keep every room runnable: if this person is its only admin, hand it to the
  -- longest-standing remaining member before their membership disappears.
  with handover as (
    select m.room_id,
           (select y.user_id
              from memberships y
             where y.room_id = m.room_id and y.user_id <> v_me and y.status = 'approved'
             order by y.requested_at
             limit 1) as heir
      from memberships m
     where m.user_id = v_me and m.role = 'moderator' and m.status = 'approved'
       and not exists (
         select 1 from memberships x
          where x.room_id = m.room_id and x.user_id <> v_me and x.status = 'approved'
            and x.role in ('moderator', 'co_moderator'))
  )
  update memberships mm
     set role = 'co_moderator'
    from handover h
   where mm.room_id = h.room_id and mm.user_id = h.heir;

  -- Attribution and audit columns: keep the rows, drop the person.
  update memberships set decided_by = null where decided_by = v_me;
  update contributions set recorded_by = null where recorded_by = v_me;
  update expense_payments set recorded_by = null where recorded_by = v_me;
  update expenses set created_by = null, decided_by = null where created_by = v_me or decided_by = v_me;
  update polls set created_by = null where created_by = v_me;
  update room_upi_accounts set owner_user_id = null where owner_user_id = v_me;

  -- Personal rows go. Payment rows (contributions, expense_payments) stay.
  delete from celebrations where birthday_user_id = v_me;
  delete from wishes where author_id = v_me;
  delete from poll_votes where user_id = v_me;
  delete from notifications where user_id = v_me;
  delete from push_subscriptions where user_id = v_me;
  delete from memberships where user_id = v_me;

  -- A room they made that nobody else joined has no one left to run it.
  delete from rooms r
   where r.created_by = v_me
     and not exists (select 1 from memberships m where m.room_id = r.id);

  -- Placeholder profile. The name stays so the room's payment lists still read
  -- correctly; the handle is released, and the birthday and photo are gone.
  update profiles
     set username = 'deleted_' || left(replace(v_me::text, '-', ''), 16),
         dob = date '1900-01-02',
         avatar_url = null,
         deleted_at = now(),
         updated_at = now()
   where id = v_me;

  return v_urls;
end;
$$;

-- Signing in again after deletion: onboarding re-claims the tombstone row.
create or replace function public.restore_my_profile(p_full_name text, p_username text, p_dob date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  update profiles
     set full_name = btrim(p_full_name),
         username = lower(btrim(p_username)),
         dob = p_dob,
         avatar_url = null,
         deleted_at = null,
         updated_at = now()
   where id = auth.uid() and deleted_at is not null;
  if not found then raise exception 'not_found'; end if;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
revoke execute on function public.restore_my_profile(text, text, date) from public, anon;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.restore_my_profile(text, text, date) to authenticated;
