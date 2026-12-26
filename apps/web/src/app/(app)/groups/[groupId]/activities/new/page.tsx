// SPDX-License-Identifier: AGPL-3.0-only
// A new match, meeting or other single activity of a group (P1.4); with
// other groups ticked, a joint activity (the API checks that the viewer
// manages each). It starts with the kind the group added last, else practice
// (P3.33); what is rarely changed is under "More choices". Works without
// client JavaScript.
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { ActivityFields } from "../../../../../../components/activity-fields.tsx";
import { weekRange } from "../../../../../../components/agenda.tsx";
import { CallUpList } from "../../../../../../components/call-up-list.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getActivityDefaults,
  getClub,
  getClubGroups,
  getGroup,
  getGroupCalendar,
  getGroupMembers,
  getLocations,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("activities.newTitle") };
}

export default async function NewActivityPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { from, to } = weekRange(0, 1);
  const [t, group, calendar] = await Promise.all([
    getTranslations(),
    getGroup(groupId),
    getGroupCalendar(groupId, from, to),
  ]);
  if (!calendar.canManage) forbidden();
  const [club, groups, locations, members, defaults] = await Promise.all([
    getClub(group.clubId),
    getClubGroups(group.clubId),
    getLocations(group.clubId),
    getGroupMembers(group.id, 200),
    getActivityDefaults(group.id),
  ]);
  // The players to call up (P2.7e): all ticked; leaders take part anyway.
  const players = (members?.items ?? [])
    .filter((m) => m.functions.includes("member"))
    .map((m) => m.person);
  const others = groups.filter((g) => g.id !== group.id && !g.archived);

  return (
    <div className="space-y-6">
      <PageHeading helpTopic="activities.create">{t("activities.newTitle")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="create-activity" guard className="space-y-4" testId="new-activity-form">
        <input type="hidden" name="groupId" value={group.id} />
        <ActivityFields
          action="create-activity"
          timeZone={club.timeZone}
          locations={locations}
          addPlaceHref={`/clubs/${club.id}/locations#new-location`}
          profile={group.profile}
          values={{ kind: defaults.kind, profileKind: defaults.profileKind }}
        >
          <CallUpList people={players} />
          {others.length > 0 ? (
            <fieldset className="space-y-1">
              <legend className="text-sm">{t("activities.jointGroups")}</legend>
              <p className="text-xs text-muted">{t("activities.jointHint")}</p>
              <div className="grid gap-1 sm:grid-cols-3">
                {others.map((g) => (
                  <label key={g.id} className="inline-flex items-center gap-2">
                    <input type="checkbox" name="otherGroupId" value={g.id} />
                    {g.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </ActivityFields>
        <button type="submit" className={buttonClass} data-testid="activity-create">
          {t("activities.create")}
        </button>
      </ActionForm>
    </div>
  );
}
