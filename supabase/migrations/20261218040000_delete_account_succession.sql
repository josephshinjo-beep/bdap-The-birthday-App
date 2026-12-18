-- bdap: account deletion uses the same main-admin succession as leave_room.
-- Previously delete_my_account only promoted an heir to co_moderator, and
-- only when no co_moderator existed -- so deleting the main admin's account
-- left the room with no main admin. Now: longest-serving approved
-- co_moderator becomes moderator, else longest-serving approved member.
-- Rest of the function is unchanged from
-- 20261218010000_security_validation_rls_and_cleanup.sql.
-- Prepared 2026-12-18, NOT yet applied or pushed. Idempotent.

create or replace function public.delete_my_account()
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_urls text[];
begin
  if v_me is null then raise exception 'not_signed_in'; end if;

  -- Read photo URLs before the notes go: /api/account/delete uses them + folder listing to purge storage.
  select coalesce(array_agg(image_url) filter (where image_url is not null), '{}')
    into v_urls
    from wishes
   where author_id = v_me;

  -- Hand over any room where this person is the main admin (moderator) and
  -- no other moderator remains: longest-serving approved co-moderator
  -- becomes moderator, else longest-serving approved member. Mirrors
  -- leave_room succession (20261218030000). If another moderator exists,
  -- nothing changes. Sole-member rooms are deleted further below.
  with handover as (
    select m.room_id,
           (select y.user_id
              from memberships y
              join profiles p on p.id = y.user_id and p.deleted_at is null
             where y.room_id = m.room_id and y.user_id <> v_me and y.status = 'approved'
             order by (y.role = 'co_moderator') desc,
                      coalesce(y.decided_at, y.requested_at), y.requested_at
             limit 1) as heir
      from memberships m
     where m.user_id = v_me and m.role = 'moderator' and m.status = 'approved'
       and not exists (
         select 1 from memberships x
          where x.room_id = m.room_id and x.user_id <> v_me and x.status = 'approved'
            and x.role = 'moderator')
  )
  update memberships mm
     set role = 'moderator'
    from handover h
   where mm.room_id = h.room_id and mm.user_id = h.heir;

  update memberships set decided_by = null where decided_by = v_me;
  update contributions set recorded_by = null where recorded_by = v_me;
  update expense_payments set recorded_by = null where recorded_by = v_me;
  update expenses set created_by = null, decided_by = null where created_by = v_me or decided_by = v_me;
  update polls set created_by = null where created_by = v_me;
  update room_upi_accounts set owner_user_id = null where owner_user_id = v_me;

  delete from celebrations where birthday_user_id = v_me;
  delete from wishes where author_id = v_me;
  delete from poll_votes where user_id = v_me;
  delete from notifications where user_id = v_me;
  delete from push_subscriptions where user_id = v_me;
  delete from memberships where user_id = v_me;

  delete from rooms r
   where r.created_by = v_me
     and not exists (select 1 from memberships m where m.room_id = r.id);

  -- Scrub all PII on the tombstone profile row.
  update profiles
     set full_name = 'Deleted user',
         username = 'deleted_' || left(replace(v_me::text, '-', ''), 16),
         dob = date '1900-01-02',
         avatar_url = null,
         deleted_at = now(),
         updated_at = now()
   where id = v_me;

  return v_urls;
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
