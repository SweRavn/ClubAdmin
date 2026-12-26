// SPDX-License-Identifier: AGPL-3.0-only
// Tables without the record-history trigger (ADR 0017). Every entry needs a
// reason. Patterns: "schema.table" or "schema.*".

export const HISTORY_EXCLUSIONS: Record<string, string> = {
  "history.*": "the history itself",
  "audit.*": "append-only audit log; the app roles cannot change it",
  "outbox.*": "transient delivery bookkeeping, IDs only",
  "privacy.deletion_ledger":
    "append-only list of erased person IDs; must survive restores unchanged",
  "app_meta.*": "migration bookkeeping",
  "graphile_worker.*": "job queue managed by Graphile Worker",
  "crypto.*": "wrapped encryption keys; no personal data, rotated by operators",
  "ops.*": "backup and restore bookkeeping written by the backup tooling; no personal data",
  "public.schedule_entries":
    "the calendars' read model, derived from activities and activity_groups (which have history) in the same transaction",
  "public.booking_occupancies":
    "the units of confirmed bookings (P3.15, ADR 0079), derived from bookings (which have history) in the same transaction",
  "public.group_ancestors":
    "the closure of the group tree (P3.20, ADR 0069), derived from groups.parent_group_id (which has history) by a trigger in the same transaction",
  "public.register_sort_keys":
    "the member register's name orderings per club (#47), derived from people and club_memberships (which have history) by triggers in the same transaction",
  "public.match_events":
    "a match's event log (P3.22, ADR 0072): append-only, corrections are new events; the app roles have no UPDATE or DELETE",
  "public.match_playing_times":
    "minutes per player and match (P3.22), derived from match_events in the same transaction",
  "public.match_notes":
    "coaches' private notes at a match (P3.22, ADR 0072 decision 8): deleted 180 days after the match and leave nothing behind; sharing one is audited",
  "public.automation_runs":
    "run log of automations (P3.18): IDs and reason codes, deleted after 90 days (maintainer decision 5)",
  "public.automation_messages":
    "an automation's sent texts with its run (P3.18): deleted with the run after 90 days",
  "public.watch_sources":
    "watched sources (P3.19): public feed URLs and their fetch state, rewritten by every hourly fetch; an operator's additions and disabling are audited",
  "public.watch_items":
    "items read from public news feeds (P3.19), written only by the fetch job and deleted after 365 days; no club or personal data",
  "public.notification_deliveries":
    "delivery log of notifications (status, attempts, provider IDs; no personal values), high volume, deleted after 30 days (P1.7)",
  "billing.invoice_number_series":
    "the next invoice number per seller (a counter keyed by text; every number is on its invoice, which has history)",
  "billing.provider_events":
    "card provider webhook bookkeeping (event IDs and processing state only, no payload), deleted after 90 days (P1.13)",
  "public.profile_views":
    "the profile view log (P1.12) is itself a log, rewritten by the daily upsert; IDs, dates and counts only",
  "privacy.anonymization_ledger":
    "append-only list of (person, club) anonymisations; must survive restores unchanged (P1.12)",
  "app.administrator_minimum_exceptions":
    "transaction-local markers of a confirmed suspension or an erasure (P1.15 A3): owner-only (no application role has a privilege), cleared on the next use, IDs only",
  "public.announcement_reads":
    "who read an announcement and when (P2.3): written once per person, IDs and times only",
  "public.revoked_app_sessions":
    "revoked sessions of the mobile app (ADR 0028): an opaque handle and its expiry, written once and deleted when it has expired; the revocation is audited",
  "public.shared_content_reports":
    "reports of shared content (P3.13): a stranger's words and email address, which must leave nothing behind (the address when the answer is sent, the report 12 months after the decision); decisions are audited",
  "public.document_views":
    "when a person last looked at a club's or group's documents (P2.2): a bookmark rewritten on every visit, IDs and times only",
  "public.member_import_rows":
    "staging rows of a member import (the file's values), deleted seven days after the import ends; the people created from them have history",
  "public.fee_run_drafts":
    "the invoices a fee run will write (P3.10, ADR 0065): computed again at any time, deleted as they are written or after seven days; the runs and the invoices have history",
  "public.accounting_period_sums":
    "monthly sums of the books (P3.10): derived from the posted vouchers, which have history, and rebuilt from them; IDs, months and amounts only",
  "public.platform_message_clubs":
    "how far an operators' message has come per club (P3.26 part C): counts and times, rewritten while it is sent and read; confirmations are in the club's audit log",
  "public.platform_message_receipts":
    "who got, read and confirmed an operators' message (P3.26 part C): written once per person, IDs and times only",
  "public.club_plugin_secrets":
    "a plugin's encrypted secrets per club (P2.7): only that one was set or changed matters, which the audit log records by name",
};

export function isHistoryExcluded(qualifiedName: string): boolean {
  const [schema] = qualifiedName.split(".");
  return qualifiedName in HISTORY_EXCLUSIONS || `${schema}.*` in HISTORY_EXCLUSIONS;
}
