// SPDX-License-Identifier: AGPL-3.0-only
// What the history and audit views name (P1.9, ADR 0042): the kinds of
// records (one label each, shared by the history panels and the audit log's
// resource types), the audit log's categories and the composed action
// sentences. Few message keys: an action's sentence is its verb (the last
// segment) with the resource's label, unless the action has its own
// sentence (AUDIT_ACTION_SENTENCES) because the composed one reads wrongly.

import { AUDIT_ACTIONS, type AuditAction } from "../audit-actions.ts";

/**
 * Kinds of records in history and audit (`history.resources.<key>`): a
 * history-enabled table's singular name, also used as audit resource_type.
 */
export const HISTORY_RESOURCES = [
  "person",
  "club_profile",
  "club_membership",
  "group_membership",
  "club_role_assignment",
  "employment",
  "consent",
  "join_request",
  "group_waitlist_entry",
  "guardianship",
  "group",
  "group_owner",
  "group_collection_member",
  "group_collection_rule",
  "group_season",
  "season",
  "activity",
  "activity_group",
  "activity_response",
  "attendance_record",
  "activity_invitee",
  "activity_series",
  "activity_series_group",
  "activity_series_invitee",
  "activity_invitee_override",
  "activity_callup_revocation",
  "person_clothing_sizes",
  "person_dietary_needs",
  "event",
  "event_group",
  "event_activity",
  "event_registration",
  "event_invitee",
  "club",
  "location",
  "club_phone_number",
  "consent_text",
  "club_setting_decision",
  "club_privacy_policy",
  "support_access_grant",
  "invitation",
  "invitation_acceptance",
  "member_export",
  "member_import",
  "club_manager_handover",
  "club_manager_reassignment",
  // Audit resource types of a club's log without a panel table of their own
  // (account-level events have no club and never appear in a club's log).
  "guardian_invitation",
  "subscription",
] as const;
export type HistoryResource = (typeof HISTORY_RESOURCES)[number];

export const isHistoryResource = (value: string): value is HistoryResource =>
  (HISTORY_RESOURCES as readonly string[]).includes(value);

/**
 * The kinds of records the club-wide changes can be filtered by: the club
 * rows of the history view policy (apps/api audit module; a test keeps them
 * in step).
 */
export const CLUB_HISTORY_RESOURCES = [
  "club_profile",
  "club_membership",
  "group_membership",
  "club_role_assignment",
  "employment",
  "consent",
  "join_request",
  "group_waitlist_entry",
  "group",
  "group_owner",
  "group_collection_member",
  "group_collection_rule",
  "group_season",
  "season",
  "activity",
  "activity_group",
  "activity_response",
  "attendance_record",
  "activity_invitee",
  "activity_series",
  "activity_series_group",
  "activity_series_invitee",
  "activity_invitee_override",
  "activity_callup_revocation",
  "event",
  "event_group",
  "event_activity",
  "event_registration",
  "event_invitee",
  "club",
  "location",
  "club_phone_number",
  "consent_text",
  "club_setting_decision",
  "club_privacy_policy",
  "support_access_grant",
  "invitation",
  "invitation_acceptance",
  "member_export",
  "member_import",
  "club_manager_handover",
  "club_manager_reassignment",
] as const satisfies readonly HistoryResource[];

/** Categories of the audit log filter (`audit.categories.<key>`). */
export const AUDIT_CATEGORIES = [
  "members",
  "roles",
  "groups",
  "activities",
  "attendance",
  "events",
  "families",
  "privacy",
  "exports",
  "settings",
  "access",
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

/** First match wins: specific prefixes before general ones. */
const CATEGORY_RULES: readonly [AuditCategory, readonly string[]][] = [
  [
    "exports",
    ["members.exported", "members.export.", "event.registrations.exported", "privacy.export."],
  ],
  [
    "privacy",
    [
      "consent.",
      "consent_text.",
      "club.settings.decided",
      "club.privacy_policy.",
      "person.club_data.purged",
      "person.erased",
      "person.erasure.",
      "account.deletion.",
      "privacy_case.",
    ],
  ],
  [
    "access",
    [
      "person.protected.viewed",
      "person.personal_identity_number.viewed",
      "person.protection.",
      "session.",
      "invitation.",
      "club.manager.claimed",
      "club.manager.reassigned",
      "club.access_state.",
      "account.",
      "push_device.",
      "calendar_feed.",
      "notifications.",
      "backup.",
    ],
  ],
  ["roles", ["club.role.", "club.manager.", "group.owner.", "role."]],
  ["attendance", ["attendance.", "activity.response."]],
  ["activities", ["activity.", "location.", "booking_place.", "booking_request.", "booking."]],
  ["events", ["event."]],
  ["families", ["guardianship.", "person.merged", "person.merge."]],
  ["groups", ["group."]],
  ["members", ["membership.", "members.", "join_request.", "person.", "club.profile."]],
  ["settings", ["club.", "billing."]],
];

export function auditCategoryOf(action: string): AuditCategory {
  for (const [category, prefixes] of CATEGORY_RULES) {
    if (
      prefixes.some((p) =>
        p.endsWith(".") ? action.startsWith(p) : action === p || action.startsWith(`${p}.`),
      )
    ) {
      return category;
    }
  }
  return "settings";
}

/** The registered actions of a category (the audit log's category filter). */
export const auditActionsOf = (category: AuditCategory): AuditAction[] =>
  AUDIT_ACTIONS.filter((a) => auditCategoryOf(a) === category);

/**
 * Actions with a sentence of their own (`audit.actions.<action with dots as
 * underscores>`), where "verb: resource" would read wrongly.
 */
export const AUDIT_ACTION_SENTENCES: readonly AuditAction[] = [
  "attendance.guardians_told",
  "members.exported",
  "members.export.downloaded",
  "event.registrations.exported",
  "person.protected.viewed",
  "person.personal_identity_number.viewed",
  "activity.response.set_by_leader",
  "membership.type.changed",
  "account.email.changed",
  "account.email.change_requested",
  "person.contact.updated",
  "club.phone_numbers.updated",
  "guardianship.ward.adult",
  "guardianship.adult.decided",
  "billing.subscription.plan.changed",
  "billing.subscription.status.changed",
  "billing.account.updated",
  "billing.subscription.selected",
  "billing.subscription.cancelled",
  "billing.subscription.resumed",
  "billing.subscription.trial.changed",
  "billing.subscription.renewed",
  "billing.invoice.issued",
  "billing.invoice.paid",
  "billing.invoice.resent",
  "billing.credit_note.issued",
  "billing.payment.recorded",
  "billing.payment.failed",
  "billing.plan.created",
  "billing.plan.updated",
  "club.access_state.changed",
  "activity.series.split",
  "activity.series.dates_skipped",
  "activity.series.date_restored",
  "activity.series.training_plans_changed",
  "activity.invitees.changed",
  "group.waitlist.withdrawn",
  "group.waitlist.priority_changed",
  "group.waitlist.offer_withdrawn",
  "group.waitlist.admitted",
  "calendar_feed.regenerated",
  "person.protection.removal_refused",
  "person.club_data.purged",
  "club.settings.decided",
  // Payments (P3.6): "paid: payment" reads wrongly.
  "payment.paid",
  "payment.failed",
  "payment.refunded",
  "payment.refund_failed",
  "payment.needs_attention",
  "payment.settled",
  // Member fees (P3.7).
  "fee_exemption.granted",
  "invoice_run.sent",
  "fee.run.queued",
  "fee.run.previewed",
  "fee.run.confirmed",
  "fee.run.failed",
  "fee.run.cancelled",
  "fee.exported",
  "invoice.issued",
  "invoice.paid",
  "invoice.payment_registered",
  "invoice.credited",
  "invoice.refunded",
  "invoice.reminded",
  // Automations (P3.18): "run: automation" reads wrongly.
  "applet.imported",
  "applet.import_reviewed",
  "applet.version_created",
  "applet.reviewed",
  "applet.blocked",
  "applet.unblocked",
  "automation.installed",
  "automation.run",
  "automation.run_confirmed",
  "automation.tested",
  "chat.message.club_posted",
  // Watches (P3.19): "forwarded: watch item" says too little.
  "watch.item.forwarded",
  // Match documentation (P3.22): "taken over: match" reads wrongly.
  "match.documented",
  "match.setup_changed",
  "match.taken_over",
  "match.corrected",
  "match.note_shared",
  "match_format.created",
  "match_format.changed",
  "match_formation.created",
  "match_formation.changed",
  "match_rule_note.changed",
  "group.match_formats.changed",
  // Team cash desks (P3.8): "transferred: cash desk" reads wrongly.
  "cash_desk.created",
  "cash_desk.changed",
  "cash_desk.closed",
  "cash_desk.transferred",
  "cash_desk.reconciled",
  "cash_desk_category.created",
  "cash_desk_category.changed",
  "cash_desk_entry.recorded",
  "cash_desk_entry.reversed",
  "cash_desk_entry.receipt_attached",
  "cash_desk_contribution.requested",
  "cash_desk_contribution.cancelled",
  "cash_desk_contribution.share_cancelled",
  "cash_desk_contribution.reminded",
  "cash_desk_contribution.paid",
  "cash_desk_contribution.refunded",
  // Retention (#28, #37): "purged: fiscal year" says too little.
  "accounting.fiscal_year.purged",
  "cash_desk.purged",
  // Sections and collections (P3.20): "moved: group" alone would add a verb.
  "group.moved",
  // Club budgets (P3.10): "adopted: version" says too little.
  "budget.created",
  "budget.changed",
  "budget.deleted",
  "budget.version.created",
  "budget.version.proposed",
  "budget.version.adopted",
  "budget.version.deleted",
  "budget.lines.changed",
  "budget.lines.locked",
  "budget.lines.unlocked",
  "budget.settings.changed",
  "budget.category.created",
  "budget.category.changed",
  "budget.papers.requested",
  "budget.papers.rendered",
  "budget.purged",
  "badge.created",
  "badge.changed",
  "person.badge.given",
  "person.badge.taken_back",
  // The club's own look (P3.32).
  "club.look.changed",
  "club.look.logo_added",
  "club.look.removed",
  // Public club pages (P3.11).
  "public_site.turned_on",
  "public_site.turned_off",
  "public_site.changed",
  "public_site.group_changed",
  "public_site.logo_added",
  "public_site.thing_shown",
  "public_site.thing_hidden",
  "public_site.contacts_changed",
  "public_post.submitted",
  "public_post.published",
  "public_post.approved",
  "public_post.returned",
  "public_post.withdrawn",
  "public_post.reported",
  "public_post.reports_handled",
  "public_post.mention_removed",
  "public_picture.added",
  "public_picture.held",
  "public_picture.reviewed",
  "public_picture.face_hidden",
  "public_picture.reported",
  "public_picture.removed",
  "consent.guardian_confirmed",
  // Questions about personal data (P3.31).
  "privacy_case.asked",
  "privacy_case.asked_again",
  "privacy_case.opened",
  "privacy_case.answered",
  "privacy_case.closed",
  "privacy_case.sent_to_managers",
  "privacy_case.officer_chosen",
  "privacy_case.officer_ended",
  // Facility booking (P3.15): "created: booking request" says too little.
  "booking_place.enabled",
  "booking_place.changed",
  "booking_request.created",
  "booking_request.approved",
  "booking_request.partly_approved",
  "booking_request.declined",
  "booking_request.expired",
  "booking_request.cancelled",
  "booking.cancelled",
  "booking.cancelled_late",
  // Paying claims, buying out duties and payers' credits (P3.9).
  "expense.claim.paid",
  "expense.claim.accounting_changed",
  "expense.payout_account.changed",
  "expense.payout_account.deleted",
  "expense.payout_batch.created",
  "expense.payout_batch.sent",
  "expense.payout_batch.paid",
  "expense.payout_batch.cancelled",
  "expense.payout_file.downloaded",
  "expense.payment_list.viewed",
  "duty.buyout.requested",
  "duty.buyout.paid",
  "duty.buyout.cancelled",
  "duty.buyout.refunded",
  "duty.buyout.marked",
  "fee.credit.kept",
  "fee.credit.used",
  "fee.credit.refunded",
  "training_item.shown",
  "training_item.archived",
  "training_item.deleted",
  "training_item.shared",
  "training_item.withdrawn",
  "shared_content.hidden",
  "shared_content.kept",
  "shared_content.restored",
  // The operator console (P3.26): a club reads the first two in its own log.
  "club.manager.invited",
  "invitation.resent",
  "account.sessions.ended",
  "job.retried",
  "job.dropped",
  "notification.retried",
  "platform.operator.changed",
  "platform.operator.ended",
  // Messages to the clubs (P3.26 part C): a club reads the last two in its own log.
  "platform.message.drafted",
  "platform.message.changed",
  "platform.message.deleted",
  "platform.message.approval_requested",
  "platform.message.sent",
  "platform.message.received",
  "platform.message.confirmed",
  // Who may switch the app to the test server (S.4); every try is recorded.
  "platform.test_user.added",
  "platform.test_user.refused",
  "platform.test_user.ended",
  // Support cases (P3.26 part D). The club reads what was opened with its
  // access, each time, and which of the operators opened it.
  "support.case.created",
  "support.case.answered",
  "support.case.taken",
  "support.case.closed",
  "support.case.noted",
  "support.access.given",
  "support.access.revoked",
  "support.access.settings_read",
  "support.access.groups_read",
  "support.access.roles_read",
  "support.access.members_read",
];

/** The verb of an action (`audit.verbs.<verb>`): its last segment. */
export const auditVerbOf = (action: string): string => action.slice(action.lastIndexOf(".") + 1);

/** The sentence key of an action: its own, or the composed verb. */
export function auditSentenceKey(action: string): { own: string } | { verb: string } {
  return (AUDIT_ACTION_SENTENCES as readonly string[]).includes(action)
    ? { own: action.replaceAll(".", "_") }
    : { verb: auditVerbOf(action) };
}

/** Every verb the registered actions compose with. */
export const AUDIT_VERBS: readonly string[] = [
  ...new Set(
    AUDIT_ACTIONS.filter((a) => !(AUDIT_ACTION_SENTENCES as readonly string[]).includes(a)).map(
      auditVerbOf,
    ),
  ),
].sort();
