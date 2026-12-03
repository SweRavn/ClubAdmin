// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration entries I may use (P3.2): from my permissions
// (GET /me/permissions), never role keys; the API decides in the end.
import { useTranslations } from "use-intl";

import { useMyPermissions } from "../api/queries.ts";
import { holds } from "./roles.ts";

/** The club's administration entries I may use. */
export function useAdminEntries(clubId: string) {
  const t = useTranslations();
  const my = useMyPermissions(clubId);
  const entries = [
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
  ].filter((e) => e.show);
  return { entries, loading: my.data === undefined && !my.isError };
}
