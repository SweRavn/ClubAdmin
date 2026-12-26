// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration page (P2.7c): which links it has, for whom, and
// whether the viewer changes something there or only reads.
import type { MessageKey } from "@laganda/i18n";
import type { EntitlementFeature, Permission } from "@laganda/shared";

/** They make the "Administration" tab show: any one of them gives at least one link on the page. */
export const ADMINISTRATION_PERMISSIONS: ReadonlySet<string> = new Set([
  "club.members.read",
  "club.join_requests.manage",
  "club.invitations.manage",
  "club.waitlists.read",
  "club.guardians.manage",
  "club.members.import",
  "club.roles.read",
  "club.roles.manage",
  "club.managers.claim",
  "club.settings.update",
  "club.setup.manage",
  "club.support.manage",
  "club.activity_profiles.manage",
  "club.match_formats.manage",
  "club.locations.manage",
  "club.locations.create",
  "club.facilities.manage",
  "club.bookings.decide",
  "club.duties.read",
  "club.duty_types.manage",
  "club.plugins.manage",
  "club.grants.read",
  "club.accounting.read",
  "club.accounting.sign_reopening",
  "club.payments.read",
  "club.fees.read",
  "club.fees.manage",
  "club.payout_batches.read",
  "club.cash_desks.read",
  "club.cash_desks.manage",
  "club.budget.read",
  "club.budget.manage",
  "club.automations.manage",
  "club.watches.read",
  "billing.subscription.read",
  "club.documents.manage",
  "club.audit.read",
  "club.history.read",
  "club.profile_views.read",
  "club.safeguarding.handle",
  "club.privacy.cases.manage",
  "club.background_checks.manage",
  "club.background_checks.verify",
  "club.look.manage",
  "club.public_pages.manage",
  "club.public_posts.publish",
]);

export interface AdministrationLink {
  key: string;
  /** Below /clubs/<id>. */
  path: string;
  label: MessageKey;
  /** Any one of them shows the link. */
  show: readonly Permission[];
  /** Any one of them may change something there; without, the page is only read. */
  manage: readonly Permission[];
  /** What the installation or the club's plan must have; "billing": BILLING_ENABLED. */
  feature?: EntitlementFeature | "billing";
}
export interface AdministrationSection {
  key: string;
  title: MessageKey;
  links: readonly AdministrationLink[];
}

export const ADMINISTRATION: readonly AdministrationSection[] = [
  {
    key: "members",
    title: "administration.members",
    links: [
      {
        key: "register",
        path: "/members",
        label: "administration.register",
        show: ["club.members.read"],
        manage: [
          "club.members.add",
          "club.members.import",
          "club.members.manage",
          "club.guardians.manage",
        ],
      },
      {
        key: "join-requests",
        path: "/join-requests",
        label: "administration.joinRequests",
        show: ["club.join_requests.manage"],
        manage: ["club.join_requests.manage"],
      },
      {
        key: "invitations",
        path: "/invitations",
        label: "administration.invitations",
        show: ["club.invitations.manage"],
        manage: ["club.invitations.manage"],
      },
      // Lists the queues; each is handled on its group's page.
      {
        key: "waitlists",
        path: "/waitlists",
        label: "administration.waitlists",
        show: ["club.waitlists.read"],
        manage: [],
      },
      {
        key: "duplicates",
        path: "/duplicates",
        label: "administration.duplicates",
        show: ["club.guardians.manage"],
        manage: ["club.guardians.manage"],
      },
      {
        key: "import",
        path: "/members/import",
        label: "administration.import",
        show: ["club.members.import"],
        manage: ["club.members.import"],
      },
    ],
  },
  {
    key: "roles",
    title: "administration.roles",
    links: [
      {
        key: "matrix",
        path: "/roles/matrix",
        label: "administration.matrix",
        show: ["club.roles.read"],
        manage: ["club.roles.manage"],
      },
      {
        key: "roles",
        path: "/roles",
        label: "administration.roleList",
        show: ["club.roles.read"],
        manage: ["club.roles.manage"],
      },
      {
        key: "who-can",
        path: "/roles#who-can",
        label: "administration.whoCan",
        show: ["club.roles.read"],
        manage: [],
      },
      {
        key: "administrators",
        path: "/administrators",
        label: "administration.administrators",
        show: ["club.roles.read"],
        manage: [],
      },
    ],
  },
  {
    key: "club",
    title: "administration.club",
    links: [
      {
        key: "activity",
        path: "/activity-profiles",
        label: "administration.activity",
        show: ["club.activity_profiles.manage"],
        manage: ["club.activity_profiles.manage"],
      },
      {
        key: "settings",
        path: "/settings",
        label: "administration.settings",
        show: ["club.settings.update"],
        manage: ["club.settings.update"],
      },
      {
        key: "look",
        path: "/look",
        label: "clubLook.title",
        show: ["club.look.manage"],
        manage: ["club.look.manage"],
      },
      {
        key: "setup",
        path: "/setup",
        label: "administration.setup",
        show: ["club.setup.manage"],
        manage: ["club.setup.manage"],
      },
      {
        key: "support",
        path: "/support",
        label: "administration.support",
        show: ["club.support.manage"],
        manage: ["club.support.manage"],
      },
      {
        key: "public-site",
        path: "/public-site",
        label: "administration.publicSite",
        show: ["club.public_pages.manage"],
        manage: ["club.public_pages.manage"],
        feature: "public_pages",
      },
      {
        key: "public-posts",
        path: "/public-posts",
        label: "administration.publicPosts",
        show: ["club.public_posts.publish"],
        manage: ["club.public_posts.publish"],
        feature: "public_pages",
      },
    ],
  },
  {
    key: "activities",
    title: "administration.activities",
    links: [
      {
        key: "locations",
        path: "/locations",
        label: "administration.locations",
        show: ["club.locations.manage", "club.locations.create"],
        manage: ["club.locations.manage", "club.locations.create"],
      },
      {
        key: "facilities",
        path: "/facilities",
        label: "administration.facilities",
        show: ["club.facilities.manage", "club.bookings.decide"],
        manage: ["club.facilities.manage", "club.bookings.decide"],
        feature: "facility_booking",
      },
      {
        key: "duties",
        path: "/duties",
        label: "administration.duties",
        show: ["club.duties.read", "club.duty_types.manage"],
        manage: ["club.duty_types.manage"],
      },
      {
        key: "match-formats",
        path: "/match-formats",
        label: "administration.matchFormats",
        show: ["club.match_formats.manage"],
        manage: ["club.match_formats.manage"],
      },
    ],
  },
  {
    key: "money",
    title: "administration.money",
    links: [
      {
        key: "accounting",
        path: "/accounting",
        label: "administration.accounting",
        show: ["club.accounting.read", "club.accounting.sign_reopening"],
        manage: ["club.accounting.manage", "club.accounting.close"],
      },
      {
        key: "budget",
        path: "/budget",
        label: "administration.budget",
        show: ["club.budget.read", "club.budget.manage"],
        manage: ["club.budget.manage"],
        feature: "finance",
      },
      {
        key: "fees",
        path: "/fees",
        label: "administration.fees",
        show: ["club.fees.read", "club.fees.manage"],
        manage: ["club.fees.manage"],
      },
      {
        key: "payments",
        path: "/payments",
        label: "administration.payments",
        show: ["club.payments.read"],
        manage: ["club.payments.manage"],
      },
      {
        key: "payouts",
        path: "/payouts",
        label: "payouts.title",
        show: ["club.payout_batches.read"],
        manage: ["club.expenses.pay"],
      },
      {
        key: "cash-desks",
        path: "/cash-desks",
        label: "administration.cashDesks",
        show: ["club.cash_desks.read", "club.cash_desks.manage"],
        manage: ["club.cash_desks.manage"],
      },
      {
        key: "grants",
        path: "/grants",
        label: "administration.grants",
        show: ["club.grants.read"],
        manage: ["club.grants.report"],
      },
      {
        key: "billing",
        path: "/billing",
        label: "administration.billing",
        show: ["billing.subscription.read"],
        manage: ["billing.subscription.change", "billing.account.manage"],
        feature: "billing",
      },
    ],
  },
  {
    key: "tools",
    title: "administration.tools",
    links: [
      {
        key: "plugins",
        path: "/plugins",
        label: "administration.plugins",
        show: ["club.plugins.manage"],
        manage: ["club.plugins.manage"],
      },
      {
        key: "automations",
        path: "/automations",
        label: "administration.automations",
        show: ["club.automations.manage"],
        manage: ["club.automations.manage"],
      },
      {
        key: "watches",
        path: "/watches",
        label: "administration.watches",
        show: ["club.watches.read"],
        manage: ["club.watches.manage"],
      },
      {
        key: "storage",
        path: "/storage",
        label: "administration.storage",
        show: ["club.documents.manage"],
        manage: ["club.documents.manage"],
      },
    ],
  },
  {
    key: "privacy",
    title: "administration.privacy",
    links: [
      {
        key: "privacy",
        path: "/privacy",
        label: "administration.privacyPage",
        show: ["club.read"],
        manage: [],
      },
      {
        key: "audit",
        path: "/audit",
        label: "administration.audit",
        show: ["club.audit.read"],
        manage: [],
      },
      {
        key: "history",
        path: "/history?scope=club",
        label: "administration.history",
        show: ["club.history.read"],
        manage: [],
      },
      {
        key: "protected",
        path: "/protected",
        label: "administration.protected",
        show: ["club.profile_views.read"],
        manage: [],
      },
      {
        key: "profile-views",
        path: "/profile-views",
        label: "administration.profileViews",
        show: ["club.profile_views.read"],
        manage: [],
      },
      // Questions about personal data (P3.31): the managers choose who
      // answers them, and answer them when nobody is chosen.
      {
        key: "data-protection",
        path: "/data-protection",
        label: "dataProtection.title",
        show: ["club.privacy.cases.manage", "club.roles.manage", "club.managers.claim"],
        manage: ["club.privacy.cases.manage", "club.roles.manage", "club.managers.claim"],
      },
      {
        key: "safeguarding",
        path: "/safeguarding",
        label: "administration.safeguarding",
        show: ["club.safeguarding.handle"],
        manage: ["club.safeguarding.handle"],
      },
      {
        key: "background-checks",
        path: "/safeguarding/background-checks",
        label: "backgroundChecks.title",
        show: ["club.background_checks.manage", "club.background_checks.verify"],
        manage: ["club.background_checks.manage", "club.background_checks.verify"],
      },
    ],
  },
];

/** What the viewer sees there: "manage" where they may change something, "view" where they only read. */
export function administrationFor(
  permissions: readonly string[],
  has: (feature: NonNullable<AdministrationLink["feature"]>) => boolean,
) {
  const may = (any: readonly string[]) => any.some((p) => permissions.includes(p));
  return ADMINISTRATION.map((section) => ({
    ...section,
    links: section.links
      .filter((l) => may(l.show) && (!l.feature || has(l.feature)))
      .map((l) => ({ ...l, kind: may(l.manage) ? ("manage" as const) : ("view" as const) })),
  })).filter((section) => section.links.length > 0);
}
