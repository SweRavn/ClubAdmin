// SPDX-License-Identifier: AGPL-3.0-only
// Moving a group with everything below it (P3.20, ADR 0069): to the top of
// the club or under another group, chosen with one tap. Its leaders,
// reach and cost centre follow at once; the API checks that the mover may
// place it there, the depth (five levels) and cycles. A collection never
// moves and is never a parent; the group itself and its subtree are not
// offered.
import { enumKey } from "@laganda/i18n";
import type { GroupResponse } from "@laganda/shared";
import { RoleBadge } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClubGroups, getGroup } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sections.moveTitle") };
}

const INDENT = ["pl-0", "pl-4", "pl-8", "pl-12", "pl-16"];

export default async function MoveGroupPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  if (!group.canMove || group.archived) forbidden();
  const groups = (await getClubGroups(group.clubId)).filter(
    (g) => !g.archived && g.kind !== "collection",
  );
  const children = new Map<string | null, GroupResponse[]>();
  for (const g of groups) {
    children.set(g.parentGroupId, [...(children.get(g.parentGroupId) ?? []), g]);
  }
  // Depth-first, without the group itself and what is below it.
  const rows: { group: GroupResponse; level: number }[] = [];
  const walk = (parent: string | null, level: number) => {
    for (const g of children.get(parent) ?? []) {
      if (g.id === group.id) continue;
      rows.push({ group: g, level });
      walk(g.id, level + 1);
    }
  };
  walk(null, 0);
  const button = (value: string, current: boolean, testId: string) =>
    current ? (
      <span className="text-sm text-muted">{t("sections.moveCurrent")}</span>
    ) : (
      <button
        type="submit"
        name="parentGroupId"
        value={value}
        className={secondaryButtonClass}
        data-testid={testId}
      >
        {t("sections.moveHere")}
      </button>
    );

  return (
    <div className="space-y-6" data-testid="group-move-page">
      <div className="space-y-2">
        <p className="text-sm text-muted">
          <a href={`/groups/${group.id}`} className="underline">
            {group.name}
          </a>
        </p>
        <PageHeading helpTopic="groups.sections">
          {t("sections.moveHeading", { group: group.name })}
        </PageHeading>
        <p className="text-sm text-muted">{t("sections.moveHint")}</p>
        <FormError code={query.error} />
      </div>
      <ActionForm action="move-group" testId="group-move-form">
        <input type="hidden" name="groupId" value={group.id} />
        <ul className="divide-y divide-border">
          <li className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-medium">{t("sections.moveTop")}</span>
            {button("", group.parentGroupId === null, "move-to-top")}
          </li>
          {rows.map(({ group: g, level }) => (
            <li
              key={g.id}
              className={`flex flex-wrap items-center justify-between gap-2 py-2 ${INDENT[Math.min(level, 4)] ?? ""}`}
            >
              <span className="inline-flex flex-wrap items-center gap-2">
                {g.name}
                <RoleBadge label={t(enumKey("kinds", g.kind))} />
              </span>
              {button(g.id, g.id === group.parentGroupId, `move-to-${g.id}`)}
            </li>
          ))}
        </ul>
      </ActionForm>
    </div>
  );
}
