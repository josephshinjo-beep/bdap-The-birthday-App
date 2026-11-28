-- bdap: notification kind for "payment not received". Its own file because a new enum
-- value can't be used in the transaction that adds it. Run before
-- 20261203000100_payment_rejections.sql. Safe to run more than once.
alter type public.notification_kind add value if not exists 'payment_rejected';
