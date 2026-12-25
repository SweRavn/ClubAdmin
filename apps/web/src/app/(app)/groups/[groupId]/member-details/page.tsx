// SPDX-License-Identifier: AGPL-3.0-only
// The activity profile's details about the group's members (P3.23): one form
// per member, for those who manage the members.
import { PersonName } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { DetailFields } from "../../../../../components/activity-profiles.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupMembers } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.memberDetails.title") };
}

export default async function MemberDetailsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, roster] = await Promise.all([getGroup(groupId), getGroupMembers(groupId, 200)]);
  if (!group.canManageMembers || group.archived || !roster) forbidden();
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="member-details">
      <PageHeading helpTopic="groups.members">{t("profiles.memberDetails.title")}</PageHeading>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.memberDetails.saved")}</Notice> : null}
      <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
        {roster.items.map((entry) => {
          // The membership that takes part, if there is one: the details are kept there.
          const membership =
            entry.memberships?.find((m) => m.function === "member") ?? entry.memberships?.[0];
          return membership ? (
            <li key={entry.person.id} className="space-y-2 p-3" data-testid="member-details-row">
              <PersonName avatar="xs" person={entry.person} protectedLabel={protectedLabel} />
              <ActionForm action="member-details" className="space-y-2">
                <input type="hidden" name="groupId" value={group.id} />
                <input type="hidden" name="membershipId" value={membership.id} />
                <DetailFields
                  fields={group.profile?.fields ?? []}
                  on="member"
                  values={entry.fieldValues ?? {}}
                />
                <button type="submit" className={secondaryButtonClass}>
                  {t("profiles.memberDetails.save")}
                </button>
              </ActionForm>
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}
