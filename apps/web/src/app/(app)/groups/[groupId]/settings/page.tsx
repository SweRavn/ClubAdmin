// SPDX-License-Identifier: AGPL-3.0-only
// A tab of a group: its pages as rows (ADR 0055, rule 12).
import { getTranslations } from "next-intl/server";

import { GroupPart } from "../../../../../components/group-header.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("group.tabs.settings") };
}

export default async function GroupSettingsPage({ params }: Props) {
  const [{ groupId }, t] = await Promise.all([params, getTranslations()]);
  return (
    <GroupPart groupId={groupId} part="settings">
      <PageHeading helpTopic="groups.home">{t("group.tabs.settings")}</PageHeading>
    </GroupPart>
  );
}
