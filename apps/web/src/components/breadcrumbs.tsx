// SPDX-License-Identifier: AGPL-3.0-only
// The breadcrumb trail of every page under a club or a group (P2.7b):
// Förening › Grupp › Sida, from the route, so a new page gets it by being
// there. Pages not in the map below show the trail without their own crumb.
// On narrow screens only the parent link shows ("‹ F2017").
import type { MessageKey } from "@laganda/i18n";
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { currentPath, getMyClubs } from "../server/data.ts";
import { ADMINISTRATION_SECTIONS, entryOf, partsFor, sectionOf } from "./sections.ts";

/** The page's crumb: the message key of the first path segment after the club. What has tabs: sections.ts. */
const CLUB_PAGES: Record<string, MessageKey> = {
  "activity-profiles": "profiles.admin.title",
  administration: "administration.title",
  announcements: "announcements.archive",
  audit: "audit.title",
  badges: "badges.title",
  billing: "billing.title",
  chats: "nav.chat",
  "data-protection": "dataProtection.title",
  duties: "duties.title",
  grants: "grants.title",
  groups: "nav.groups",
  history: "history.clubTitle",
  locations: "locations.title",
  look: "clubLook.title",
  managers: "managers.title",
  "match-formats": "matches.admin.title",
  payments: "administration.payments",
  plugins: "plugins.title",
  privacy: "privacy.clubTitle",
  "profile-views": "protection.profileViews",
  protected: "protection.protectedMembers",
  settings: "clubSettings.title",
};
/** Club pages reached from "Administration" (P2.7c): Förening › Administration › page. */
const ADMINISTRATION_PAGES = new Set([
  "activity-profiles",
  "audit",
  "badges",
  "billing",
  "data-protection",
  "duties",
  "grants",
  "history",
  "locations",
  "look",
  "match-formats",
  "payments",
  "plugins",
  "privacy",
  "profile-views",
  "protected",
  "settings",
]);
const GROUP_PAGES: Record<string, MessageKey> = {
  activities: "group.tabs.activities",
  announcements: "announcements.title",
  archive: "groupForm.archiveTitle",
  attendance: "attendance.summary",
  badges: "badges.title",
  bookings: "facilities.groupTitle",
  budget: "budgets.title",
  carpools: "carpool.stats",
  "cash-desk": "cashDesks.groupTitle",
  collection: "sections.collectionGroups",
  consents: "privacy.groupConsents",
  dietary: "dietary.link",
  documents: "documents.groupTitle",
  duties: "duties.title",
  edit: "groupForm.editTitle",
  fees: "fees.groupLink",
  history: "history.title",
  manage: "groupAdmin.title",
  match: "group.tabs.match",
  "member-details": "profiles.memberDetails.title",
  members: "group.members",
  money: "group.tabs.money",
  move: "sections.moveTitle",
  parts: "profiles.parts.title",
  "playing-time": "matches.season.title",
  profile: "profiles.group.title",
  programmes: "programmes.title",
  "public-page": "publicSiteAdmin.team.link",
  "public-posts": "publicSiteAdmin.team.posts.title",
  reached: "sections.reachedTitle",
  rules: "profiles.toolNames.rules",
  settings: "group.tabs.settings",
  sizes: "sizes.link",
  waitlist: "waitlist.tab",
  works: "profiles.toolNames.repertoire",
};
export async function Breadcrumbs({
  club,
  group,
}: {
  club: { id: string; name: string };
  group?: { id: string; name: string } | undefined;
}) {
  const [t, path, mine] = await Promise.all([getTranslations(), currentPath(), getMyClubs()]);
  const pathname = new URL(path, "https://internal.invalid").pathname;
  const base = group ? `/groups/${group.id}` : `/clubs/${club.id}`;
  const rest = pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : "";
  const segment = rest.split("/")[1];
  const here = !group && rest ? sectionOf(rest) : null;
  const pageKey = segment ? (group ? GROUP_PAGES : CLUB_PAGES)[segment] : undefined;
  const crumbs: { href: string; label: string }[] = [
    { href: `/clubs/${club.id}`, label: club.name },
    ...(group ? [{ href: base, label: group.name }] : []),
    ...(!group &&
    segment &&
    (ADMINISTRATION_PAGES.has(segment) || (here && ADMINISTRATION_SECTIONS.includes(here.section)))
      ? [{ href: `${base}/administration`, label: t("administration.title") }]
      : []),
  ];
  if (here) {
    const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
    const parts = partsFor(here.section, permissions);
    const entry = entryOf(here.section, parts);
    // A page below it can be for more people than the list it belongs to.
    if (parts.length > 0 || rest === entry.path) {
      crumbs.push({
        href: `${base}${entry.path}`,
        label: t(
          entry.path === here.part.path && here.part !== here.section.parts[0]
            ? here.part.label
            : entry.label,
        ),
      });
    }
    if (entry.path !== here.part.path && (parts.includes(here.part) || rest === here.part.path)) {
      crumbs.push({ href: `${base}${here.part.path}`, label: t(here.part.label) });
    }
  } else if (pageKey && segment) {
    // The chats of every club are one list.
    const href = !group && segment === "chats" ? "/me/chats" : `${base}/${segment}`;
    crumbs.push({ href, label: t(pageKey) });
  }
  const current = crumbs.findLastIndex((c) => c.href === pathname);
  const last = current === -1 ? crumbs.length : current + 1;
  const shown = crumbs.slice(0, last);
  if (shown.length <= 1 && current === 0) return null;
  const above = current > 0 ? crumbs[current - 1] : crumbs.at(-1);
  // The group's name with its tabs stands right below: then the way back is to the club.
  const parent = group && above?.href === base ? crumbs[0] : above;
  return (
    <nav aria-label={t("nav.breadcrumbs")} className="mb-4 text-sm" data-testid="breadcrumbs">
      {parent ? (
        <BackLink href={parent.href} className="sm:hidden">
          {parent.label}
        </BackLink>
      ) : null}
      <ol className="hidden flex-wrap items-center gap-1 sm:flex">
        {shown.map((c, i) => (
          <li key={c.href} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true">›</span> : null}
            {i === current ? (
              <span aria-current="page" className="font-medium">
                {c.label}
              </span>
            ) : (
              <a href={c.href} className="text-accent">
                {c.label}
              </a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
