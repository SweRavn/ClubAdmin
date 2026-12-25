// SPDX-License-Identifier: AGPL-3.0-only
// The frame around every signed-in page: top bar with the club switcher,
// main navigation, "viewing as" switcher and user menu; the development and
// "viewing as" banners. Data comes from /me, /me/clubs and /me/wards, read in
// parallel.

import { helpHome } from "@laganda/help";
import { ClubSwitcher, formatDateTime, Menu, type MenuItem, personLabel } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getMenuClub } from "../server/context.ts";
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
import { wardEntries } from "./ward-labels.ts";

export const LOGOUT_FORM = "logout-form";
export const VIEWING_AS_FORM = "viewing-as-form";
const ALL_CLUBS_FORM = "all-clubs-form";

/** The club pages that belong to "Administration" (the tab is current there). */
const ADMINISTRATION_PATH =
  /^\/(administration|administrators|audit|billing|duplicates|grants|history|invitations|locations|plugins|privacy|profile-views|protected|roles|settings|storage|waitlists)(\/|$)/;

export async function AppFrame({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const [t, locale, timeZone, me, clubs, wards, club, path, unread] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMe(),
    getMyClubs(),
    getMyWards(),
    getMenuClub(),
    currentPath(),
    getUnreadCount(),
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

  const nav: { key: string; href: string; label: string; current: boolean }[] = [
    // Home is "Mitt schema" too (P2.7d): an activity's page belongs to it.
    {
      key: "home",
      href: "/",
      label: t("nav.home"),
      current: pathname === "/" || pathname.startsWith("/activit"),
    },
    // "Mina kanaler" (P2.1): every chat across clubs and groups.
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
  // them away. Only "Alla föreningar" in the switcher does.
  if (club) {
    nav.push({
      key: "groups",
      href: `/clubs/${club.id}/groups`,
      label: t("nav.groups"),
      current: pathname.startsWith(`/clubs/${club.id}/groups`) || pathname.startsWith("/groups/"),
    });
    if (club.mine?.permissions.includes("club.events.read")) {
      nav.push({
        key: "events",
        href: `/clubs/${club.id}/events`,
        label: t("nav.events"),
        current: pathname.startsWith(`/clubs/${club.id}/events`) || pathname.startsWith("/events/"),
      });
    }
    if (club.mine?.permissions.includes("club.announcements.send")) {
      nav.push({
        key: "club-announcements",
        href: `/clubs/${club.id}/announcements`,
        label: t("nav.clubAnnouncements"),
        current:
          pathname === `/clubs/${club.id}/announcements` ||
          pathname.startsWith(`/clubs/${club.id}/announcements/new`),
      });
    }
    if (club.mine?.permissions.includes("club.documents.read")) {
      nav.push({
        key: "club-documents",
        href: `/clubs/${club.id}/documents`,
        label: t("nav.clubDocuments"),
        current:
          pathname.startsWith(`/clubs/${club.id}/documents`) ||
          pathname.startsWith(`/clubs/${club.id}/folders`) ||
          pathname.startsWith(`/clubs/${club.id}/storage`),
      });
    }
    // Governing documents (P2.4): the club's series, read by its members.
    if (club.mine?.permissions.includes("club.documents.read")) {
      nav.push({
        key: "governing",
        href: `/clubs/${club.id}/governing`,
        label: t("nav.governing"),
        current: pathname.startsWith(`/clubs/${club.id}/governing`),
      });
    }
    // The club's places that are booked (P3.15): when they are taken, and asking for a time.
    if (club.mine?.permissions.includes("club.bookings.rent")) {
      nav.push({
        key: "facilities",
        href: `/clubs/${club.id}/facilities`,
        label: t("nav.facilities"),
        current:
          pathname.startsWith(`/clubs/${club.id}/facilities`) ||
          pathname.startsWith("/booking-requests/"),
      });
    }
    // The training library (P3.13): those who plan a group's activities.
    if (club.mine?.permissions.includes("club.training_library.read")) {
      nav.push({
        key: "training",
        href: `/clubs/${club.id}/training`,
        label: t("training.title"),
        current: pathname.startsWith(`/clubs/${club.id}/training`),
      });
    }
    // Expense claims to attest (P2.5): the club's and groups' attesters.
    if (club.mine?.permissions.includes("club.expenses.read")) {
      nav.push({
        key: "expenses",
        href: `/clubs/${club.id}/expenses`,
        label: t("nav.expenses"),
        current:
          pathname.startsWith(`/clubs/${club.id}/expenses`) ||
          pathname.startsWith(`/clubs/${club.id}/payouts`),
      });
    }
    if (club.mine?.permissions.includes("club.join_requests.manage")) {
      nav.push({
        key: "join-requests",
        href: `/clubs/${club.id}/join-requests`,
        label: t("nav.joinRequests"),
        current: pathname.startsWith(`/clubs/${club.id}/join-requests`),
      });
    }
    // Safeguarding cases (P2.1 part B): the club's safeguarding officers;
    // background checks (P2.8): those who follow them up or tick them off.
    const handles = club.mine?.permissions.includes("club.safeguarding.handle") === true;
    const checks = (
      ["club.background_checks.manage", "club.background_checks.verify"] as const
    ).some((p) => club.mine?.permissions.includes(p));
    if (handles || checks) {
      nav.push({
        key: "safeguarding",
        href: handles
          ? `/clubs/${club.id}/safeguarding`
          : `/clubs/${club.id}/safeguarding/background-checks`,
        label: t("safeguarding.nav"),
        current: pathname.startsWith(`/clubs/${club.id}/safeguarding`),
      });
    }
    if (club.mine?.permissions.includes("club.activities.read")) {
      nav.push({
        key: "calendar",
        href: `/clubs/${club.id}/calendar`,
        label: t("nav.calendar"),
        current: pathname.startsWith(`/clubs/${club.id}/calendar`),
      });
    }
    if (club.mine?.permissions.includes("club.members.read")) {
      nav.push({
        key: "members",
        href: `/clubs/${club.id}/members`,
        label: t("nav.members"),
        current: pathname.startsWith(`/clubs/${club.id}/members`),
      });
    }
    // The club's administration in one place (P2.7c): waiting lists,
    // invitations, places, roles, settings, logs and the rest are there.
    if (club.mine?.permissions.some((p) => ADMINISTRATION_PERMISSIONS.has(p))) {
      nav.push({
        key: "administration",
        href: `/clubs/${club.id}/administration`,
        label: t("administration.nav"),
        current: ADMINISTRATION_PATH.test(pathname.replace(`/clubs/${club.id}`, "")),
      });
    }
  }

  const userMenu: MenuItem[] = [
    { kind: "link", key: "profile", label: t("userMenu.profile"), href: "/me/profile" },
    { kind: "link", key: "account", label: t("userMenu.account"), href: "/me" },
    { kind: "link", key: "language", label: t("userMenu.language"), href: "/me/preferences" },
    {
      kind: "link",
      key: "notifications",
      label: t("userMenu.notifications"),
      href: "/me/notifications/settings",
    },
    { kind: "link", key: "calendar", label: t("userMenu.calendar"), href: "/me/calendar" },
    { kind: "link", key: "privacy", label: t("userMenu.privacy"), href: "/me/privacy" },
    {
      kind: "link",
      key: "protection",
      label: t("userMenu.protection"),
      href: "/me/protection",
    },
    { kind: "link", key: "sessions", label: t("userMenu.sessions"), href: "/me/sessions" },
    { kind: "link", key: "help", label: t("userMenu.help"), href: helpHome(locale) },
    { kind: "separator", key: "sep" },
    { kind: "submit", key: "logout", label: t("userMenu.logout"), form: LOGOUT_FORM },
  ];

  return (
    <>
      <header className="border-b border-border bg-surface print:hidden">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-2">
          <a href="/" className="font-semibold">
            {t("common.appName")}
          </a>
          {choices.length > 0 ? (
            <ClubSwitcher
              clubs={choices.map((c) => ({ id: c.id, name: c.name, href: `/clubs/${c.id}` }))}
              currentId={club?.id ?? null}
              label={t("clubSwitcher.label", { club: club?.name ?? t("clubSwitcher.all") })}
              placeholder={club?.name ?? t("clubSwitcher.all")}
              prefix={t("clubSwitcher.prefix")}
              all={{ label: t("clubSwitcher.all"), form: ALL_CLUBS_FORM }}
            />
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
          {/* Its own row, wrapping when the items do not fit (P2.7b): never wider than the page. */}
          <nav aria-label={t("nav.label")} className="order-last w-full">
            <ul className="flex flex-wrap gap-1">
              {nav.map((item) => (
                <li key={item.key}>
                  <a
                    href={item.href}
                    aria-current={item.current ? "page" : undefined}
                    data-testid={`nav-${item.key}`}
                    className="block rounded-md px-3 py-1.5 text-sm hover:bg-accent-soft aria-[current=page]:bg-accent-soft aria-[current=page]:font-semibold"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          {/* On a narrow screen the last of these goes to a row of its own. */}
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            <a
              href="/me/notifications"
              aria-label={t("notifications.bell", { count: unread ?? 0 })}
              aria-current={pathname.startsWith("/me/notifications") ? "page" : undefined}
              data-testid="notifications-bell"
              className="relative rounded-md px-2 py-1.5 hover:bg-accent-soft aria-[current=page]:bg-accent-soft"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              {unread ? (
                <span
                  aria-hidden="true"
                  data-testid="notifications-badge"
                  className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 text-accent-fg"
                >
                  {unread >= 100 ? "99+" : unread}
                </span>
              ) : null}
            </a>
            {actingFor.length > 0 ? (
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
                items={[
                  {
                    kind: "submit",
                    key: "self",
                    label: `${t("viewingAs.self")} (${myName})`,
                    form: VIEWING_AS_FORM,
                    name: "personId",
                    value: "",
                  },
                  ...wardEntries(actingFor, {
                    noClub: t("viewingAs.noClub"),
                    possibleDuplicate: t("viewingAs.possibleDuplicate"),
                  }).map((w): MenuItem => ({
                    kind: "submit",
                    key: w.id,
                    label: w.label,
                    form: VIEWING_AS_FORM,
                    name: "personId",
                    value: w.id,
                  })),
                ]}
              />
            ) : null}
            <Menu
              label={t("userMenu.label")}
              testId="user-menu"
              trigger={<span className="truncate">{myName}</span>}
              items={userMenu}
            />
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
          className="flex flex-wrap items-center justify-center gap-3 bg-accent px-4 py-2 text-sm text-accent-fg"
        >
          <span>{t("viewingAs.banner", { name: personLabel(viewingAs.person) })}</span>
          <button
            type="submit"
            form={VIEWING_AS_FORM}
            name="personId"
            value=""
            className="rounded-md border border-accent-fg px-2 py-0.5"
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
    </>
  );
}
