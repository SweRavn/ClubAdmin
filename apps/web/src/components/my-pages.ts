// SPDX-License-Identifier: AGPL-3.0-only
// The pages about oneself: the submenu "Min profil" in the user menu and the
// links on /me/profile, so both have the same. A new page about oneself: here.
import type { MessageKey } from "@laganda/i18n";

/** Page: key, address below /me, name. In the menu a line separates the groups. */
export const MY_PAGES: readonly {
  title: MessageKey;
  pages: readonly (readonly [key: string, path: string, label: MessageKey])[];
}[] = [
  {
    title: "account.groups.me",
    pages: [
      ["profile", "profile", "account.details"],
      ["family", "family", "family.title"],
      ["sizes", "sizes", "sizes.title"],
      ["dietary", "dietary", "dietary.title"],
      ["payments", "payments", "payments.title"],
      ["roles", "roles", "rolesAdmin.myRoles"],
      ["background-checks", "background-checks", "account.backgroundChecks"],
    ],
  },
  {
    title: "account.groups.settings",
    pages: [
      ["language", "preferences", "userMenu.language"],
      ["notifications", "notifications/settings", "userMenu.notifications"],
      ["calendar", "calendar", "userMenu.calendar"],
    ],
  },
  {
    title: "account.groups.security",
    pages: [
      ["privacy", "privacy", "userMenu.privacy"],
      ["second-factor", "second-factor", "secondFactor.title"],
      ["sessions", "sessions", "userMenu.sessions"],
    ],
  },
];

/** The page an address belongs to, also pages below it (/me/family/<id>); undefined: none of them. */
export const myPageOf = (pathname: string): string | undefined =>
  MY_PAGES.flatMap((group) => group.pages).find(
    ([, path]) => pathname === `/me/${path}` || pathname.startsWith(`/me/${path}/`),
  )?.[0];
