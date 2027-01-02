-- Journal issues are read and written by the server. Public pages only
-- receive published issues through getWeeklyJournal.
begin;
grant select, insert, update on table public.weekly_journal_issues to service_role;
commit;
