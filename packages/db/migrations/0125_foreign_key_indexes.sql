-- P3.26 part A: indexes for erasing a person, merging duplicates and deleting
-- a parent row, and ten indexes that another covers. The foreign keys left
-- without one are listed with the reason in
-- packages/db/src/index-exceptions.ts.
--
-- CREATE INDEX CONCURRENTLY cannot run here: the runner sends each file as one
-- transaction (packages/db/src/migrate.ts). Writes to a table wait while its
-- index is built, and until the commit; reads do not. That is short: the
-- largest table here has a few hundred thousand rows (under half a second at
-- 1,000 clubs), and the partial indexes hold next to nothing. If a lock is not
-- had within three seconds the migration fails, nothing has changed, and the
-- deployment keeps the old version: run it again.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- Erasure and merging also need the rows that have ended, which the indexes
-- on open rows leave out: each read the whole table. A few writes per member
-- and year. The end is in the index because PostgreSQL may choose it over
-- the one on open rows, and then need not read a person's ended rows.
CREATE INDEX guardianships_guardian_all_idx ON public.guardianships (guardian_person_id, valid_to);
CREATE INDEX guardianships_ward_all_idx ON public.guardianships (ward_person_id, valid_to);
CREATE INDEX group_memberships_person_all_idx ON public.group_memberships (person_id, valid_to);
CREATE INDEX club_memberships_person_all_idx ON public.club_memberships (person_id, valid_to);
CREATE INDEX chat_members_person_all_idx ON public.chat_members (person_id);
CREATE INDEX calendar_feeds_person_all_idx ON public.calendar_feeds (person_id, revoked_at);
--> statement-breakpoint
-- Merging: who gave and who withdrew a consent (the guardian, mostly).
CREATE INDEX consents_given_by_idx ON public.consents (given_by_person_id);
CREATE INDEX consents_revoked_by_idx ON public.consents (revoked_by_person_id)
  WHERE revoked_by_person_id IS NOT NULL;
--> statement-breakpoint
-- Erasure looks the person up in columns that are nearly always null.
CREATE INDEX people_protected_identity_set_by_idx
  ON public.people (protected_identity_set_by_person_id)
  WHERE protected_identity_set_by_person_id IS NOT NULL;
CREATE INDEX club_profiles_protected_set_by_idx
  ON public.club_profiles (protected_identity_club_set_by_person_id)
  WHERE protected_identity_club_set_by_person_id IS NOT NULL;
CREATE INDEX profile_views_on_behalf_of_idx ON public.profile_views (on_behalf_of_person_id)
  WHERE on_behalf_of_person_id IS NOT NULL;
--> statement-breakpoint
-- ON DELETE SET NULL: every deleted push device (logging out, a dead token)
-- and every join request the nightly job deletes read the whole table.
CREATE INDEX notification_deliveries_push_device_idx
  ON public.notification_deliveries (push_device_id) WHERE push_device_id IS NOT NULL;
CREATE INDEX group_waitlist_entries_join_request_idx
  ON public.group_waitlist_entries (join_request_id) WHERE join_request_id IS NOT NULL;
--> statement-breakpoint
-- Covered: a unique index has the same columns in the same order (and the same
-- condition), or begins with them. Last, as dropping locks the table for reads
-- too, until the commit that follows at once.
DROP INDEX public.automation_installations_club_idx; -- automation_installations_club_id_unique
DROP INDEX public.budgets_club_idx; -- budgets_club_id_unique
DROP INDEX public.expense_payout_batches_club_idx; -- expense_payout_batches_club_id_unique
DROP INDEX public.fee_invoice_runs_club_idx; -- fee_invoice_runs_club_id_unique
DROP INDEX public.fee_invoices_club_idx; -- fee_invoices_club_id_unique
DROP INDEX public.fee_plans_club_idx; -- fee_plans_club_id_unique
DROP INDEX public.group_owners_group_idx; -- group_owners_open_unique
DROP INDEX public.guardianships_guardian_idx; -- guardianships_open_unique
DROP INDEX public.match_formations_club_idx; -- match_formations_club_id_unique
DROP INDEX public.payments_club_idx; -- payments_club_id_unique (billing.payments keeps its own)
