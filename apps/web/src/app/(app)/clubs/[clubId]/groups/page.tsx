// SPDX-License-Identifier: AGPL-3.0-only
// The club's groups as a tree (sections, teams, training groups...), with
// kind labels. Group structure is not personal data (everyone related to
// the club sees it). The viewer's own groups and their wards' come first
// ("Mina grupper", P2.7b), the rest as the tree ("Andra grupper").
import { enumKey } from "@laganda/i18n";
import type { GroupResponse } from "@laganda/shared";
import { EmptyState, RoleBadge } from "@laganda/ui";
import { foldClass, GoLink, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClub, getClubGroups, getMyClubs, getMyGroups } from "../../../../../server/data.ts";

type Params = {
  params: Promise<{ clubId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Params) {
  const t = await getTranslations();
  return { title: t("groups.title", { club: (await getClub((await params).clubId)).name }) };
}

export default async function GroupsPage({ params, searchParams }: Params) {
  const { clubId } = await params;
  const query = (await searchParams) ?? {};
  const [t, club, groups, mine, myGroups] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubGroups(clubId),
    getMyClubs(),
    getMyGroups(),
  ]);
  const own = new Set(
    [...myGroups.groups, ...myGroups.wards.flatMap((w) => w.groups)]
      .filter((g) => g.club.id === clubId)
      .map((g) => g.group.id),
  );
  const ownGroups = groups.filter((g) => own.has(g.id));
  const canCreate =
    mine.clubs.find((c) => c.club.id === club.id)?.permissions.includes("club.groups.create") ??
    false;
  const children = new Map<string | null, GroupResponse[]>();
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const group of groups) {
    if (own.has(group.id)) continue;
    // The nearest ancestor in the tree: a parent the viewer does not see (archived)
    // or that is listed under "Mina grupper" is skipped.
    let parent = group.parentGroupId;
    while (parent && (!byId.has(parent) || own.has(parent))) {
      parent = byId.get(parent)?.parentGroupId ?? null;
    }
    children.set(parent, [...(children.get(parent) ?? []), group]);
  }

  // Sections are collapsible (native disclosure: works without JavaScript, ADR 0055).
  const row = (group: GroupResponse) => (
    <span className="inline-flex flex-wrap items-center gap-2 py-1">
      <GoLink href={`/groups/${group.id}`}>{group.name}</GoLink>
      <RoleBadge label={t(enumKey("kinds", group.kind))} />
      {group.archived ? <RoleBadge label={t("groups.archived")} /> : null}
    </span>
  );
  const tree = (parent: string | null, level: number) => {
    const items = (children.get(parent) ?? []).filter((g) => g.kind !== "collection");
    if (items.length === 0) return null;
    return (
      // Nested lists: screen readers announce the nesting level; links are the only stops.
      <ul className={level === 0 ? "space-y-1" : "mt-1 space-y-1 border-l border-border pl-4"}>
        {items.map((group) => {
          const below = tree(group.id, level + 1);
          return (
            <li key={group.id} data-level={level + 1} data-kind={group.kind}>
              {row(group)}
              {below && group.kind === "section" ? (
                // The disclosure holds text only (a link inside a summary is nested interaction).
                <details open data-testid="groups-section" data-section={group.name}>
                  <summary className={foldClass}>
                    {t("sections.groupsBelow", { count: children.get(group.id)?.length ?? 0 })}
                  </summary>
                  {below}
                </details>
              ) : (
                below
              )}
            </li>
          );
        })}
      </ul>
    );
  };
  // Collections cut across the tree (ADR 0069): listed on their own.
  const collections = groups.filter((g) => g.kind === "collection" && !own.has(g.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading helpTopic="groups.club">{t("groups.title", { club: club.name })}</PageHeading>
        {canCreate ? (
          <span className="flex flex-wrap gap-2">
            <LinkButton href={`/clubs/${club.id}/groups/new`} data-testid="groups-new">
              {t("groupForm.newTitle")}
            </LinkButton>
            <LinkButton
              href={`/clubs/${club.id}/groups/new?kind=section`}
              data-testid="groups-new-section"
            >
              {t("sections.newSection")}
            </LinkButton>
            <LinkButton
              href={`/clubs/${club.id}/groups/new?kind=collection`}
              data-testid="groups-new-collection"
            >
              {t("sections.newCollection")}
            </LinkButton>
          </span>
        ) : null}
      </div>
      {query.deleted ? <Notice>{t("groupForm.deleted")}</Notice> : null}
      {ownGroups.length > 0 ? (
        <section aria-labelledby="my-club-groups" className="space-y-2">
          <h2 id="my-club-groups" className="text-lg font-semibold">
            {t("groups.mine")}
          </h2>
          <ul className="space-y-1" data-testid="groups-mine">
            {ownGroups.map((group) => (
              <li key={group.id} className="flex flex-wrap items-center gap-2 py-1">
                <GoLink href={`/groups/${group.id}`}>{group.name}</GoLink>
                <RoleBadge label={t(enumKey("kinds", group.kind))} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="other-club-groups" className="space-y-2">
        {ownGroups.length > 0 ? (
          <h2 id="other-club-groups" className="text-lg font-semibold">
            {t("groups.others")}
          </h2>
        ) : null}
        <div data-testid="groups-tree">
          {tree(null, 0) ??
            (ownGroups.length > 0 || collections.length > 0 ? null : (
              <EmptyState title={t("groups.empty")} />
            ))}
        </div>
      </section>
      {collections.length > 0 ? (
        <section aria-labelledby="club-collections" className="space-y-2">
          <h2 id="club-collections" className="text-lg font-semibold">
            {t("sections.collections")}
          </h2>
          <p className="text-sm text-muted">{t("sections.collectionsHint")}</p>
          <ul className="space-y-1" data-testid="groups-collections">
            {collections.map((group) => (
              <li key={group.id}>{row(group)}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
