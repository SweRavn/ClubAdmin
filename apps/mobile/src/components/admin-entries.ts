// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration entries I may use (P3.2): from my permissions
// (GET /me/permissions, and GET /me/clubs for those the policies derive,
// such as attesting a group's expense claims), never role keys; the API
// decides in the end.
import { useTranslations } from "use-intl";

import { useMyClubs, useMyPermissions } from "../api/queries.ts";
import { useWatchUnreadCount } from "../api/watches.ts";
import { holds } from "./roles.ts";

/** The club's administration entries I may use. */
export function useAdminEntries(clubId: string) {
  const t = useTranslations();
  const my = useMyPermissions(clubId);
  const clubs = useMyClubs();
  const derived = clubs.data?.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  // Bevakningar (P3.19) says how many items are unread.
  const watches = holds(my.data, "club.watches.read");
  const unread = useWatchUnreadCount(clubId, watches).data?.count ?? 0;
  const entries = [
    {
      key: "members",
      label: t("administration.register"),
      href: `/clubs/${clubId}/members`,
      show: holds(my.data, "club.members.read"),
    },
    {
      key: "join-requests",
      label: t("administration.joinRequests"),
      href: `/clubs/${clubId}/join-requests`,
      show: holds(my.data, "club.join_requests.manage"),
    },
    {
      key: "invitations",
      label: t("administration.invitations"),
      href: `/clubs/${clubId}/invitations`,
      show: holds(my.data, "club.invitations.manage"),
    },
    {
      key: "roles",
      label: t("mobile.admin.roles"),
      href: `/clubs/${clubId}/roles`,
      show: holds(my.data, "club.roles.read"),
    },
    {
      key: "managers",
      label: t("mobile.admin.managers"),
      href: `/clubs/${clubId}/managers`,
      show: holds(my.data, "club.roles.manage"),
    },
    {
      key: "expenses",
      label: t("expenses.queue"),
      href: `/clubs/${clubId}/expenses`,
      show: derived.includes("club.expenses.read"),
    },
    {
      key: "duties",
      label: t("mobile.admin.clubDuties"),
      href: `/clubs/${clubId}/duties`,
      show: holds(my.data, "club.duties.manage"),
    },
    {
      key: "automations",
      label: t("administration.automations"),
      href: `/clubs/${clubId}/automations`,
      show: holds(my.data, "club.automations.manage"),
    },
    // Team cash desks (P3.8): the treasurer's overview, read only in the app.
    {
      key: "cash-desks",
      label: t("cashDesks.title"),
      href: `/clubs/${clubId}/cash-desks`,
      show: holds(my.data, "club.cash_desks.read") || holds(my.data, "club.cash_desks.manage"),
    },
    // Watches (P3.19): the federations' news.
    {
      key: "watches",
      label:
        unread > 0
          ? `${t("watches.title")} · ${unread >= 100 ? t("watches.manyUnread") : t("watches.unreadCount", { count: unread })}`
          : t("watches.title"),
      href: `/clubs/${clubId}/watches`,
      show: watches,
    },
  ].filter((e) => e.show);
  return { entries, loading: my.data === undefined && !my.isError };
}
