// SPDX-License-Identifier: AGPL-3.0-only
// Club-defined roles in the app (P3.2), as on the web (components/roles.ts
// there): a role's name in the viewer's language, a permission's texts from
// the catalogue's messages, the permissions a role may hold grouped by area,
// and what the viewer may do (from GET /me/permissions, never role keys).
import { enumKey } from "@clubadmin/i18n";
import { PERMISSION_AREAS, PERMISSION_CATALOGUE, type RolePermission } from "@clubadmin/shared";
import { useLocale, useTranslations } from "use-intl";

export interface NamedRole {
  scope: "club" | "group";
  templateKey: string | null;
  names?: { sv?: string; en?: string; nb?: string } | null;
}

const keyOf = (permission: string) => permission.replaceAll(".", "_");

/** Role and permission texts in the viewer's language. */
export function useRoleTexts() {
  const t = useTranslations();
  const locale = useLocale();
  const tr = (key: string, values?: Record<string, string | number>) =>
    t(key as never, values as never);
  return {
    roleName: (role: NamedRole) => {
      const names = role.names ?? {};
      const own = names[locale] ?? names.sv ?? names.nb ?? names.en;
      if (own) return own;
      if (role.templateKey)
        return tr(enumKey(role.scope === "club" ? "roles" : "functions", role.templateKey));
      return tr("rolesAdmin.ownRole");
    },
    permissionName: (permission: string) =>
      tr(`permissionCatalogue.permissions.${keyOf(permission)}.name`),
    permissionDescription: (permission: string) =>
      tr(`permissionCatalogue.permissions.${keyOf(permission)}.description`),
    areaName: (area: string) => tr(`permissionCatalogue.areas.${area}`),
    /** "A, B, C och 2 till", or "Ger inga behörigheter". */
    summary: (permissions: readonly string[], shown = 3) => {
      if (permissions.length === 0) return tr("rolesAdmin.noPermissions");
      const names = permissions
        .slice(0, shown)
        .map((p) => tr(`permissionCatalogue.permissions.${keyOf(p)}.name`));
      const rest = permissions.length - shown;
      return rest > 0
        ? `${names.join(", ")} ${tr("rolesAdmin.summaryMore", { count: rest })}`
        : names.join(", ");
    },
  };
}

export const isSensitive = (permission: string): boolean => {
  const entry = PERMISSION_CATALOGUE[permission as RolePermission];
  return entry?.kind === "role" && entry.sensitive;
};

/** The permissions a role of the scope may hold, grouped by area in the catalogue's order. */
export function permissionsByArea(
  scope: "club" | "group",
): { area: string; permissions: string[] }[] {
  return PERMISSION_AREAS.map((area) => ({
    area,
    permissions: Object.entries(PERMISSION_CATALOGUE)
      .filter(
        ([, e]) =>
          e.kind === "role" && e.area === area && (scope === "club" || e.scope === "group"),
      )
      .map(([p]) => p),
  })).filter((a) => a.permissions.length > 0);
}

/** My permissions in a club (GET /me/permissions), as the screens ask about them. */
export interface MyClubPermissions {
  permissions: readonly string[];
  groups: readonly { groupId: string; permissions: readonly string[] }[];
}

/**
 * Whether I hold a permission: club-wide, or in the group through a group
 * role. A hint for what to show; the API decides (a parent group's role is
 * left to the API).
 */
export function holds(
  my: MyClubPermissions | undefined,
  permission: string,
  groupId?: string,
): boolean {
  if (!my) return false;
  if (my.permissions.includes(permission)) return true;
  return groupId !== undefined
    ? my.groups.some((g) => g.groupId === groupId && g.permissions.includes(permission))
    : false;
}
