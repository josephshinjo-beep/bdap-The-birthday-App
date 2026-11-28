-- bdap: notification kinds for payment confirmation. Its own file because a new enum
-- value can't be used in the same transaction that adds it. Run before
-- 20261202000100_payments_polls_birthday_fixes.sql. Safe to run more than once.
alter type public.notification_kind add value if not exists 'payment_claimed';
alter type public.notification_kind add value if not exists 'payment_verified';
