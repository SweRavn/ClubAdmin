// SPDX-License-Identifier: AGPL-3.0-only
// A tab of a group: its pages as rows (ADR 0055, rule 12).
import { getTranslations } from "next-intl/server";

import { GroupPart, NewActivityButtons } from "../../../../../components/group-header.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("group.tabs.activities") };
}

export default async function GroupActivitiesPage({ params }: Props) {
  const [{ groupId }, t] = await Promise.all([params, getTranslations()]);
  return (
    <GroupPart groupId={groupId} part="activities">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading helpTopic="groups.home">{t("group.tabs.activities")}</PageHeading>
        <div className="flex flex-wrap gap-2">
          <NewActivityButtons groupId={groupId} />
        </div>
      </div>
    </GroupPart>
  );
}
