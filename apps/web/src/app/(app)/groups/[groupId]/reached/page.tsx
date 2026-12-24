// SPDX-License-Identifier: AGPL-3.0-only
// Who a section or collection reaches (P3.20, ADR 0069 decision 4): the
// members of the groups below it (or in it), each with the group they are
// in, for its leaders only. Reach is not insight: the people reached see
// none of this. People only as the API presented them (PersonPresenter,
// ADR 0022): those the viewer may not see are left out.
import { enumKey } from "@laganda/i18n";
import { PersonName, RoleBadge } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getReachedMembers } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sections.reachedTitle") };
}

export default async function ReachedMembersPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  if (!group.canReadReachedMembers) forbidden();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const page = await getReachedMembers(group.id, cursor);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="reached-page">
      <div className="space-y-2">
        <p className="text-sm text-muted">
          <a href={`/groups/${group.id}`} className="underline">
            {group.name}
          </a>
        </p>
        <PageHeading helpTopic="groups.sections">
          {t("sections.reachedHeading", { group: group.name })}
        </PageHeading>
        <p className="text-sm text-muted">{t("sections.reachedHint")}</p>
      </div>
      {page.items.length === 0 ? (
        <p className="text-muted">{t("sections.reachedEmpty")}</p>
      ) : (
        <ul className="divide-y divide-border" data-testid="reached-members">
          {page.items.map((m) => (
            <li
              key={`${m.group.id}:${m.person.id}`}
              className="flex flex-wrap items-center gap-2 py-2"
            >
              <PersonName
                avatar="xs"
                person={m.person}
                href={`/people/${m.person.id}?clubId=${group.clubId}`}
                protectedLabel={protectedLabel}
              />
              <a href={`/groups/${m.group.id}`} className="text-sm text-accent underline">
                {m.group.name}
              </a>
              {m.functions
                .filter((fn) => fn !== "member")
                .map((fn) => (
                  <RoleBadge key={fn} tone="accent" label={t(enumKey("functions", fn))} />
                ))}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <p>
          <a
            href={`/groups/${group.id}/reached?cursor=${page.nextCursor}`}
            className="underline"
            data-testid="reached-more"
          >
            {t("common.loadMore")}
          </a>
        </p>
      ) : null}
    </div>
  );
}
