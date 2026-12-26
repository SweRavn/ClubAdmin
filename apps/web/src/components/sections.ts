// SPDX-License-Identifier: AGPL-3.0-only
// The parts of a club that belong together: the main menu has one entry for
// each of the first ones, and their pages show the parts as tabs below the
// heading (page-heading.tsx, ADR 0055 rule 12). A new page of a club that
// belongs to one of them: here, and it has its tab. Each only for those who
// may open it; the pages check again.
import type { MessageKey } from "@laganda/i18n";
import type { EntitlementFeature, Permission } from "@laganda/shared";

export interface SectionPart {
  key: string;
  /** Below /clubs/<id>. */
  path: string;
  label: MessageKey;
  /** Any one of them shows it. */
  show: readonly Permission[];
  feature?: EntitlementFeature;
  /** Other addresses that belong to it. */
  also?: readonly string[];
  testId?: string;
}
export interface Section {
  key: string;
  label: MessageKey;
  parts: readonly SectionPart[];
}

/** The club's part of the main menu, in its order. "Administration" comes last (app-frame.tsx). */
export const MENU_SECTIONS: readonly Section[] = [
  {
    key: "calendar",
    label: "nav.calendar",
    parts: [
      {
        key: "calendar",
        path: "/calendar",
        label: "nav.calendar",
        show: ["club.activities.read"],
      },
      { key: "events", path: "/events", label: "events.title", show: ["club.events.read"] },
      {
        key: "facilities",
        path: "/facilities",
        label: "facilities.title",
        show: ["club.bookings.rent"],
      },
      {
        key: "programmes",
        path: "/programmes",
        label: "programmes.title",
        show: ["club.activities.read", "club.programmes.use"],
        also: ["/programme-templates"],
      },
    ],
  },
  {
    key: "members",
    label: "nav.members",
    parts: [
      {
        key: "members",
        path: "/members",
        label: "administration.register",
        show: ["club.members.read"],
      },
      {
        key: "join-requests",
        path: "/join-requests",
        label: "joinRequests.title",
        show: ["club.join_requests.manage"],
      },
      {
        key: "invitations",
        path: "/invitations",
        label: "invitations.title",
        show: ["club.invitations.manage"],
      },
      {
        key: "waitlists",
        path: "/waitlists",
        label: "waitlist.clubTitle",
        show: ["club.waitlists.read"],
      },
      {
        key: "sizes",
        path: "/sizes",
        label: "nav.sizes",
        show: ["club.sizes.read"],
        testId: "club-sizes-link",
      },
      {
        key: "duplicates",
        path: "/duplicates",
        label: "family.clubDuplicates.title",
        show: ["club.guardians.manage"],
        testId: "register-duplicates",
      },
    ],
  },
  {
    key: "club-announcements",
    label: "nav.clubAnnouncements",
    parts: [
      {
        key: "club-announcements",
        path: "/announcements",
        label: "nav.clubAnnouncements",
        show: ["club.announcements.send"],
      },
    ],
  },
  {
    key: "club-documents",
    label: "nav.clubDocuments",
    parts: [
      {
        key: "club-documents",
        path: "/documents",
        label: "nav.clubDocuments",
        show: ["club.documents.read"],
        also: ["/folders"],
      },
      {
        key: "governing",
        path: "/governing",
        label: "governing.title",
        show: ["club.documents.read"],
      },
      {
        key: "storage",
        path: "/storage",
        label: "documents.storage.title",
        show: ["club.documents.manage"],
      },
    ],
  },
  {
    key: "training",
    label: "training.title",
    parts: [
      {
        key: "training",
        path: "/training",
        label: "training.title",
        show: ["club.training_library.read"],
      },
    ],
  },
  {
    key: "expenses",
    label: "nav.expenses",
    parts: [
      { key: "expenses", path: "/expenses", label: "nav.expenses", show: ["club.expenses.read"] },
      {
        key: "payouts",
        path: "/payouts",
        label: "payouts.title",
        show: ["club.payout_batches.read"],
        testId: "expenses-payouts",
      },
    ],
  },
];

const BOOKS: readonly Permission[] = ["club.accounting.read"];
const FEES: readonly Permission[] = ["club.fees.manage"];

/** Reached from "Administration". */
export const ADMINISTRATION_SECTIONS: readonly Section[] = [
  {
    key: "accounting",
    label: "accounting.title",
    parts: [
      {
        key: "overview",
        path: "/accounting",
        label: "accounting.tabs.overview",
        show: ["club.accounting.read", "club.accounting.sign_reopening"],
      },
      {
        key: "vouchers",
        path: "/accounting/vouchers",
        label: "accounting.tabs.vouchers",
        show: BOOKS,
      },
      {
        key: "reports",
        path: "/accounting/reports",
        label: "accounting.tabs.reports",
        show: BOOKS,
      },
      {
        key: "accounts",
        path: "/accounting/accounts",
        label: "accounting.tabs.accounts",
        show: BOOKS,
      },
      {
        key: "objects",
        path: "/accounting/objects",
        label: "accounting.tabs.objects",
        show: BOOKS,
      },
    ],
  },
  {
    key: "budget",
    label: "budgets.title",
    parts: [
      {
        key: "overview",
        path: "/budget",
        label: "budgets.tabs.overview",
        show: ["club.budget.read", "club.budget.manage"],
      },
      {
        key: "categories",
        path: "/budget/categories",
        label: "budgets.tabs.categories",
        show: ["club.budget.read", "club.budget.manage"],
      },
    ],
  },
  {
    key: "fees",
    label: "fees.navLabel",
    parts: [
      {
        key: "overview",
        path: "/fees",
        label: "fees.tabs.overview",
        show: ["club.fees.read", ...FEES],
      },
      {
        key: "invoices",
        path: "/fees/invoices",
        label: "fees.tabs.invoices",
        show: ["club.fees.read", ...FEES],
      },
      {
        key: "credits",
        path: "/fees/credits",
        label: "fees.tabs.credits",
        show: ["club.fees.read", ...FEES],
      },
      { key: "plans", path: "/fees/plans", label: "fees.tabs.plans", show: FEES },
      { key: "runs", path: "/fees/runs", label: "fees.tabs.runs", show: FEES },
      { key: "reminders", path: "/fees/reminders", label: "fees.tabs.reminders", show: FEES },
      { key: "settings", path: "/fees/settings", label: "fees.tabs.settings", show: FEES },
    ],
  },
  {
    key: "cash-desks",
    label: "cashDesks.title",
    parts: [
      {
        key: "overview",
        path: "/cash-desks",
        label: "cashDesks.tabs.overview",
        show: ["club.cash_desks.read", "club.cash_desks.manage"],
      },
      {
        key: "categories",
        path: "/cash-desks/categories",
        label: "cashDesks.tabs.categories",
        show: ["club.cash_desks.read", "club.cash_desks.manage"],
      },
    ],
  },
  {
    key: "automations",
    label: "automations.title",
    parts: [
      {
        key: "installed",
        path: "/automations",
        label: "automations.tabs.installed",
        show: ["club.automations.manage"],
      },
      {
        key: "catalogue",
        path: "/automations/catalogue",
        label: "automations.tabs.catalogue",
        show: ["club.automations.manage"],
      },
      {
        key: "own",
        path: "/automations/applets",
        label: "automations.tabs.own",
        show: ["club.automations.manage"],
      },
    ],
  },
  {
    key: "watches",
    label: "watches.title",
    parts: [
      {
        key: "inbox",
        path: "/watches",
        label: "watches.inbox",
        show: ["club.watches.read"],
      },
      {
        key: "sources",
        path: "/watches/sources",
        label: "watches.sources",
        show: ["club.watches.read"],
      },
    ],
  },
  {
    key: "roles",
    label: "rolesAdmin.title",
    parts: [
      {
        key: "roles",
        path: "/roles",
        label: "administration.roleList",
        show: ["club.roles.read"],
      },
      {
        key: "matrix",
        path: "/roles/matrix",
        label: "roleMatrix.title",
        show: ["club.roles.read"],
      },
      {
        key: "administrators",
        path: "/administrators",
        label: "administrators.title",
        show: ["club.roles.read"],
        testId: "administrators-link",
      },
    ],
  },
  {
    key: "safeguarding",
    label: "safeguarding.nav",
    parts: [
      {
        key: "cases",
        path: "/safeguarding",
        label: "safeguarding.title",
        show: ["club.safeguarding.handle"],
      },
      {
        key: "background-checks",
        path: "/safeguarding/background-checks",
        label: "backgroundChecks.title",
        show: ["club.background_checks.manage", "club.background_checks.verify"],
        testId: "open-background-checks",
      },
    ],
  },
  {
    key: "public-site",
    label: "administration.publicSite",
    parts: [
      {
        key: "public-site",
        path: "/public-site",
        label: "administration.publicSite",
        show: ["club.public_pages.manage"],
        feature: "public_pages",
      },
      {
        key: "public-posts",
        path: "/public-posts",
        label: "administration.publicPosts",
        show: ["club.public_posts.publish"],
        feature: "public_pages",
      },
    ],
  },
];

const below = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** How well a part fits an address below /clubs/<id> (the longest match wins); 0: not at all. */
const fit = (part: SectionPart, path: string): number =>
  Math.max(0, ...[part.path, ...(part.also ?? [])].map((p) => (below(path, p) ? p.length : 0)));

/** The part of the sections an address below /clubs/<id> belongs to. */
export function sectionOf(
  path: string,
  sections: readonly Section[] = [...MENU_SECTIONS, ...ADMINISTRATION_SECTIONS],
): { section: Section; part: SectionPart } | null {
  let best: { section: Section; part: SectionPart } | null = null;
  let length = 0;
  for (const section of sections) {
    for (const part of section.parts) {
      const n = fit(part, path);
      if (n > length) [best, length] = [{ section, part }, n];
    }
  }
  return best;
}

/** The parts someone may open. */
export function partsFor(
  section: Section,
  permissions: readonly string[],
  has: (feature: EntitlementFeature) => boolean = () => true,
): readonly SectionPart[] {
  return section.parts.filter(
    (p) => p.show.some((x) => permissions.includes(x)) && (!p.feature || has(p.feature)),
  );
}

/**
 * Where a section begins for someone who may open these parts of it. With
 * only one that is not its first, it is called what it leads to.
 */
export const entryOf = (
  section: Section,
  parts: readonly SectionPart[],
): { path: string; label: MessageKey } => {
  const first = parts[0] ?? section.parts[0]!;
  const alone = parts.length === 1 && first !== section.parts[0];
  return { path: first.path, label: alone ? first.label : section.label };
};
