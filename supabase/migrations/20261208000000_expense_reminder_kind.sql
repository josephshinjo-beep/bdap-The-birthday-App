-- bdap: notification kind for "remind unpaid" on a class split. Its own file because a
-- new enum value can't be used in the transaction that adds it. Run before
-- 20261208000100_remind_expense_unpaid.sql. Safe to run more than once.
alter type public.notification_kind add value if not exists 'expense_reminder';
