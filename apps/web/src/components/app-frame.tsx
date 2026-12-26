// SPDX-License-Identifier: AGPL-3.0-only
// The frame around every signed-in page: top bar with the club switcher,
// main navigation, "viewing as" switcher and user menu; the development and
// "viewing as" banners. On a phone the top bar is one row, and the main
// navigation opens from "Mer" in the bar at the bottom (ADR 0055, rule 13):
// the same elements, placed by @laganda/ui/frame.css. Data comes from /me, /me/clubs and /me/wards, read in
// parallel.

import { helpHome } from "@laganda/help";
import { isProductLook } from "@laganda/shared";
import {
  BrandMark,
  ClubSwitcher,
  formatDateTime,
  Menu,
  type MenuItem,
  personLabel,
} from "@laganda/ui";
import { PhoneBar } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getMenuClub, getPageLook } from "../server/context.ts";
import {
  currentPath,
  getMe,
  getMyClubs,
  getMyWards,
  getUnreadCount,
  requireSession,
} from "../server/data.ts";
import { ActionForm } from "./action-form.tsx";
import { ADMINISTRATION_PERMISSIONS } from "./administration.ts";
import { FunctionSearch } from "./function-search/box.tsx";
import { MY_PAGES, myPageOf } from "./my-pages.ts";
import { entryOf, MENU_SECTIONS, partsFor, sectionOf } from "./sections.ts";
import { wardEntries } from "./ward-labels.ts";

export const LOGOUT_FORM = "logout-form";
export const VIEWING_AS_FORM = "viewing-as-form";
const ALL_CLUBS_FORM = "all-clubs-form";
/** The main navigation, opened from the phone's bar. */
const MENU = "menu";
/** What a phone always shows, as the app's tabs; the rest is under "Mer". */
const PLACES: ReadonlySet<string> = new Set(["home", "chat", "announcements"]);

interface NavItem {
  key: string;
  href: string;
  label: string;
  current: boolean;
}

export async function AppFrame({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const [t, locale, timeZone, me, clubs, wards, club, path, unread, look] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMe(),
    getMyClubs(),
    getMyWards(),
    getMenuClub(),
    currentPath(),
    getUnreadCount(),
    getPageLook(),
  ]);
  const csrf = session.record.csrf;
  const pathname = new URL(path, "https://internal.invalid").pathname;
  // My clubs, and my children's that I am not in myself.
  const choices = [
    ...clubs.clubs.map((c) => c.club),
    ...wards.wards.flatMap((w) => w.clubs ?? []),
  ].filter((c, i, every) => every.findIndex((other) => other.id === c.id) === i);
  const actingFor = wards.wards.filter((w) => w.rights.includes("act_on_behalf"));
  const viewingAs = actingFor.find((w) => w.person.id === session.record.viewingAs) ?? null;
  const myName = personLabel(me.person);

  // Two rows (ADR 0055, rule 12): what is one's own, and below it the chosen club.
  const mine: NavItem[] = [
    // Home is "Mitt schema" too (P2.7d): an activity's page belongs to it.
    {
      key: "home",
      href: "/",
      label: t("nav.home"),
      current: pathname === "/" || pathname.startsWith("/activit"),
    },
    // "Mina chattar" (P2.1): every chat across clubs and groups.
    {
      key: "chat",
      href: "/me/chats",
      label: t("nav.chat"),
      current: pathname.startsWith("/me/chats") || /^\/clubs\/[^/]+\/chats/.test(pathname),
    },
    // "Anslagstavlan" (P2.3): the announcements of the viewer's clubs and groups.
    {
      key: "announcements",
      href: "/me/announcements",
      label: t("nav.announcements"),
      current:
        pathname.startsWith("/me/announcements") ||
        /^\/clubs\/[^/]+\/announcements\/[0-9a-f-]{36}/.test(pathname),
    },
    // "Mina uppgifter" (P2.4): the viewer's and their children's action items.
    {
      key: "tasks",
      href: "/me/tasks",
      label: t("nav.tasks"),
      current: pathname.startsWith("/me/tasks"),
    },
    // "Mina samåkningar" (P2.5): the viewer's drives and their family's seats.
    {
      key: "carpools",
      href: "/me/carpools",
      label: t("nav.carpools"),
      current: pathname.startsWith("/me/carpools") || pathname.startsWith("/me/expenses"),
    },
    // "Mina dokument" (P2.2): the newest files of the viewer's groups and clubs.
    {
      key: "documents",
      href: "/me/documents",
      label: t("nav.documents"),
      current: pathname.startsWith("/me/documents"),
    },
  ];
  // The chosen club's pages, on every page (context.ts): no page may take
  // them away. Only "Alla föreningar" in the switcher does. What belongs
  // together has one entry and tabs on its pages (sections.ts).
  const ofClub: NavItem[] = [];
  if (club) {
    const base = `/clubs/${club.id}`;
    const permissions = club.mine?.permissions ?? [];
    const path = pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
    const here = path ? sectionOf(path, MENU_SECTIONS) : null;
    const sections = MENU_SECTIONS.flatMap((section) => {
      const parts = partsFor(section, permissions);
      return parts.length > 0 ? [{ section, parts }] : [];
    });
    const inMenu = sections.some((s) => s.section === here?.section);
    ofClub.push(
      { key: "club", href: base, label: t("nav.club"), current: pathname === base },
      {
        key: "groups",
        href: `${base}/groups`,
        label: t("nav.groups"),
        current: pathname.startsWith(`${base}/groups`) || pathname.startsWith("/groups/"),
      },
      ...sections.map(({ section, parts }) => ({
        key: section.key,
        href: `${base}${entryOf(section, parts).path}`,
        label: t(entryOf(section, parts).label),
        current:
          // An announcement opened from the board belongs to the board.
          (here?.section === section && !mine[2]!.current) ||
          (section.key === "calendar" && /^\/(events|booking-requests)\//.test(pathname)),
      })),
    );
    // The club's administration in one place (P2.7c): places, roles,
    // settings, money, logs and the rest are there.
    if (permissions.some((p) => ADMINISTRATION_PERMISSIONS.has(p))) {
      ofClub.push({
        key: "administration",
        href: `${base}/administration`,
        label: t("administration.nav"),
        current:
          path !== null &&
          !inMenu &&
          !ofClub.some((item) => item.current) &&
          !/^\/(chats|announcements)(\/|$)/.test(path),
      });
    }
  }

  // What is about oneself is a submenu of its own; the same list as on /me/profile.
  const myPage = myPageOf(pathname);
  const userMenu: MenuItem[] = [
    {
      kind: "sub",
      key: "me",
      label: t("userMenu.profile"),
      current: myPage !== undefined,
      items: MY_PAGES.map((group) =>
        group.pages.map(([key, path, label]) => ({
          label: t(label),
          href: `/me/${path}`,
          ...(key === myPage ? { current: true } : {}),
        })),
      ),
    },
    // Only for those who run the installation (P3.26); the console asks the API itself.
    ...(me.operator
      ? [
          {
            kind: "link" as const,
            key: "ops",
            label: t("ops.title"),
            href: "/ops",
            ...(pathname === "/ops" || pathname.startsWith("/ops/") ? { current: true } : {}),
          },
        ]
      : []),
    { kind: "link", key: "help", label: t("userMenu.help"), href: helpHome(locale) },
    {
      kind: "link",
      key: "about",
      label: t("userMenu.about"),
      href: "/about",
      ...(pathname === "/about" ? { current: true } : {}),
    },
    { kind: "separator", key: "sep" },
    { kind: "submit", key: "logout", label: t("userMenu.logout"), form: LOGOUT_FORM },
  ];

  const viewable = [
    { id: "", label: `${t("viewingAs.self")} (${myName})` },
    ...wardEntries(actingFor, {
      noClub: t("viewingAs.noClub"),
      possibleDuplicate: t("viewingAs.possibleDuplicate"),
    }),
  ];

  return (
    <>
      <header
        className={`border-club-line bg-surface print:hidden ${look && !isProductLook(look) ? "border-b-4" : "border-b"}`}
      >
        <div className="topbar">
          <a href="/">
            <BrandMark look={look} />
            <span>{t("common.appName")}</span>
          </a>
          {choices.length > 0 ? (
            <span className="tb-club">
              <ClubSwitcher
                clubs={choices.map((c) => ({ id: c.id, name: c.name, href: `/clubs/${c.id}` }))}
                currentId={club?.id ?? null}
                label={t("clubSwitcher.label", { club: club?.name ?? t("clubSwitcher.all") })}
                placeholder={club?.name ?? t("clubSwitcher.all")}
                prefix={t("clubSwitcher.prefix")}
                all={{ label: t("clubSwitcher.all"), form: ALL_CLUBS_FORM }}
                logo={look?.logo?.small}
              />
            </span>
          ) : null}
          <FunctionSearch
            clubId={club?.id ?? null}
            locale={locale}
            texts={{
              label: t("functionSearch.label"),
              placeholder: t("functionSearch.placeholder"),
              functions: t("functionSearch.functions"),
              help: t("functionSearch.help"),
              loading: t("functionSearch.loading"),
              failed: t("functionSearch.failed"),
              none: t("functionSearch.none"),
              count: [0, 1, 2].map((count) =>
                t("functionSearch.count", { count }).replace("2", "#"),
              ) as [string, string, string],
            }}
          />
          {/* Two rows of their own. On a phone a sheet, the same two lists with their names. */}
          <nav id={MENU} popover="auto" aria-label={t("nav.label")} className="mainmenu">
            {[mine, ofClub].map((items, i) =>
              items.length > 0 ? (
                <ul
                  key={i}
                  aria-label={i === 0 ? t("nav.mine") : club?.name}
                  className="mainnav sidescroll"
                >
                  {items.map((item) => (
                    <li key={item.key} {...(PLACES.has(item.key) ? { className: "place" } : {})}>
                      <a
                        href={item.href}
                        {...(item.current ? { "aria-current": "page" } : {})}
                        data-testid={`nav-${item.key}`}
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null,
            )}
            {actingFor.length > 0 ? (
              <div role="group" aria-label={t("viewingAs.label")} className="mainnav viewas">
                {viewable.map((w) => (
                  <button
                    key={w.id}
                    type="submit"
                    form={VIEWING_AS_FORM}
                    name="personId"
                    value={w.id}
                    {...(w.id === (viewingAs?.person.id ?? "") ? { "aria-current": "true" } : {})}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            ) : null}
          </nav>
          <div>
            <a
              href="/me/notifications"
              aria-label={t("notifications.bell", { count: unread ?? 0 })}
              {...(pathname.startsWith("/me/notifications") ? { "aria-current": "page" } : {})}
              data-testid="notifications-bell"
              className="i-bell"
            >
              {unread ? (
                <span aria-hidden="true" data-testid="notifications-badge">
                  {unread >= 100 ? "99+" : unread}
                </span>
              ) : null}
            </a>
            {/* On a phone the same choice is in the menu under "Mer". */}
            {actingFor.length > 0 ? (
              <span className="tb-as">
                <Menu
                  label={t("viewingAs.label")}
                  testId="viewing-as"
                  trigger={
                    <span className="truncate">
                      {t("viewingAs.label")}
                      {": "}
                      {viewingAs ? personLabel(viewingAs.person) : t("viewingAs.self")}
                    </span>
                  }
                  items={viewable.map((w): MenuItem => ({
                    kind: "submit",
                    key: w.id || "self",
                    label: w.label,
                    form: VIEWING_AS_FORM,
                    name: "personId",
                    value: w.id,
                  }))}
                />
              </span>
            ) : null}
            <span className="tb-me">
              <Menu
                label={t("userMenu.label")}
                testId="user-menu"
                trigger={<span className="truncate">{myName}</span>}
                items={userMenu}
              />
            </span>
          </div>
        </div>
      </header>
      {session.record.devAuth ? (
        <p
          role="status"
          data-testid="dev-banner"
          className="bg-notice px-4 py-1 text-center text-sm text-notice-fg"
        >
          {t("devBanner", { name: myName })}
        </p>
      ) : null}
      {viewingAs ? (
        <div
          role="status"
          data-testid="viewing-as-banner"
          className="viewbar flex flex-wrap items-center justify-center gap-3 bg-viewing-as px-4 py-2 text-sm text-viewing-as-fg"
        >
          <span>{t("viewingAs.banner", { name: personLabel(viewingAs.person) })}</span>
          <button
            type="submit"
            form={VIEWING_AS_FORM}
            name="personId"
            value=""
            className="rounded-md border border-viewing-as-fg px-2 py-0.5"
          >
            {t("viewingAs.stop")}
          </button>
        </div>
      ) : null}
      {me.pendingDeletion ? (
        <div
          role="status"
          data-testid="deletion-banner"
          className="flex flex-wrap items-center justify-center gap-3 bg-notice px-4 py-2 text-sm text-notice-fg"
        >
          <span>
            {t("privacy.deletion.banner", {
              date: formatDateTime(me.pendingDeletion.scheduledFor, {
                locale,
                timeZone,
                dateStyle: "long",
              }),
            })}
          </span>
          <ActionForm action="cancel-deletion" back={path}>
            <button
              type="submit"
              className="rounded-md border border-notice-fg px-2 py-0.5"
              data-testid="banner-cancel-deletion"
            >
              {t("privacy.deletion.bannerCancel")}
            </button>
          </ActionForm>
        </div>
      ) : null}
      <form id={LOGOUT_FORM} method="post" action="/auth/logout" hidden>
        <input type="hidden" name="csrf" value={csrf} />
      </form>
      <form id={ALL_CLUBS_FORM} method="post" action="/me/current-club" hidden>
        <input type="hidden" name="csrf" value={csrf} />
      </form>
      <form id={VIEWING_AS_FORM} method="post" action="/me/viewing-as" hidden>
        <input type="hidden" name="csrf" value={csrf} />
        <input type="hidden" name="returnTo" value={path} />
      </form>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        {children}
      </main>
      <PhoneBar
        label={t("nav.places")}
        items={mine.filter((item) => PLACES.has(item.key))}
        more={{
          label: t("nav.more"),
          opens: MENU,
          current: [...mine, ...ofClub].some((item) => item.current && !PLACES.has(item.key)),
        }}
      />
    </>
  );
}
