// SPDX-License-Identifier: AGPL-3.0-only
// A tab of a group: its pages as rows (ADR 0055, rule 12).
import { getTranslations } from "next-intl/server";

import { GroupPart, groupPartLabel } from "../../../../../components/group-header.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("group.members") };
}

export default async function GroupMembersPage({ params }: Props) {
  const { groupId } = await params;
  const label = await groupPartLabel(groupId, "members");
  return (
    <GroupPart groupId={groupId} part="members">
      <PageHeading helpTopic="groups.home">{label}</PageHeading>
    </GroupPart>
  );
}
