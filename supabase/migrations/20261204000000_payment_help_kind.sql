-- bdap: notification kind for "contact admin" about a payment. Its own file because a
-- new enum value can't be used in the transaction that adds it. Run before
-- 20261204000100_contact_admins.sql. Safe to run more than once.
alter type public.notification_kind add value if not exists 'payment_help';
