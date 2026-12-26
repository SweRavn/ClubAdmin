// SPDX-License-Identifier: AGPL-3.0-only
// Foreign keys without a usable index, and indexes that another covers, that
// are meant to be so (P3.26, docs/performance.md). Checked by
// index-checks.integration.test.ts, also for entries that no longer apply.
//
// PostgreSQL reads the referencing table when a parent row is deleted, and so
// do erasing a person (privacy.erase_person) and merging duplicates
// (<module>.references.ts). A table that grows needs an index for that; every
// index costs a write per row, so the others go without, for a reason.
//
// Keys: "schema.table(column, ...)" as the foreign key is declared.

/** People are emptied when erased, never deleted, so PostgreSQL never looks these up. */
const WHO_DID_IT =
  "names who did something: people are never deleted, erasure and merging leave it, and no query starts from it";
/** Row-level security adds the club, and an index begins with it. */
const WITHIN_CLUB =
  "merging and lists look within a club, by an index that begins with club_id; people are never deleted";
const SMALL =
  "a small table (a few rows per club, or per installation): reading it whole costs less than an index";
const PARENT_STAYS =
  "the parent is never deleted (archived or ended instead), and no query starts from it";
const GROUP_NEVER_USED =
  "only a group that was never used is deleted, by hand (P1.6b): rare enough to read the table once";

export const UNINDEXED_FOREIGN_KEYS: Record<string, string> = {
  "public.expense_claims(club_id, cost_centre_id)": PARENT_STAYS,
  "public.cash_desk_entries(club_id, project_id)": PARENT_STAYS,
  // People: merged, within the club or in a small table.
  "public.attendance_records(person_id)":
    "the busiest table to write to; row-level security shows it only within a club, where attendance_records_person_idx (club_id, person_id, activity_id) finds the person",
  "public.automation_runs(confirmed_by_person_id)": WITHIN_CLUB,
  "public.background_checks(person_id)":
    "within a club by (club_id, person_id); erasure reads some thousand rows (the leaders' checks), at night",
  "public.background_check_requests(person_id)":
    "within a club by (club_id, person_id); erasure reads some thousand rows, at night",
  "public.club_setting_decisions(recorded_by_person_id)": WITHIN_CLUB,
  "public.consent_texts(published_by_person_id)": WITHIN_CLUB,
  "public.grant_reports(locked_by_person_id)": WITHIN_CLUB,
  "public.club_role_assignments(person_id)":
    "open and ended assignments each have an index by person; only merging needs both, on some ten rows per club",
  "public.group_owners(person_id)": SMALL,
  "public.chat_mutes(person_id)": SMALL,
  "public.applets(created_by_person_id)": SMALL,
  "public.applets(import_reviewed_by_person_id)": SMALL,
  "public.applet_versions(created_by_person_id)": SMALL,
  "public.applet_versions(reviewed_by_person_id)": SMALL,

  // People: who did something.
  "public.account_invitations(created_by_person_id)": WHO_DID_IT,
  "public.club_creation_requests(decided_by_person_id)": WHO_DID_IT,
  "public.club_manager_handovers(from_person_id)": SMALL,
  "public.club_manager_handovers(to_person_id)": SMALL,
  "public.club_manager_reassignments(operator_person_id)": SMALL,
  "public.club_manager_reassignments(person_id)": SMALL,
  "public.club_role_assignments(assigned_by_person_id)": WHO_DID_IT,
  "public.club_role_assignments(ended_by_person_id)": WHO_DID_IT,
  "public.erasure_requests(cancelled_by_person_id)": WHO_DID_IT,
  "public.erasure_requests(person_id)":
    "open requests have an index by person; the closed ones are only counted and deleted by date",
  "public.group_owners(assigned_by_person_id)": WHO_DID_IT,
  "public.group_waitlist_entries(decided_by_person_id)": WHO_DID_IT,
  "public.group_waitlist_entries(offered_by_person_id)": WHO_DID_IT,
  "public.group_waitlist_entries(requested_by_person_id)": WHO_DID_IT,
  "public.guardian_invitations(accepted_by_person_id)":
    "erasure asks for this person or an email address in one condition, which reads the table in any case, at night",
  "public.guardian_invitations(invited_by_person_id)": WHO_DID_IT,
  "public.guardianships(created_by_person_id)": WHO_DID_IT,
  "public.guardianships(granted_by_person_id)": WHO_DID_IT,
  "public.invitations(accepted_by_person_id)": WHO_DID_IT,
  "public.invitations(created_by_person_id)":
    "a group owner's list filters the club's invitations, by (club_id, created_at)",
  "public.join_requests(decided_by_person_id)": WHO_DID_IT,
  "public.people(merged_into_person_id)":
    "read from the duplicate, never from the person kept; people are never deleted",
  "public.people_merges(undone_by_person_id)": WHO_DID_IT,
  "public.platform_operator_capabilities(granted_by_person_id)": SMALL,
  "public.platform_operator_capabilities(person_id)": SMALL,
  "public.platform_messages(approved_by_person_id)": SMALL,
  "public.platform_messages(created_by_person_id)": SMALL,
  "public.platform_messages(sent_by_person_id)": SMALL,
  "public.platform_operators(person_id)": SMALL,
  "public.test_server_users(given_by_person_id)": SMALL,
  "public.test_server_users(person_id)": SMALL,
  "public.support_access_grants(granted_by_person_id)": WHO_DID_IT,
  "public.support_access_grants(operator_person_id)": SMALL,
  "public.support_access_grants(revoked_by_person_id)": WHO_DID_IT,
  "public.support_cases(handled_by_person_id)": WHO_DID_IT,
  "public.support_cases(first_handled_by_person_id)": WHO_DID_IT,
  "public.support_case_notes(author_person_id)": WHO_DID_IT,

  // Groups.
  "public.announcements(club_id, group_id)": GROUP_NEVER_USED,
  "public.calendar_feeds(club_id, group_id)": GROUP_NEVER_USED,
  "public.group_owners(club_id, group_id)": GROUP_NEVER_USED,
  "public.invitations(club_id, group_id)": GROUP_NEVER_USED,
  "public.match_notes(club_id, group_id)": GROUP_NEVER_USED,
  "public.programme_template_slots(club_id, default_group_id)": GROUP_NEVER_USED,
  "public.repertoire_works(club_id, group_id)": GROUP_NEVER_USED,

  // Parents that stay.
  "billing.invoice_lines(plan_id)": PARENT_STAYS,
  "billing.subscriptions(scheduled_plan_id)": PARENT_STAYS,
  "public.booking_hours(club_id, place_id)": PARENT_STAYS,
  "public.bookings(club_id, place_id)": PARENT_STAYS,
  "public.club_creation_requests(club_type_id)": PARENT_STAYS,
  "public.club_creation_requests(created_club_id)": PARENT_STAYS,
  "public.club_privacy_policies(decision_id)": PARENT_STAYS,
  "public.club_role_assignments(club_id, role_id)": PARENT_STAYS,
  "public.club_tool_settings(club_id, profile_id)": PARENT_STAYS,
  "public.document_folders(club_id, parent_id)": PARENT_STAYS,
  "public.documents(club_id, current_version_id)": PARENT_STAYS,
  "public.documents(club_id, folder_id)": PARENT_STAYS,
  "public.fee_invoice_lines(club_id, plan_id)": PARENT_STAYS,
  "public.group_memberships(club_id, role_id)": PARENT_STAYS,
  "public.group_seasons(club_id, season_id)": PARENT_STAYS,
  "public.guardian_invitations(guardianship_id)": PARENT_STAYS,
  "public.guardianships(recorded_by_club_id)": PARENT_STAYS,
  "public.invitations(club_role_id)": PARENT_STAYS,
  "public.shared_training_items(publisher_club_id)": PARENT_STAYS,

  // Parents that are deleted, seldom.
  "public.background_checks(superseded_by_id)": SMALL,
  "public.background_check_requests(check_id)": SMALL,
  "public.club_public_sites(club_id, logo_picture_id)":
    "one row per club, found by club_id (club_public_sites_club_unique)",
  "public.club_looks(club_id, logo_picture_id)":
    "one row per club, found by club_id (club_looks_club_unique)",
  "public.cash_desk_entries(club_id, payment_id)":
    "payments are deleted after seven years, by the nightly job; it reads the club's own entries, by an index that begins with club_id",
  "public.fee_invoice_payments(club_id, payment_id)":
    "as the cash desks' entries: only the club's own rows, once a year",
};

/** "schema.index": why it stays although another index covers it. None today. */
export const COVERED_INDEXES: Record<string, string> = {};
