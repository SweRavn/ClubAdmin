// SPDX-License-Identifier: AGPL-3.0-only
// A tab of a group: who is in it, and the pages about them as rows (ADR 0055,
// rule 12).
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { GroupPart, groupPartLabel } from "../../../../../components/group-header.tsx";
import { GroupPeople } from "../../../../../components/group-people.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
const PAGE_SIZE = 100;

/** Roster page size: `?limit=` between 10 and 200, else 100. */
function pageSize(value: string | string[] | undefined): number {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isInteger(n) ? Math.min(200, Math.max(10, n)) : PAGE_SIZE;
}

export async function generateMetadata() {
  return { title: (await getTranslations())("group.members") };
}

export default async function GroupMembersPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, label] = await Promise.all([getGroup(groupId), groupPartLabel(groupId, "members")]);
  const adds = group.canManageMembers && !group.archived;
  return (
    <GroupPart
      groupId={groupId}
      part="members"
      content={
        <GroupPeople
          group={group}
          limit={pageSize(query.limit)}
          change={typeof query.change === "string" ? query.change : undefined}
        />
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading helpTopic="groups.home">{label}</PageHeading>
        {adds ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton
              href={`/groups/${group.id}/manage#add-member`}
              look="primary"
              data-testid="group-add-member"
            >
              {t("groupAdmin.addMemberTitle")}
            </LinkButton>
            <LinkButton
              href={`/groups/${group.id}/manage?guest=1#add-member`}
              data-testid="group-add-guest"
            >
              {t("group.addGuest")}
            </LinkButton>
          </div>
        ) : null}
      </div>
      {query.member === "changed" ? <Notice>{t("groupAdmin.roleChanged")}</Notice> : null}
      <FormError code={query.error} />
      {adds ? <p className="max-w-prose text-sm text-muted">{t("group.guestHint")}</p> : null}
    </GroupPart>
  );
}
