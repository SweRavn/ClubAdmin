// SPDX-License-Identifier: AGPL-3.0-only
// A tab of a group: its calendar some weeks at a time, and the pages about
// its activities as rows (ADR 0055, rule 12).
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { weekOffset } from "../../../../../components/agenda.tsx";
import { CALENDAR_WEEKS, GroupCalendar } from "../../../../../components/group-calendar.tsx";
import {
  GroupPart,
  groupReadsCalendar,
  NewActivityButtons,
} from "../../../../../components/group-header.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { SubscribeCalendar } from "../../../../../components/subscribe-calendar.tsx";
import { getGroup } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** So many at first: each has answers and car pools, which weigh in the page. */
const FIRST = 12;

export async function generateMetadata() {
  return { title: (await getTranslations())("group.tabs.activities") };
}

export default async function GroupActivitiesPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, reads] = await Promise.all([getGroup(groupId), groupReadsCalendar(groupId)]);
  const week = weekOffset(query.week);
  const weeks = (offset: number) => `/groups/${group.id}/activities?week=${offset}#group-calendar`;
  return (
    <GroupPart
      groupId={groupId}
      part="activities"
      content={
        reads ? (
          <section aria-labelledby="group-calendar" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="group-calendar" className="text-lg font-semibold">
                {t("activities.calendar")}
              </h2>
              <SubscribeCalendar target="group" targetId={group.id} />
            </div>
            <GroupCalendar
              group={group}
              week={week}
              {...(query.all ? {} : { first: FIRST })}
              more={(count) => (
                <p>
                  <LinkButton
                    href={`/groups/${group.id}/activities?week=${week}&all=1#group-calendar`}
                    data-testid="group-calendar-all"
                  >
                    {t("schedule.showAll", { count })}
                  </LinkButton>
                </p>
              )}
            />
            <nav className="flex justify-between text-sm" aria-label={t("schedule.weeks")}>
              <LinkButton href={weeks(week - CALENDAR_WEEKS)}>{t("schedule.earlier")}</LinkButton>
              <LinkButton href={weeks(week + CALENDAR_WEEKS)}>{t("schedule.later")}</LinkButton>
            </nav>
          </section>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading helpTopic="groups.home">{t("group.tabs.activities")}</PageHeading>
        <div className="flex flex-wrap gap-2">
          <NewActivityButtons groupId={groupId} />
        </div>
      </div>
    </GroupPart>
  );
}
