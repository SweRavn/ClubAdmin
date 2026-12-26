// SPDX-License-Identifier: AGPL-3.0-only
// The permission catalogue (P1.15, ADR 0046): what a role can contain.
//
// Every endpoint permission in PERMISSIONS is classified:
// - `role`: granted by roles. A role is held in the club or in a group;
//   `scope` says where the permission applies (a club role holding a group
//   permission has it in every group of the club). Group permissions are not
//   inherited by child groups unless `inherits` (P1.15 decision 13).
// - `derived`: decided by another permission plus relationships (e.g.
//   `activity.read` follows `group.activities.read` of the activity's groups).
// - `built_in`: never in a role; relationships alone (one's own data,
//   guardians, operators, club creation).
//
// Some capabilities are not endpoints of their own (taking part in a group,
// counting as its leader, the profile tiers, protected identity); they are
// role permissions too, so that no code outside the roles module needs a
// role name.
//
// BUILT_IN_ROLE_TEMPLATE gives today's roles (CLUB_ROLES and GROUP_FUNCTIONS
// as template keys) the permissions they had before P1.15; migration 0030
// creates every club's roles from the same table (a test compares them).

import type { ClubRole, GroupFunction } from "../domain/core.ts";
import { type Permission, PERMISSIONS } from "../permissions.ts";

/** Capabilities a role can grant that are not endpoint permissions. */
export const CAPABILITIES = [
  /** The register's details and the profile's admin tier. */
  "club.people.details",
  /** Seeing members with protected identity (ADR 0022). */
  "club.people.protected",
  /** Changing memberships without a second factor each time (registrars). */
  "club.members.routine",
  /** Seeing archived groups. */
  "club.groups.archived.read",
  /** Ending a parent's or legal guardian's guardianship recorded in the club. */
  "club.guardianships.end",
  /** Taking part in the group's activities (My schedule, answering). */
  "group.participate",
  /** Counting as a leader of the group (attendance, activities, recipients). */
  "group.lead",
  /** The profile's leader tier for the group's members. */
  "group.people.details",
  /** Managing chat channels others created in the group (P2.1: members, archiving). */
  "group.channels.manage",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Anything a role can hold. */
export type RolePermission = Permission | Capability;

export const PERMISSION_AREAS = [
  "members",
  "groups",
  "activities",
  "events",
  "finance",
  "privacy",
  "club",
  "communication",
  "documents",
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export type PermissionScope = "club" | "group";

export interface RolePermissionEntry {
  kind: "role";
  scope: PermissionScope;
  area: PermissionArea;
  /** Access to many people's personal data, protected identity, money, history or roles. */
  sensitive: boolean;
  /** Group scope: also in the child groups of a group where the role is held. */
  inherits?: boolean;
}

export type CatalogueEntry =
  RolePermissionEntry | { kind: "derived"; from: RolePermission } | { kind: "built_in" };

const role = (
  scope: PermissionScope,
  area: PermissionArea,
  sensitive = false,
): RolePermissionEntry => ({ kind: "role", scope, area, sensitive });
const derived = (from: RolePermission): CatalogueEntry => ({ kind: "derived", from });
const builtIn: CatalogueEntry = { kind: "built_in" };

export const PERMISSION_CATALOGUE: Readonly<Record<RolePermission, CatalogueEntry>> = {
  // The club
  "club.read": builtIn,
  "club.settings.update": role("club", "club"),
  "club.setup.manage": derived("club.settings.update"),
  "club.look.manage": derived("club.settings.update"),
  "club.roles.manage": role("club", "club", true),
  "club.roles.read": role("club", "club"),
  "club.managers.claim": role("club", "club", true),
  "club.handover.respond": builtIn,
  "club.managers.reassign": builtIn,
  "club.administrators.confirm_suspension": builtIn,
  "club.administrators.extend_grace": builtIn,
  "club_types.read": builtIn,
  "club_types.manage": builtIn,
  "club.create": builtIn,
  "club.creation.decide": builtIn,
  "club.access_state.update": builtIn,
  "club.history.read": role("club", "privacy", true),
  "club.audit.read": role("club", "privacy", true),
  "club.profile_views.read": role("club", "privacy", true),
  "club.profile_views.configure": role("club", "privacy", true),
  // Members
  "club.members.read": role("club", "members", true),
  "club.people.details": role("club", "members", true),
  "club.people.protected": role("club", "privacy", true),
  "club.people.contact.edit": role("club", "members", true),
  "club.members.manage": role("club", "members", true),
  "club.members.routine": role("club", "members", true),
  "club.members.export": role("club", "members", true),
  "club.members.add": role("club", "members"),
  "club.members.import": role("club", "members", true),
  "club.join_requests.manage": role("club", "members"),
  "club.invitations.manage": role("club", "members"),
  "club.guardians.manage": role("club", "members", true),
  "club.guardianships.end": role("club", "members", true),
  "club.waitlists.read": role("club", "members"),
  "person.profile.read": derived("club.people.details"),
  "person.profile.update": builtIn,
  "person.protection.set": role("club", "privacy", true),
  "person.access_log.read": builtIn,
  "person.guardians.read": builtIn,
  "person.guardians.manage": builtIn,
  "person.merge": role("club", "members", true),
  "person.own_login.invite": role("club", "members"),
  "person.consents.read": role("group", "privacy", true),
  "person.consents.manage": role("club", "privacy", true),
  "person.history.read": role("club", "privacy", true),
  // Groups
  "group.read": derived("club.groups.archived.read"),
  "club.groups.archived.read": role("club", "groups"),
  "group.update": role("group", "groups"),
  "club.groups.create": role("club", "groups"),
  "group.owners.manage": role("group", "groups"),
  "group.members.read": role("group", "groups"),
  // P3.20 (ADR 0069): moving follows managing both parents; the reached
  // members follow leading the group; the money summary reading its desks.
  "group.move": derived("group.update"),
  "group.reached_members.read": derived("group.lead"),
  "group.money_summary.read": derived("group.cash_desk.read"),
  "group.members.manage": role("group", "groups"),
  "group.waitlist.manage": role("group", "groups"),
  "group.people.details": role("group", "members", true),
  "group.consents.read": role("group", "privacy"),
  "group.history.read": role("club", "privacy", true),
  "group.participate": role("group", "activities"),
  "group.lead": role("group", "activities"),
  // Activities
  "group.activities.read": role("group", "activities"),
  "group.activities.manage": role("group", "activities"),
  "activity.read": derived("group.activities.read"),
  "activity.manage": derived("group.activities.manage"),
  "club.activities.read": role("club", "activities"),
  "club.locations.manage": role("club", "activities"),
  "club.locations.create": role("club", "activities"),
  "activity.respond": derived("group.participate"),
  "activity.responses.read": role("group", "activities"),
  "activity.attendance.manage": role("group", "activities"),
  "group.attendance.read": role("group", "activities"),
  "activity.history.read": role("club", "privacy", true),
  // Events
  "club.events.read": builtIn,
  "club.events.create": role("club", "events"),
  "event.read": role("club", "events"),
  "event.manage": role("club", "events"),
  "event.register": builtIn,
  "event.registrations.read": role("club", "events"),
  "event.registrations.manage": derived("event.manage"),
  "event.history.read": role("club", "privacy", true),
  // Finance
  "billing.subscription.read": role("club", "finance"),
  "billing.subscription.change": role("club", "finance", true),
  "billing.account.manage": role("club", "finance", true),
  "billing.invoices.read": role("club", "finance"),
  "billing.plans.read": builtIn,
  "billing.subscription.manage": builtIn,
  "billing.plans.manage": builtIn,
  "billing.subscriptions.list": builtIn,
  "billing.invoices.list": builtIn,
  "billing.invoices.manage": builtIn,
  // Communication (P2.1, ADR 0047): who may read, join and write a chat is
  // decided by its members and the child-safety rules, not by roles.
  "group.channels.create": role("group", "communication"),
  "group.channels.manage": role("group", "communication"),
  "club.channels.create": role("club", "communication"),
  "club.chats.direct": builtIn,
  "group.leaders.write": builtIn,
  "chat.read": builtIn,
  "chat.join": builtIn,
  "chat.post": builtIn,
  "chat.manage": derived("group.channels.manage"),
  "club.safeguarding.handle": role("club", "communication", true),
  "club.privacy.cases.manage": role("club", "privacy", true),
  "club.privacy.cases.ask": builtIn,
  "privacy_case.handle": derived("club.privacy.cases.manage"),
  "privacy_case.follow": builtIn,
  // The file archive (P2.2, ADR 0049): who reads a folder or file is decided
  // by its audience; managing them by these two.
  "club.documents.read": builtIn,
  "club.documents.manage": role("club", "documents"),
  "group.documents.read": builtIn,
  "group.documents.manage": role("group", "documents"),
  "folder.read": builtIn,
  "folder.manage": derived("group.documents.manage"),
  "document.read": builtIn,
  "document.manage": derived("group.documents.manage"),
  // Announcements (P2.3, ADR 0053): who reads one is decided by its
  // audience; sending by these two (a group's also by its owners).
  "club.announcements.send": role("club", "communication"),
  "group.announcements.send": role("group", "communication"),
  "group.announcements.read": builtIn,
  "announcement.read": builtIn,
  "announcement.manage": derived("group.announcements.send"),
  // Governing documents (P2.4): read by their series' audience; drafted and
  // adopted by these two (adopting sets settings the text marks).
  "club.governing_documents.manage": role("club", "documents"),
  "club.governing_documents.adopt": role("club", "documents", true),
  // Car pooling (P2.5): offering and booking need no permission (participants
  // and guardians); deleting old data and the starting place need this one.
  "club.carpools.manage": role("club", "activities"),
  // Expense claims (P2.5 part B, the finance feature): attesting a group's
  // claims (never one's own) and any claim of the club; the queue follows.
  "group.expenses.attest": role("group", "finance"),
  "club.expenses.attest": role("club", "finance"),
  "club.expenses.read": derived("group.expenses.attest"),
  "club.expenses.pay": role("club", "finance", true),
  "club.payout_batches.read": derived("club.expenses.attest"),
  // Volunteer duties (P2.6): signing up needs no permission (the family's
  // players, the type's minimum age); planning a group's shifts and quotas,
  // every group's and the club's shifts, and the catalogue need these.
  "group.duties.manage": role("group", "activities"),
  "club.duties.manage": role("club", "activities"),
  "club.duty_types.manage": role("club", "activities"),
  "club.duties.read": derived("group.duties.manage"),
  // Plugins (P2.7): enabling and configuring them; grant reports (people's
  // attendance and ages); background checks (sensitive by nature).
  "club.plugins.manage": role("club", "club", true),
  "club.grants.read": role("club", "finance", true),
  "club.grants.report": role("club", "finance", true),
  "club.background_checks.manage": role("club", "privacy", true),
  // P2.8: ticking off a certificate a person shows (never one's own).
  "club.background_checks.verify": role("club", "privacy", true),
  // The overview: those who follow up and those who tick off.
  "club.background_checks.read": derived("club.background_checks.manage"),
  // P2.9: club templates and programmes in every group; the rest follows
  // group.activities.manage of the groups (checked per mapped group).
  "club.programmes.manage": role("club", "activities"),
  "club.programmes.use": derived("group.activities.manage"),
  "programme.read": derived("group.activities.read"),
  "programme.manage": derived("group.activities.manage"),
  "programme_template.use": derived("group.activities.manage"),
  "programme_template.manage": derived("group.activities.manage"),
  // P2.11: sizes say something about a child's body (sensitive).
  "group.sizes.read": role("group", "members", true),
  "group.jersey_numbers.manage": role("group", "groups"),
  "club.sizes.read": role("club", "members", true),
  // P3.3: taking an offensive profile picture away (audited, the person told).
  "club.people.pictures.remove": role("club", "members"),
  "group.people.pictures.remove": role("group", "members"),
  // P3.4: allergies are health data (special category, sensitive).
  "group.dietary.read": role("group", "members", true),
  // P3.5: the club's whole finances (money, counterparts, receipts).
  "club.accounting.read": role("club", "finance", true),
  "club.accounting.manage": role("club", "finance", true),
  "club.accounting.close": role("club", "finance", true),
  "club.accounting.sign_reopening": role("club", "finance", true),
  "club.accounting.audit": role("club", "finance", true),
  // Payments (P3.6): the club's payments and refunds; paying and reading
  // one's own (the payer, the person, their guardians) is built in.
  "club.payments.read": role("club", "finance", true),
  "club.payments.manage": role("club", "finance", true),
  "payment.pay": builtIn,
  "payment.read": builtIn,
  // Member fees (P3.7): who owes what for whom; exemption reasons can be
  // sensitive (financial hardship). Leaders see paid or not, no amounts.
  "club.fees.read": role("club", "finance", true),
  "club.fees.manage": role("club", "finance", true),
  "group.fees.read": role("group", "members", true),
  "invoice.read": builtIn,
  "person.fee_payer.manage": builtIn,
  // Automations (P3.18): messages, tasks and announcements in the club's name.
  "club.automations.manage": role("club", "club", true),
  "group.automations.manage": derived("group.lead"),
  // Watches (P3.19): public news of federations and foundations; forwarding
  // one creates an announcement draft (club.announcements.send as well).
  "club.watches.read": role("club", "communication"),
  "club.watches.manage": role("club", "communication"),
  // Team cash desks (P3.8): a group's money and who paid its contributions.
  // Owners of a group do not derive keeping its desk (a club gives it on
  // purpose); the families' summary follows taking part in the group.
  "group.cash_desk.manage": role("group", "finance", true),
  "group.cash_desk.read": role("group", "finance", true),
  "club.cash_desks.read": role("club", "finance", true),
  "club.cash_desks.manage": role("club", "finance", true),
  "cash_desk.summary.read": builtIn,
  // Match documentation (P3.22): never derived from owning the group. Whoever
  // has any tool uses the match and reads the formats, the score's included.
  "activity.match.use": derived("group.playing_time.manage"),
  "club.match_formats.read": derived("group.playing_time.manage"),
  "group.playing_time.manage": role("group", "activities", true),
  // The forms are what the group does (ADR 0073): also for who changes the group.
  "group.match_formats.choose": derived("group.update"),
  "group.match_score.record": role("group", "activities"),
  "club.match_formats.manage": role("club", "activities"),
  // Activity profiles (P3.23): everyone in the club reads what the groups can be.
  "club.activity_profiles.read": builtIn,
  "club.activity_profiles.manage": role("club", "activities"),
  "group.badges.award": role("group", "groups"),
  "person.badges.read": derived("group.badges.award"),
  // Club budgets (P3.10): a group's budget follows keeping or reading its desk.
  "club.budget.read": role("club", "finance", true),
  "club.budget.manage": role("club", "finance", true),
  "group.budget.read": derived("group.cash_desk.read"),
  "group.budget.manage": derived("group.cash_desk.manage"),
  "club.public_pages.manage": role("club", "club"),
  "group.public_page.manage": role("group", "groups"),
  "club.public_marks.set": derived("group.public_page.manage"),
  "club.public_posts.publish": role("club", "club"),
  "group.public_posts.publish": role("group", "groups"),
  // Keeping the score, or being in a team that lets its members write.
  "group.public_posts.write": builtIn,
  "public_post.read": builtIn,
  "public_post.write": builtIn,
  "public_post.approve": derived("group.public_posts.publish"),
  "public_post.withdraw": builtIn,
  // Facility booking (P3.15, ADR 0079): requests are also read with
  // club.activities.read; asking for oneself is any member's (the API checks
  // the age and that the place allows it), a group's follows
  // group.activities.manage.
  "club.facilities.manage": role("club", "activities"),
  "club.bookings.decide": role("club", "activities"),
  "club.bookings.read": derived("club.bookings.decide"),
  "club.bookings.rent": builtIn,
  "booking_request.read": derived("club.bookings.decide"),
  "booking_request.decide": derived("club.bookings.decide"),
  "booking_request.cancel": derived("club.bookings.decide"),
  // The training library (P3.13): reading and writing follow planning activities.
  "club.training_library.read": derived("group.activities.manage"),
  "club.training_library.contribute": derived("group.activities.manage"),
  "club.training_library.manage": role("club", "activities"),
  // Held in a group (head coaches), it is for the whole library: items are the club's.
  "club.training_library.share": role("group", "activities"),
  "activity.training_plans.manage": derived("group.activities.manage"),
  // Operators
  "ops.backup.read": builtIn,
  "ops.plugins.manage": builtIn,
  "ops.applets.review": builtIn,
  "ops.shared_content.review": builtIn,
  "ops.sources.manage": builtIn,
  "ops.anti_abuse.manage": builtIn,
  "ops.hosting.manage": builtIn,
  // The operator console (P3.26): by capability, never by a club's role.
  "ops.overview.read": builtIn,
  "ops.clubs.read": builtIn,
  "ops.clubs.manage": builtIn,
  "ops.sessions.end": builtIn,
  "ops.jobs.read": builtIn,
  "ops.jobs.manage": builtIn,
  "ops.database.read": builtIn,
  "ops.operators.read": builtIn,
  "ops.operators.manage": builtIn,
  "ops.messages.read": builtIn,
  "ops.messages.send": builtIn,
  "ops.test_users.manage": builtIn,
  // Support (P3.26 part D).
  "club.support.manage": role("club", "club"),
  "club.support.access": derived("club.support.manage"),
  "ops.support.read": builtIn,
  "ops.support.handle": builtIn,
  "ops.suspensions.confirm": builtIn,
};

/** Permissions a role can hold, in catalogue order. */
export const ROLE_PERMISSIONS: readonly RolePermission[] = (
  Object.keys(PERMISSION_CATALOGUE) as RolePermission[]
).filter((p) => PERMISSION_CATALOGUE[p].kind === "role");

export const isRolePermission = (value: string): value is RolePermission =>
  PERMISSION_CATALOGUE[value as RolePermission]?.kind === "role";

/** The catalogue entry of a role permission. */
export function rolePermissionEntry(permission: RolePermission): RolePermissionEntry {
  const entry = PERMISSION_CATALOGUE[permission];
  if (entry.kind !== "role") throw new Error(`${permission} is not held through roles`);
  return entry;
}

/** Endpoint permissions missing from the catalogue (a test fails on any). */
export function uncataloguedPermissions(): Permission[] {
  return PERMISSIONS.filter((p) => !(p in PERMISSION_CATALOGUE));
}

// --- The built-in template (today's roles) -----------------------------------

/**
 * Roles that cannot be deleted, and their locked permissions: the club
 * manager administers roles (ADR 0018 lock-out guard), the chair recovers a
 * club without managers.
 */
export const LOCKED_ROLES = {
  // P1.15 decision 12: the person who assigns roles finds every member and
  // sees who is protected (not their details).
  club_manager: ["club.roles.manage", "club.people.protected"],
  chair: ["club.managers.claim"],
} as const satisfies Partial<Record<ClubRole, readonly RolePermission[]>>;

const ADMIN: readonly RolePermission[] = [
  "club.people.details",
  "club.people.protected",
  "club.members.read",
  "club.members.manage",
  "club.members.export",
  "club.members.add",
  "club.members.import",
  "club.join_requests.manage",
  "club.invitations.manage",
  "club.guardians.manage",
  "club.waitlists.read",
  "club.groups.archived.read",
  "club.activities.read",
  "group.members.read",
  "group.activities.read",
  "group.attendance.read",
  "activity.attendance.manage",
  "event.read",
  "event.registrations.read",
  "person.own_login.invite",
  "person.consents.read",
  "person.consents.manage",
  "group.consents.read",
  "person.history.read",
  "group.history.read",
  "activity.history.read",
  "event.history.read",
];

const BOARD: readonly RolePermission[] = [
  "club.members.read",
  "club.activities.read",
  "club.events.create",
];

const LEADER: readonly RolePermission[] = [
  "group.lead",
  "group.people.details",
  "person.consents.read",
  "group.consents.read",
];

const PLANNER: readonly RolePermission[] = [
  ...LEADER,
  "group.activities.manage",
  "activity.responses.read",
];

/** Template roles of the built-in club type: template key → scope and permissions. */
export const BUILT_IN_ROLE_TEMPLATE: Readonly<
  Record<
    ClubRole | GroupFunction,
    { scope: PermissionScope; permissions: readonly RolePermission[] }
  >
> = {
  // P1.15 A2 (decision 2026-11-08): the club manager administers the club
  // and access, not the day-to-day work of other roles (MANAGER_SPLIT).
  club_manager: {
    scope: "club",
    permissions: [
      "club.public_pages.manage",
      "club.public_posts.publish",
      "club.settings.update",
      "club.sizes.read",
      "club.roles.manage",
      "club.roles.read",
      "club.people.protected",
      "club.people.contact.edit",
      "club.members.read",
      "club.join_requests.manage",
      "club.invitations.manage",
      "club.waitlists.read",
      "club.groups.archived.read",
      "club.groups.create",
      "group.update",
      "group.owners.manage",
      "group.members.read",
      "group.members.manage",
      "group.waitlist.manage",
      "group.activities.read",
      "group.activities.manage",
      "club.activities.read",
      "club.locations.manage",
      "club.locations.create",
      "club.events.create",
      "event.read",
      "event.manage",
      "person.protection.set",
      "person.merge",
      "club.guardianships.end",
      "club.history.read",
      "club.audit.read",
      "group.history.read",
      "activity.history.read",
      "event.history.read",
      "club.profile_views.read",
      "club.profile_views.configure",
      "billing.subscription.read",
      "billing.subscription.change",
      "billing.account.manage",
      "billing.invoices.read",
      "club.channels.create",
      "club.documents.manage",
      "club.announcements.send",
      "club.carpools.manage",
      "club.duties.manage",
      "club.duty_types.manage",
      "club.plugins.manage",
      "club.automations.manage",
      "club.watches.read",
      "club.watches.manage",
      "club.grants.read",
      "club.background_checks.manage",
      "club.programmes.manage",
      "club.people.pictures.remove",
      "club.accounting.read",
      "club.accounting.sign_reopening",
      "club.payments.read",
      "club.fees.read",
      "club.match_formats.manage",
      "club.activity_profiles.manage",
      "club.facilities.manage",
      "club.bookings.decide",
      "club.training_library.manage",
      "club.training_library.share",
      "club.support.manage",
    ],
  },
  registrar: {
    scope: "club",
    permissions: [
      ...ADMIN,
      "club.people.contact.edit",
      "club.people.pictures.remove",
      "club.members.routine",
      "club.roles.read",
      "club.grants.read",
      "club.grants.report",
      "club.background_checks.manage",
      "club.background_checks.verify",
      "club.fees.read",
    ],
  },
  chair: {
    scope: "club",
    permissions: [
      ...BOARD,
      "club.managers.claim",
      "club.public_posts.publish",
      "club.roles.read",
      "club.channels.create",
      "club.announcements.send",
      "club.governing_documents.manage",
      "club.governing_documents.adopt",
      "club.accounting.read",
      "club.accounting.sign_reopening",
      "club.watches.read",
      "club.watches.manage",
      "club.cash_desks.read",
      "club.budget.read",
    ],
  },
  vice_chair: {
    scope: "club",
    permissions: [
      ...BOARD,
      "club.accounting.read",
      "club.watches.read",
      "club.cash_desks.read",
      "club.budget.read",
    ],
  },
  treasurer: {
    scope: "club",
    permissions: [
      ...BOARD,
      "billing.subscription.read",
      "billing.account.manage",
      "billing.invoices.read",
      "club.carpools.manage",
      "club.expenses.attest",
      "club.expenses.pay",
      "club.grants.read",
      "club.grants.report",
      "club.accounting.read",
      "club.accounting.manage",
      "club.accounting.close",
      "club.accounting.sign_reopening",
      "club.payments.read",
      "club.payments.manage",
      "club.fees.read",
      "club.fees.manage",
      "club.watches.read",
      "club.cash_desks.read",
      "club.cash_desks.manage",
      "club.budget.read",
      "club.budget.manage",
      // Installs automations within their own area (issue #39): installing
      // needs every permission the applet's triggers and actions need.
      "club.automations.manage",
    ],
  },
  secretary: {
    scope: "club",
    permissions: [
      ...BOARD,
      "club.public_posts.publish",
      "club.documents.manage",
      "club.announcements.send",
      "club.governing_documents.manage",
      "club.governing_documents.adopt",
      "club.watches.read",
      "club.watches.manage",
    ],
  },
  board_member: {
    scope: "club",
    permissions: [...BOARD, "club.accounting.read", "club.watches.read", "club.budget.read"],
  },
  deputy_board_member: { scope: "club", permissions: [...BOARD, "club.watches.read"] },
  // P3.5: the auditor reads the books and signs reopenings of adopted years
  // (as the auditor the club's reopening rule asks for).
  auditor: {
    scope: "club",
    permissions: [
      "club.accounting.read",
      "club.accounting.sign_reopening",
      "club.accounting.audit",
      "club.cash_desks.read",
      "club.budget.read",
    ],
  },
  nomination_committee: { scope: "club", permissions: [] },
  // Reports and safeguarding cases (P2.1 part B, ADR 0047 rule 7).
  safeguarding_officer: {
    scope: "club",
    permissions: ["club.safeguarding.handle", "club.background_checks.verify"],
  },
  // P3.31 (ADR 0091 decision 3): the cases and the logs, never the register.
  data_protection_contact: {
    scope: "club",
    permissions: ["club.privacy.cases.manage", "club.audit.read", "club.profile_views.read"],
  },
  communications: {
    scope: "club",
    permissions: [
      "club.announcements.send",
      "club.watches.read",
      "club.watches.manage",
      "club.public_pages.manage",
      "club.public_posts.publish",
    ],
  },
  staff: { scope: "club", permissions: [] },
  // Children create channels too (P2.1, ADR 0047: visible to their guardians and leaders).
  member: { scope: "group", permissions: ["group.participate", "group.channels.create"] },
  head_coach: {
    scope: "group",
    permissions: [
      ...PLANNER,
      "group.public_page.manage",
      "group.playing_time.manage",
      "group.match_score.record",
      "group.public_posts.publish",
      "group.badges.award",
      "group.channels.create",
      "group.channels.manage",
      "group.documents.manage",
      "group.announcements.send",
      "group.expenses.attest",
      "group.duties.manage",
      "group.sizes.read",
      "group.dietary.read",
      "group.jersey_numbers.manage",
      "group.people.pictures.remove",
      "group.fees.read",
      "group.cash_desk.read",
      "club.training_library.share",
    ],
  },
  assistant_coach: {
    scope: "group",
    permissions: [
      ...PLANNER,
      "group.playing_time.manage",
      "group.match_score.record",
      "group.public_posts.publish",
      "group.badges.award",
      "group.channels.create",
      "group.documents.manage",
      "group.announcements.send",
      "group.duties.manage",
      "group.sizes.read",
      "group.dietary.read",
      "group.jersey_numbers.manage",
    ],
  },
  team_manager: {
    scope: "group",
    permissions: [
      ...PLANNER,
      "group.public_page.manage",
      "group.match_score.record",
      "group.public_posts.publish",
      "group.channels.create",
      "group.documents.manage",
      "group.announcements.send",
      "group.expenses.attest",
      "group.duties.manage",
      "group.sizes.read",
      "group.dietary.read",
      "group.jersey_numbers.manage",
      "group.people.pictures.remove",
      "group.fees.read",
      "group.cash_desk.read",
      "group.cash_desk.manage",
    ],
  },
  physio: { scope: "group", permissions: LEADER },
  other_leader: { scope: "group", permissions: [...LEADER, "activity.responses.read"] },
};

/** The permissions of a template role (by key), for tests and the seed. */
export function templatePermissions(key: ClubRole | GroupFunction): readonly RolePermission[] {
  return BUILT_IN_ROLE_TEMPLATE[key].permissions;
}

/**
 * What owning a group gives (ADR 0019; the policies' `ownsGroup`), for the
 * no-escalation rule: an owner may give roles in their group whose
 * permissions are among these (P1.15 A2). Taking part and counting as a
 * leader are not powers and never block.
 */
export const OWNER_PERMISSIONS: readonly RolePermission[] = [
  "group.update",
  "group.members.read",
  "group.members.manage",
  "group.waitlist.manage",
  "group.activities.read",
  "group.activities.manage",
  "activity.responses.read",
  "activity.attendance.manage",
  "group.attendance.read",
  "group.people.details",
  "person.consents.read",
  "group.consents.read",
  "group.channels.create",
  "group.channels.manage",
  "group.documents.manage",
  "group.announcements.send",
  // P2.5: owners attest the group's expense claims (and appoint head coaches who do).
  "group.expenses.attest",
  // P2.6: owners plan the group's shifts and quotas.
  "group.duties.manage",
  // P2.11: owners see the group's sizes and give jersey numbers (and appoint coaches who do).
  "group.sizes.read",
  "group.jersey_numbers.manage",
  // P3.3: owners take an offensive picture of the group's members away.
  "group.people.pictures.remove",
  // P3.4: owners see the group's dietary needs (and appoint leaders who do).
  "group.dietary.read",
  // P3.7: owners see whether the group's players have paid (once the club turns it on).
  "group.fees.read",
  // P3.8: owners appoint head coaches who read the team cash desk; keeping it
  // (group.cash_desk.manage) is never theirs to give.
  "group.cash_desk.read",
  // P3.22: owners appoint coaches, who record playing time, and team
  // managers, who keep the score; owning a group
  // does not itself show it (ADR 0072 decision 7).
  "group.playing_time.manage",
  "group.match_score.record",
  // P3.23: owners see and give the group's badges, and appoint leaders who do.
  "group.badges.award",
  // P3.11: owners decide what their group shows, and appoint leaders who do.
  "group.public_page.manage",
  // P3.13 C: owners appoint head coaches, who share from the training library;
  // owning a group does not itself give it.
  "club.training_library.share",
  "group.public_posts.publish",
];
/**
 * Not powers over others: taking part, counting as a leader, and creating
 * chat channels (P2.1: participants, children included, create channels).
 */
export const NON_POWERS: readonly RolePermission[] = [
  "group.participate",
  "group.lead",
  "group.channels.create",
];

/**
 * Holding one of these a data protection officer would review their own
 * decisions (P3.31, ADR 0091 decision 4): the club's managers, the chair and
 * the treasurer. A warning, never a stop.
 */
export const OFFICER_CONFLICTS = {
  manager: "club.roles.manage",
  chair: "club.managers.claim",
  treasurer: "club.accounting.manage",
} as const satisfies Record<string, RolePermission>;

/**
 * The club manager's day-to-day permissions that moved to the registrar
 * (P1.15 A2, migration 0032): existing clubs' managers are told and can give
 * themselves the registrar role.
 */
export const MANAGER_SPLIT: readonly RolePermission[] = BUILT_IN_ROLE_TEMPLATE.registrar.permissions
  .filter((p) => !BUILT_IN_ROLE_TEMPLATE.club_manager.permissions.includes(p))
  .filter((p) => p !== "club.members.routine");
