// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7): the catalogue of notification types with their
// category and default channels, the recipient's settings, and the API's
// request and response schemas. Clients ignore types and categories they do
// not know (ADR 0029) and show a generic entry.

import { PersonSummarySchema } from "./auth/schemas.ts";
import { z } from "./zod.ts";

export const NOTIFICATION_CATEGORIES = [
  "schedule",
  "responses",
  "leader",
  "events",
  "membership",
  "club_admin",
  "family",
  "account",
  "waitlist",
  // Chat (P2.1 part C): new messages, push only, per channel's setting.
  "chat",
  // Documents (P2.2 part B): a new document when its uploader asks, and a
  // file's deletion date coming up (to its uploader).
  "documents",
  // Announcements (P2.3, ADR 0053): the club's and groups' messages.
  "announcements",
  // Car pooling (P2.5, ADR 0048): bookings, changes, a guardian's confirmation.
  "carpool",
  // Volunteer duties (P2.6, ADR 0050): reminders, assignments, swaps.
  "duties",
  // "Från föreningen" (P3.18, ADR 0066): messages a club's automations send.
  "club",
  // The club's public page (P3.11, ADR 0077): posts to approve, one's own
  // posts, and being shown there.
  "website",
  // News from whoever runs the installation (P3.26 part C, ADR 0084): can be
  // turned off. What concerns security and operations is in club_admin.
  "platform_news",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Email per category: always (in the daily email), only without the app, or never. */
export const EMAIL_MODES = ["always", "no_app", "never"] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

export const NOTIFICATION_CHANNELS = ["email", "push"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface CategoryDefaults {
  email: EmailMode;
  push: boolean;
}

/** Defaults per category; missing settings mean these, so they can change later. */
export const CATEGORY_DEFAULTS: Record<NotificationCategory, CategoryDefaults> = {
  schedule: { email: "no_app", push: true },
  responses: { email: "no_app", push: true },
  leader: { email: "never", push: true },
  events: { email: "no_app", push: true },
  membership: { email: "always", push: true },
  club_admin: { email: "always", push: false },
  family: { email: "always", push: false },
  account: { email: "always", push: false },
  waitlist: { email: "no_app", push: true },
  chat: { email: "never", push: true },
  documents: { email: "no_app", push: true },
  announcements: { email: "no_app", push: true },
  carpool: { email: "no_app", push: true },
  duties: { email: "no_app", push: true },
  club: { email: "always", push: true },
  website: { email: "no_app", push: true },
  platform_news: { email: "no_app", push: true },
};

export interface NotificationTypeInfo {
  category: NotificationCategory;
  /** The email cannot be turned off (it is sent whatever the settings say). */
  mandatoryEmail?: true;
  /** Emailed at once instead of in the daily email. */
  immediate?: true;
  /** Pushed whatever the settings say (still not during quiet hours). */
  mandatoryPush?: true;
  /** About something that has started: held over the night it is still news. */
  afterStart?: true;
}

export const NOTIFICATION_TYPES = {
  "activity.cancelled": { category: "schedule" },
  "activity.restored": { category: "schedule" },
  "activity.moved": { category: "schedule" },
  "activity.added": { category: "schedule" },
  "series.changed": { category: "schedule" },
  // P3.33: a child who was expected and did not come, to the guardians, when
  // the leader is done with attendance; and that the child came after all.
  "attendance.absent": { category: "schedule", immediate: true, afterStart: true },
  "attendance.arrived": { category: "schedule", immediate: true, afterStart: true },
  "callup.added": { category: "schedule" },
  "callup.removed": { category: "schedule" },
  // P2.10: a call-up taken back after it went out, with the reason.
  "callup.revoked": { category: "schedule" },
  // P2.11: twice a year until 20, are the sizes still right? (to the guardians for children).
  "sizes.check": { category: "family" },
  // P3.3: a leader took one's (or one's child's) picture away, with the reason.
  "picture.removed": { category: "family" },
  "response.reminder": { category: "responses" },
  // The answer request a chosen time before a session (P1.14).
  "response.requested": { category: "responses" },
  "response.late_decline": { category: "leader" },
  "event.published": { category: "events" },
  "event.cancelled": { category: "events" },
  "event.registration.confirmed": { category: "events" },
  "event.registration.waitlisted": { category: "events" },
  "event.registration.removed": { category: "events" },
  "event.offer.offered": { category: "events", immediate: true },
  "event.offer.confirmed": { category: "events" },
  "event.signup.reminder": { category: "events" },
  "join_request.decided": { category: "membership" },
  "club_creation.decided": { category: "membership" },
  "club.managers.changed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "members.exported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "members.import.finished": { category: "club_admin", immediate: true },
  "membership.left": { category: "club_admin" },
  // Billing (P1.13): club managers and treasurers, by email (mandatory).
  "billing.trial.ending": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.invoice.issued": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.invoice.reminder": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.past_due": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.read_only": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.restored": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.card.failed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // Protected identity (P1.12): the club's managers, never naming the person.
  "member.protection.changed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "assignment.ended": { category: "club_admin" },
  // Club-defined roles (P1.15 A2).
  "roles.manager_split": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "role.self_assigned": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "role.permissions.removed": { category: "club_admin" },
  "role.unassigned": { category: "club_admin" },
  // At least two administrators (P1.15 A3): mandatory email to the target,
  // the administrators and the chair.
  "administrator.suspension.requested": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "administrator.suspended": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "administrator.suspension.closed": { category: "club_admin" },
  // An operator's invitation to become manager (P3.26): cannot be turned off.
  "club.manager.invited": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "club.manager.invitation_accepted": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "administrator.added": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "club.administrators.grace_started": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "club.administrators.grace_reminder": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "club.administrators.needed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // Messages from the operators to the clubs (P3.26 part C): security reaches
  // every manager, whatever their settings; news can be turned off.
  "platform.message.security": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
    mandatoryPush: true,
  },
  "platform.message.reminder": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
    mandatoryPush: true,
  },
  "platform.message.operations": { category: "club_admin", immediate: true },
  "platform.message.news": { category: "platform_news", immediate: true },
  // Support cases (P3.26 part D): that something is new, never what.
  "support.case.answered": { category: "club_admin", immediate: true },
  "support.case.received": { category: "club_admin", immediate: true },
  "club.privacy_policy.updated": { category: "membership" },
  // Child safety in chat (P2.1 part B): to the safeguarding officers at once
  // (a report, a request to read that needs a second officer), and to the
  // person whose message was hidden or who was muted.
  "chat.report.received": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "chat.report.read_requested": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "chat.message.moderated": { category: "membership", immediate: true },
  "chat.member.muted": { category: "membership", immediate: true },
  // A new message in a chat (P2.1 part C): one per chat until it is read,
  // never with the message's text or the sender's name (ADR 0047 rule 13).
  "chat.message": { category: "chat" },
  // Documents (P2.2 part B): never the file's or folder's name (free text).
  "document.added": { category: "documents" },
  "document.deletion_soon": { category: "documents" },
  // Governing documents (P2.4): a fixed text per series kind, never the
  // document's name or text; a signature request at once.
  "document.adopted": { category: "documents" },
  // Car pooling (P2.5): a seat booked or cancelled (to the driver), a car
  // changed or removed (to its passengers' bookers), a confirmation asked of
  // a guardian (at once). Fixed texts, never a name in push.
  "carpool.booking": { category: "carpool" },
  "carpool.changed": { category: "carpool" },
  "carpool.confirm": { category: "carpool", immediate: true },
  // Expense claims (P2.5 part B): a claim to attest (to whom it is routed),
  // a claim decided (to the claimant). Fixed texts, never an amount or name.
  "expense.submitted": { category: "carpool" },
  "expense.decided": { category: "carpool" },
  // Facility booking (P3.15, ADR 0079): a request to decide and a reminder of
  // it, the answer, and a time taken away; to a group's leader or to the
  // person renting (always by e-mail). Place and time, never a name.
  "booking.requested": { category: "club_admin", immediate: true },
  "booking.waiting": { category: "club_admin", immediate: true },
  "booking.answered": { category: "leader" },
  "booking.cancelled": { category: "leader" },
  "rental.answered": { category: "account", mandatoryEmail: true, immediate: true },
  "rental.cancelled": { category: "account", mandatoryEmail: true, immediate: true },
  // Shared training content (P3.13, ADR 0078): an operator hid what the club
  // shares, or shows it again; to those who share. Its title, never a name.
  "training.hidden": { category: "club_admin", immediate: true },
  "training.restored": { category: "club_admin", immediate: true },
  // Paying claims (P3.9): a claim was paid (to the claimant); a payout
  // account was added or changed (to its owner, always by e-mail: a changed
  // account is the classic fraud). Fixed texts, never a number or an amount.
  "fee.invoice_covered": { category: "account", mandatoryEmail: true, immediate: true },
  "expense.paid": { category: "carpool" },
  "expense.payout_account_changed": { category: "account", mandatoryEmail: true, immediate: true },
  // A duty bought out (P3.9): to the group's planners, or to the family when a
  // planner cancelled it. Fixed texts, never a name.
  "duty.buyout": { category: "duties" },
  "document.signature_requested": { category: "documents", immediate: true },
  // Volunteer duties (P2.6): the reminder the day before, a planner's
  // assignment, swaps (asked of the holder, done, declined). Fixed texts,
  // never a name in push.
  "duty.reminder": { category: "duties", immediate: true },
  // Grant reports (P2.7 part C): a deadline 14 and 3 days ahead, to those
  // who lock and export the club's reports.
  "grant.deadline": { category: "club_admin" },
  // Bookkeeping (P3.5): a reopening waits for one's signature; a reopening
  // ended (to its signers and the treasurers). Fixed texts.
  "accounting.reopening_requested": { category: "club_admin", immediate: true },
  "accounting.reopening_decided": { category: "club_admin" },
  // Retention (#28): a fiscal year is deleted on a date 90 days away; those
  // who read the books may export it (SIE) first. Fixed text, no amounts.
  "accounting.fiscal_year_purge_soon": { category: "club_admin" },
  // Payments (P3.6): a receipt and a refund, to the payer, always by e-mail
  // too (proof of payment). Fixed texts with a link, never an amount or a
  // name in push.
  "payment.receipt": { category: "account", mandatoryEmail: true, immediate: true },
  "payment.refunded": { category: "account", mandatoryEmail: true, immediate: true },
  // A payment or refund without an answer from the provider: to those who
  // refund (the treasurers), who can look in Swish. Fixed text.
  "payment.needs_attention": { category: "club_admin", immediate: true },
  // Member fees (P3.7): an invoice, a credit note and a reminder to the
  // payer (a guardian for a child), always by e-mail too. Fixed texts with a
  // link, never an amount or a name.
  "fee.invoice": { category: "account", mandatoryEmail: true, immediate: true },
  "fee.credit_note": { category: "account", mandatoryEmail: true, immediate: true },
  "fee.reminder": { category: "account", mandatoryEmail: true, immediate: true },
  // A friendly notice before the due date: membership, not account, so that
  // one can turn it off ("account" stays e-mail only, every type mandatory).
  "fee.due_soon": { category: "membership" },
  // Team cash desks (P3.8): a contribution asked for and a keeper's
  // reminder, to the payer or the guardians (never a child); fixed texts
  // with a link, never an amount or a name.
  "cash_desk.contribution": { category: "account", mandatoryEmail: true, immediate: true },
  "cash_desk.contribution_reminder": {
    category: "account",
    mandatoryEmail: true,
    immediate: true,
  },
  // Background checks (P2.8): one's own check ends soon; the club's
  // follow-up (counts, never names) to those who follow up.
  "background_check.expiring": { category: "account", mandatoryEmail: true },
  "background_check.follow_up": { category: "club_admin" },
  // Automations (P3.18, ADR 0066): a club's message (the text is on its
  // page, never in the notice); a welcome, one per membership, is always
  // emailed (maintainer decision 3); an installation paused, to its managers.
  "automation.message": { category: "club" },
  "automation.welcome": { category: "club", mandatoryEmail: true, immediate: true },
  "automation.notice": { category: "club_admin" },
  "automation.paused": { category: "club_admin", immediate: true },
  "duty.assigned": { category: "duties" },
  // The public page (P3.11 part B, ADR 0077): a post or picture to look at
  // (at once, to those who may publish), one's own post published or sent
  // back, a picture that is not shown, and that one (or one's child) is
  // shown there. Fixed texts: never a title, a name or why in push.
  "public_post.waiting": { category: "website", immediate: true },
  "public_post.reported": { category: "website", immediate: true },
  "public_post.published": { category: "website" },
  "public_post.returned": { category: "website" },
  "public_picture.held": { category: "website" },
  "public_page.shown": { category: "website" },
  "duty.swap": { category: "duties", immediate: true },
  // Questions about personal data (P3.31, ADR 0091): fixed texts, never what
  // was asked, by whom or about whom. A deadline is behind them, so the
  // emails cannot be turned off.
  "privacy_case.received": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.due_soon": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.overdue": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.answered": { category: "account", mandatoryEmail: true, immediate: true },
  "privacy_case.opened": { category: "account", mandatoryEmail: true, immediate: true },
  // Announcements (P2.3, ADR 0053): emailed at once; important ones to
  // everyone whatever their settings (never to an address that bounced).
  "announcement.sent": { category: "announcements", immediate: true },
  "announcement.important": { category: "announcements", mandatoryEmail: true, immediate: true },
  "family.accepted": { category: "family" },
  "family.own_login_age": { category: "family" },
  "family.adult": { category: "family" },
  "family.adult_ended": { category: "family" },
  "account.email.changed": { category: "account", mandatoryEmail: true, immediate: true },
  "privacy.export.ready": { category: "account", mandatoryEmail: true, immediate: true },
  "account.deletion.scheduled": { category: "account", mandatoryEmail: true, immediate: true },
  "account.deletion.blocked": { category: "account", mandatoryEmail: true, immediate: true },
  "person.erasure.scheduled": { category: "family", mandatoryEmail: true, immediate: true },
  // Another full guardian turned a child's protection off (P1.12).
  "family.protection.removed": { category: "family", mandatoryEmail: true, immediate: true },
  // Calendar subscriptions (P1.11, decision 10): the system revoked a feed.
  "calendar.feed.revoked": { category: "account", mandatoryEmail: true, immediate: true },
  // Waiting lists (P1.10a, P1.10b, ADR 0043). The offer's email cannot be
  // turned off (a deadline); the others follow the category's settings.
  "waitlist.entry.created": { category: "waitlist" },
  // To those who may admit (P1.14).
  "waitlist.entry.received": { category: "waitlist" },
  "waitlist.offer.sent": { category: "waitlist", mandatoryEmail: true, immediate: true },
  "waitlist.offer.expired": { category: "waitlist", immediate: true },
  "waitlist.admitted": { category: "waitlist", immediate: true },
  "waitlist.entry.closed": { category: "waitlist", immediate: true },
} as const satisfies Record<string, NotificationTypeInfo>;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export const NOTIFICATION_TYPE_NAMES = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

export const isNotificationType = (value: string): value is NotificationType =>
  Object.hasOwn(NOTIFICATION_TYPES, value);

export function notificationTypeInfo(type: NotificationType): NotificationTypeInfo {
  return NOTIFICATION_TYPES[type];
}

/** Categories with a type whose email cannot be turned off. */
export const MANDATORY_EMAIL_CATEGORIES: readonly NotificationCategory[] = [
  ...new Set(
    Object.values(NOTIFICATION_TYPES as Record<string, NotificationTypeInfo>)
      .filter((t) => t.mandatoryEmail)
      .map((t) => t.category),
  ),
];

/** The daily email goes out at this local time (decision 16, not a setting). */
export const DIGEST_LOCAL_TIME = "17:00";
/** Every notice reaches the person at least this long before what it is about (decision 17). */
export const NOTICE_LEAD_HOURS = 24;
/** Changes, cancellations and moves of activities further ahead are not news yet. */
export const NOTICE_HORIZON_DAYS = 14;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** `accounts.notification_settings`: missing keys mean the defaults, so `{}` is valid. */
export const NotificationSettingsSchema = z
  .object({
    categories: z
      .partialRecord(
        z.enum(NOTIFICATION_CATEGORIES),
        z.object({ email: z.enum(EMAIL_MODES), push: z.boolean() }).partial(),
      )
      .optional(),
    /** Push is held during these hours (recipient's time zone); null: off. */
    quietHours: z.object({ from: clock, to: clock }).nullable().optional(),
    /** Off: push notifications say only "New notification from Laganda". */
    pushPreview: z.boolean().optional(),
  })
  .openapi("NotificationSettings");
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

export const DEFAULT_QUIET_HOURS = { from: "21:00", to: "07:00" } as const;

export interface EffectiveSettings {
  categories: Record<NotificationCategory, CategoryDefaults>;
  quietHours: { from: string; to: string } | null;
  pushPreview: boolean;
}

/** The settings with the defaults filled in; mandatory email categories keep email on. */
export function effectiveSettings(stored: unknown): EffectiveSettings {
  const parsed = NotificationSettingsSchema.safeParse(stored ?? {});
  const settings: NotificationSettings = parsed.success ? parsed.data : {};
  const categories = Object.fromEntries(
    NOTIFICATION_CATEGORIES.map((category) => [
      category,
      { ...CATEGORY_DEFAULTS[category], ...settings.categories?.[category] },
    ]),
  ) as Record<NotificationCategory, CategoryDefaults>;
  return {
    categories,
    quietHours: settings.quietHours === undefined ? DEFAULT_QUIET_HOURS : settings.quietHours,
    pushPreview: settings.pushPreview ?? true,
  };
}

// --- API ---------------------------------------------------------------------------

export const NotificationSchema = z
  .object({
    id: z.uuid(),
    type: z.string(),
    category: z.string(),
    club: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    /** Where the notice leads in the apps (a path with IDs only). */
    link: z.string(),
    /** The people it is about (wards, a player); hidden people are left out. */
    about: z.array(PersonSummarySchema),
    title: z.string(),
    body: z.string(),
    createdAt: z.iso.datetime({ offset: true }),
    readAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .openapi("Notification");
export type NotificationItem = z.infer<typeof NotificationSchema>;

export const NotificationListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  unread: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

export const NotificationListSchema = z
  .object({ items: z.array(NotificationSchema), nextCursor: z.uuid().nullable() })
  .openapi("NotificationList");
export type NotificationList = z.infer<typeof NotificationListSchema>;

/** At most this many are counted (the badge shows "99+"). */
export const UNREAD_COUNT_CAP = 100;

export const UnreadCountSchema = z
  .object({ count: z.number().int().min(0).max(UNREAD_COUNT_CAP) })
  .openapi("UnreadNotificationCount");

export const MarkNotificationsReadSchema = z
  .union([
    z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict(),
    z.object({ before: z.uuid() }).strict(),
  ])
  .openapi("MarkNotificationsRead");
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadSchema>;

export const NotificationSettingsResponseSchema = z
  .object({
    categories: z.array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES),
        email: z.enum(EMAIL_MODES),
        push: z.boolean(),
        /** The email cannot be turned off for some of its notices. */
        emailMandatory: z.boolean(),
      }),
    ),
    quietHours: z.object({ from: clock, to: clock }).nullable(),
    pushPreview: z.boolean(),
    /** Channels this server has (push only with a push provider). */
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)),
  })
  .openapi("NotificationSettingsResponse");
export type NotificationSettingsResponse = z.infer<typeof NotificationSettingsResponseSchema>;

/**
 * What the clubs' automations send me or my children by themselves (P3.10):
 * the automations' names per club, for those with any (at most 100 a club).
 */
export const MessageAutomationsSchema = z
  .object({
    clubs: z.array(
      z.object({
        club: z.object({ id: z.uuid(), name: z.string() }),
        automations: z.array(z.object({ name: z.string(), group: z.string().nullable() })),
      }),
    ),
  })
  .openapi("MessageAutomations");
export type MessageAutomations = z.infer<typeof MessageAutomationsSchema>;

export const UpdateNotificationSettingsSchema = z
  .object({
    categories: z.array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES),
        email: z.enum(EMAIL_MODES),
        push: z.boolean(),
      }),
    ),
    quietHours: z.object({ from: clock, to: clock }).nullable(),
    pushPreview: z.boolean(),
  })
  .strict()
  .openapi("UpdateNotificationSettings");
export type UpdateNotificationSettingsInput = z.infer<typeof UpdateNotificationSettingsSchema>;

export const PUSH_PLATFORMS = ["ios", "android"] as const;

export const RegisterPushDeviceSchema = z
  .object({
    /** The Expo push token ("ExponentPushToken[…]"). */
    token: z.string().min(10).max(200),
    platform: z.enum(PUSH_PLATFORMS),
    appVariant: z.string().max(40).default("production"),
  })
  .strict()
  .openapi("RegisterPushDevice");
export type RegisterPushDeviceInput = z.input<typeof RegisterPushDeviceSchema>;

export const PushDeviceSchema = z
  .object({
    id: z.uuid(),
    platform: z.enum(PUSH_PLATFORMS),
    appVariant: z.string(),
    lastSeenAt: z.iso.datetime({ offset: true }),
  })
  .openapi("PushDevice");

export const PushDeviceListSchema = z
  .object({ items: z.array(PushDeviceSchema) })
  .openapi("PushDeviceList");

const unsubscribeTokenSchema = z.string().min(20).max(300);

/**
 * The unsubscribe page posts the token as JSON; mail clients' one-click
 * unsubscribe (RFC 8058) posts "List-Unsubscribe=One-Click" as a form with
 * the token in the query.
 */
export const UnsubscribeSchema = z
  .object({
    token: unsubscribeTokenSchema.optional(),
    "List-Unsubscribe": z.literal("One-Click").optional(),
  })
  .strict()
  .openapi("Unsubscribe");
export type UnsubscribeInput = z.infer<typeof UnsubscribeSchema>;

export const UnsubscribeQuerySchema = z.object({ token: unsubscribeTokenSchema.optional() });

export const UnsubscribeResultSchema = z
  .object({ category: z.enum(NOTIFICATION_CATEGORIES) })
  .openapi("UnsubscribeResult");

export const PushDeviceParamsSchema = z.object({ deviceId: z.uuid() });
