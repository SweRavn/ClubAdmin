// SPDX-License-Identifier: AGPL-3.0-only
// A new group (P1.6b): club managers anywhere, owners under the groups they
// own (?parentGroupId preselects the parent; the API checks).
import { isUuid } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { ActivitySelect } from "../../../../../../components/group-activity.tsx";
import { GroupFields } from "../../../../../../components/group-fields.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  formDraft,
  getActivityProfiles,
  getClub,
  getClubGroups,
  getGroup,
  getMyClubs,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** "Ny sektion" and "Ny samling" (P3.20): the kind fixed by `?kind=`. */
const onlyOf = (kind: unknown) => (kind === "section" || kind === "collection" ? kind : undefined);
const titleKey = (only: "section" | "collection" | undefined) =>
  only === "section"
    ? "sections.newSection"
    : only === "collection"
      ? "sections.newCollection"
      : "groupForm.newTitle";

export async function generateMetadata({ searchParams }: Props) {
  const only = onlyOf((await searchParams).kind);
  return { title: (await getTranslations())(titleKey(only)) };
}

export default async function NewGroupPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, club, groups, mine, draft] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubGroups(clubId),
    getMyClubs(),
    formDraft("create-group", query),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  if (!permissions.includes("club.groups.create")) forbidden();
  const only = onlyOf(query.kind);
  const parent =
    typeof query.parentGroupId === "string" && isUuid(query.parentGroupId)
      ? query.parentGroupId
      : null;
  const [profiles, above] =
    only === "collection"
      ? [null, null]
      : await Promise.all([getActivityProfiles(club.id, false), parent ? getGroup(parent) : null]);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/clubs/${club.id}/groups`} className="underline">
          {t("groups.title", { club: club.name })}
        </a>
      </p>
      <PageHeading helpTopic="groups.create">{t(titleKey(only))}</PageHeading>
      {only ? (
        <p className="text-sm text-muted">
          {t(only === "section" ? "sections.sectionHint" : "sections.collectionHint")}
        </p>
      ) : null}
      <FormError code={query.error} />
      <ActionForm action="create-group" className="space-y-4" testId="new-group-form">
        <input type="hidden" name="clubId" value={club.id} />
        <GroupFields
          parents={groups}
          values={{
            kind: "team",
            parentGroupId: parent,
            admissionMode: "direct",
            offerReplyDays: 7,
          }}
          draft={draft}
          only={only}
          activity={
            profiles ? (
              <ActivitySelect
                clubId={club.id}
                list={profiles}
                parent={above}
                value={draft?.get("activity")?.[0]}
              />
            ) : null
          }
        />
        <button type="submit" className={buttonClass} data-testid="group-create">
          {t("groupForm.create")}
        </button>
      </ActionForm>
    </div>
  );
}
