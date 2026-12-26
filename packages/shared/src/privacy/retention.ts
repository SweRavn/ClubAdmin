// SPDX-License-Identifier: AGPL-3.0-only
// The retention registry (P1.8a): every retention rule once, with the data
// it covers, its default and limits, the club setting if a club may change
// it, and the worker task that enforces it. The club's privacy page and
// policy read it; a docs test checks it against the table in docs/gdpr.md
// and the worker's task list. Rules of modules that do not exist yet are
// `planned`.

import { TEST_SERVER_USER_RETENTION_MONTHS } from "../ops/test-users.ts";
import type { ClubSettingKey } from "./club-settings.ts";

export interface RetentionRule {
  /** Stable key (message keys `privacy.retention.<key>.*`). */
  key: string;
  /** The duration, or a fixed description key when it is not a duration. */
  period: { value: number; unit: "hours" | "days" | "months" | "years" } | "until_erased";
  /** The club setting that changes it, if a club may. */
  setting?: ClubSettingKey;
  /** An installation setting (environment variable) that changes it. */
  installationSetting?: string;
  /** The worker task that enforces it. */
  task?: string;
  status: "implemented" | "planned";
}

export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    key: "former_member_profile",
    period: { value: 24, unit: "months" },
    setting: "former_member_retention_months",
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "orphaned_people",
    period: { value: 36, unit: "months" },
    installationSetting: "ORPHAN_RETENTION_MONTHS",
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "attendance",
    period: { value: 12, unit: "months" },
    setting: "attendance_retention_months",
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "event_registrations",
    period: { value: 12, unit: "months" },
    setting: "attendance_retention_months",
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "sensitive_event_answers",
    period: { value: 30, unit: "days" },
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "join_requests",
    period: { value: 12, unit: "months" },
    task: "joining:retention",
    status: "implemented",
  },
  {
    key: "unaccepted_invitations",
    period: { value: 12, unit: "months" },
    task: "joining:retention",
    status: "implemented",
  },
  {
    key: "member_export_files",
    period: { value: 24, unit: "hours" },
    task: "members:expire_exports",
    status: "implemented",
  },
  {
    key: "member_import_rows",
    period: { value: 7, unit: "days" },
    task: "members:purge_imports",
    status: "implemented",
  },
  {
    key: "data_export_files",
    period: { value: 7, unit: "days" },
    task: "privacy:expire_exports",
    status: "implemented",
  },
  {
    key: "data_export_requests",
    period: { value: 12, unit: "months" },
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "erasure_requests",
    period: { value: 24, unit: "months" },
    task: "privacy:retention",
    status: "implemented",
  },
  {
    // The right to switch the app to the test server (S.4, ADR 0086).
    key: "test_server_users",
    period: { value: TEST_SERVER_USER_RETENTION_MONTHS, unit: "months" },
    task: "test_server:retention",
    status: "implemented",
  },
  {
    // Shared training content (P3.13, ADR 0078): decided reports; the
    // reporter's address goes when the answer is sent.
    key: "shared_content_reports",
    period: { value: 12, unit: "months" },
    task: "training:reports_retention",
    status: "implemented",
  },
  {
    // Support cases (P3.26 part D, ADR 0084): after they were closed.
    key: "support_cases",
    period: { value: 24, unit: "months" },
    task: "support_cases:retention",
    status: "implemented",
  },
  {
    // Automations (P3.18, ADR 0066): the run log and the messages' texts.
    key: "automation_runs",
    period: { value: 90, unit: "days" },
    task: "automations:retention",
    status: "implemented",
  },
  {
    key: "notifications",
    period: { value: 90, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "notification_deliveries",
    period: { value: 30, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "push_devices",
    period: { value: 90, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "audit_log",
    period: { value: 24, unit: "months" },
    installationSetting: "AUDIT_RETENTION_MONTHS",
    task: "audit:retention",
    status: "implemented",
  },
  {
    key: "record_history",
    period: { value: 24, unit: "months" },
    installationSetting: "HISTORY_RETENTION_MONTHS",
    task: "history:maintain_partitions",
    status: "implemented",
  },
  { key: "backups", period: { value: 12, unit: "months" }, status: "implemented" },
  {
    key: "profile_views",
    period: { value: 24, unit: "months" },
    task: "privacy:profile_views",
    status: "implemented",
  },
  {
    key: "anonymization_ledger",
    period: { value: 13, unit: "months" },
    task: "privacy:profile_views",
    status: "implemented",
  },
  {
    key: "calendar_feeds",
    period: { value: 30, unit: "days" },
    task: "calendar:retention",
    status: "implemented",
  },
  {
    // Billing of the service (P1.13; BILLING_ENABLED only): invoices, credit
    // notes, lines and payments, 7 years after the end of the invoice's year.
    key: "accounting_records",
    period: { value: 7, unit: "years" },
    task: "billing:retention",
    status: "implemented",
  },
  {
    // Payout accounts (P3.9): deleted within a day of leaving the club with
    // no claim waiting for payment.
    key: "payout_accounts",
    period: { value: 1, unit: "days" },
    task: "expenses:retention",
    status: "implemented",
  },
  { key: "chat_messages", period: { value: 24, unit: "months" }, status: "planned" },
  {
    // Facility booking (P3.15): requests that never became bookings; the
    // bookings of private renters.
    key: "booking_requests",
    period: { value: 12, unit: "months" },
    task: "bookings:retention",
    status: "implemented",
  },
  {
    key: "private_rentals",
    period: { value: 24, unit: "months" },
    task: "bookings:retention",
    status: "implemented",
  },
  {
    // Public club pages (P3.11 part B, ADR 0077): what visitors reported;
    // pictures that are held back and posts that never came out; names and
    // pictures of children in posts.
    key: "public_reports",
    period: { value: 90, unit: "days" },
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    key: "public_drafts",
    period: { value: 30, unit: "days" },
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    key: "public_children",
    period: { value: 12, unit: "months" },
    setting: "public_children_months",
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    // Background checks (P2.8): kept until someone who follows up deletes
    // them; listed for deletion 12 months after the person last held a role
    // that needs one (no automatic deletion).
    key: "background_checks",
    period: { value: 12, unit: "months" },
    status: "implemented",
  },
  {
    // Questions about personal data (P3.31, ADR 0091), after they are closed.
    key: "privacy_cases",
    period: { value: 24, unit: "months" },
    task: "privacy:cases",
    status: "implemented",
  },
  { key: "restorable_club_profiles", period: { value: 60, unit: "months" }, status: "planned" },
];

export const RETENTION_RULE_KEYS = RETENTION_RULES.map((rule) => rule.key);
