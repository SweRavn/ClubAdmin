// SPDX-License-Identifier: AGPL-3.0-only
// Writing an announcement (P2.3): of the club, or of a group (?groupId=),
// whose audience stays within the group.
import { isUuid } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { AnnouncementComposer } from "../../../../../../components/announcements.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getClub,
  getClubGroups,
  getClubRolesIfAllowed,
  getGroup,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("announcements.new") };
}

export default async function NewAnnouncementPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const groupId = typeof query.groupId === "string" && isUuid(query.groupId) ? query.groupId : null;
  const [t, club, roles] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubRolesIfAllowed(clubId),
  ]);
  const group = groupId ? await getGroup(groupId) : null;
  // A section's announcement reaches everyone below it, a collection's its
  // groups' members (P3.20, ADR 0069); narrowing to the group itself stays possible.
  const reach =
    group?.kind === "section"
      ? ({ kind: "group_tree", groupId: group.id } as const)
      : group?.kind === "collection"
        ? ({ kind: "collection", groupId: group.id } as const)
        : null;
  const groups = group
    ? [{ id: group.id, name: group.name }]
    : (await getClubGroups(club.id)).map((g) => ({ id: g.id, name: g.name }));
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted">
          <a
            href={group ? `/groups/${group.id}/announcements` : `/clubs/${club.id}/announcements`}
            className="underline"
          >
            {group ? group.name : club.name}
          </a>
        </p>
        <PageHeading helpTopic="announcements.write">{t("announcements.new")}</PageHeading>
      </div>
      <FormError code={query.error} />
      <AnnouncementComposer
        clubId={club.id}
        groupId={group?.id ?? null}
        timeZone={club.timeZone}
        existing={null}
        audience={
          group
            ? [
                {
                  kind: reach?.kind ?? "group",
                  groupId: group.id,
                  groupName: group.name,
                  roleIds: [],
                },
              ]
            : [{ kind: "club", groupId: null, groupName: null, roleIds: [] }]
        }
        reach={reach}
        groups={groups}
        roles={roles?.items ?? null}
      />
    </div>
  );
}
