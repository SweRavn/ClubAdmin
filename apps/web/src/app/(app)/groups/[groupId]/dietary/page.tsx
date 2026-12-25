// SPDX-License-Identifier: AGPL-3.0-only
// "Kost" (P3.4, ADR 0062): the group's participating members' dietary
// choices and allergies for its leaders (group.dietary.read): the counts,
// then who by name, and the CSV export (needs two-factor sign-in).
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DietaryListView } from "../../../../../components/dietary.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupDietary } from "../../../../../server/data.ts";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("dietary.groupTitle") };
}

export default async function GroupDietaryPage({ params }: Props) {
  const { groupId } = await params;
  const [t, group, list] = await Promise.all([
    getTranslations(),
    getGroup(groupId),
    getGroupDietary(groupId),
  ]);
  if (!list) notFound();
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}`} className="underline">
          {group.name}
        </a>
      </p>
      <PageHeading helpTopic="dietary.kitchen">{t("dietary.groupTitle")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("dietary.groupIntro")}</p>
      <DietaryListView list={list} exportHref={`/api/v1/groups/${group.id}/dietary/export`} />
    </div>
  );
}
