// SPDX-License-Identifier: AGPL-3.0-only
// Every page of a group: the breadcrumb trail (P2.7b), Förening › Grupp ›
// Sida, and the group's name with its tabs (ADR 0055, rule 12).
import type { ReactNode } from "react";

import { Breadcrumbs } from "../../../../components/breadcrumbs.tsx";
import { GroupHeader } from "../../../../components/group-header.tsx";
import { pathBelow } from "../../../../components/thing-header.tsx";
import { getClub, getGroup } from "../../../../server/data.ts";

export default async function GroupLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await getGroup(groupId);
  const [club, below] = await Promise.all([
    getClub(group.clubId),
    pathBelow(`/groups/${group.id}`),
  ]);
  return (
    <>
      <Breadcrumbs
        club={{ id: club.id, name: club.name }}
        group={{ id: group.id, name: group.name }}
      />
      {below ? (
        <div className="space-y-6">
          <GroupHeader group={group} />
          {children}
        </div>
      ) : (
        // The start page draws the header around its own heading.
        children
      )}
    </>
  );
}
