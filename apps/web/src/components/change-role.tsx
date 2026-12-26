// SPDX-License-Identifier: AGPL-3.0-only
// "Change role" by a member's name (P3.33): a link per role, and the form
// where it was pressed (`?change=<membership>`), so that a long list does not
// carry a list of roles for everyone. The old role ends as the new one starts.
import { enumKey } from "@laganda/i18n";
import type { GroupDetail, GroupMemberList } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { getAssignableRoles } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { roleName } from "./roles.ts";

type Entry = GroupMemberList["items"][number];
type Membership = NonNullable<Entry["memberships"]>[number];

/** The page it is on: the Members tab, or where the group's members are managed. */
export type RolesOn = "members" | "manage";

export const changeRoleHref = (groupId: string, on: RolesOn, membershipId: string) =>
  `/groups/${groupId}/${on}?change=${membershipId}#role-${membershipId}`;

export async function ChangeRole({
  group,
  person,
  membership,
  several,
  on,
  open,
}: {
  group: GroupDetail;
  person: Entry["person"];
  membership: Membership;
  /** The person has more than one role in the group: say which. */
  several: boolean;
  on: RolesOn;
  /** The membership whose form is open. */
  open: string | undefined;
}) {
  const t = await getTranslations();
  const role = t(enumKey("functions", membership.function));
  if (open !== membership.id) {
    return (
      <LinkButton
        look="quiet"
        id={`role-${membership.id}`}
        href={changeRoleHref(group.id, on, membership.id)}
        aria-label={`${t("groupAdmin.changeRole")}: ${personLabel(person)}, ${role}`}
        data-testid="change-role"
      >
        {t("groupAdmin.changeRole")}
        {several ? ` (${role})` : null}
      </LinkButton>
    );
  }
  const [locale, roles] = await Promise.all([getLocale(), getAssignableRoles(group.id)]);
  const items = roles?.items ?? [];
  const now = items.some((r) => r.id === membership.roleId) ? membership.roleId! : "";
  const full = group.effectiveCapacity != null && (group.occupied ?? 0) >= group.effectiveCapacity;
  const waiting = group.waitingCount ?? 0;
  const takesPart = membership.function === "member";
  return (
    <ActionForm
      action="change-group-role"
      className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-border p-3"
      testId="change-role-form"
      id={`role-${membership.id}`}
    >
      <input type="hidden" name="groupId" value={group.id} />
      <input type="hidden" name="membershipId" value={membership.id} />
      <input type="hidden" name="from" value={on} />
      <label className="block min-w-48 space-y-1">
        <span className="text-sm">{t("groupAdmin.newRole", { name: personLabel(person) })}</span>
        <select
          name="roleId"
          required
          defaultValue={now}
          className={inputClass}
          data-testid="change-role-choice"
        >
          {now === "" ? <option value="">{role}</option> : null}
          {items.map((r) => (
            <option key={r.id} value={r.id}>
              {roleName(t, locale, { ...r, scope: "group" })}
            </option>
          ))}
        </select>
      </label>
      {/* Only for a role that takes part: asked for when it is needed. */}
      {!takesPart && full ? (
        <label className="flex min-h-11 items-center gap-1 text-sm">
          <input type="checkbox" name="overCapacity" />
          {t("groupAdmin.overCapacity")}
        </label>
      ) : null}
      {!takesPart && waiting > 0 ? (
        <label className="block space-y-1 text-sm">
          <span>{t("waitlist.queueBypassReason", { count: waiting })}</span>
          <input name="queueBypassReason" maxLength={500} className={inputClass} />
        </label>
      ) : null}
      <button type="submit" className={buttonClass} data-testid="change-role-save">
        {t("activities.save")}
      </button>
      <LinkButton href={`/groups/${group.id}/${on}`}>{t("activities.editCancel")}</LinkButton>
    </ActionForm>
  );
}
