// SPDX-License-Identifier: AGPL-3.0-only
// Who is in a group, on its Members tab: owners, leaders and members. People
// appear only as the API presents them (PersonSummary): hidden people are not
// in the response, protected people the viewer may see carry the
// crossed-camera icon.
import { enumKey, profileFieldName, profileWord } from "@laganda/i18n";
import { GROUP_FUNCTIONS, type GroupDetail, type GroupFunction } from "@laganda/shared";
import { EmptyState, PersonName, RoleBadge } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { getGroupMembers } from "../server/data.ts";
import { detailText, withValues } from "./activity-profiles.tsx";
import { ChangeRole } from "./change-role.tsx";
import { LazyGroupRoster } from "./lazy-group-roster.tsx";
import { RosterEntry } from "./roster-entry.tsx";

export async function GroupPeople({
  group,
  limit,
  change,
}: {
  group: GroupDetail;
  limit: number;
  /** The membership whose role is being changed (P3.33). */
  change?: string | undefined;
}) {
  const manages = group.canManageMembers && !group.archived;
  const [t, locale, roster] = await Promise.all([
    getTranslations(),
    getLocale(),
    getGroupMembers(group.id, limit),
  ]);
  const leaders =
    roster?.items.filter((entry) => entry.functions.some((fn) => fn !== "member")) ?? [];
  const protectedLabel = t("protected.tooltip");
  const profile = (personId: string) => `/people/${personId}?clubId=${group.clubId}`;
  // What the group's activity profile (P3.23) says: its words, and the details about members.
  const memberWord = profileWord(t, group.profile?.words, "member");
  const leaderWord = profileWord(t, group.profile?.words, "leader");
  const memberFields = (group.profile?.fields ?? []).filter((f) => f.on === "member");
  const details = Object.fromEntries(
    memberFields.length === 0
      ? []
      : (roster?.items ?? []).flatMap((entry) => {
          const filled = withValues(memberFields, "member", entry.fieldValues).flatMap((d) =>
            d.value === null
              ? []
              : [`${profileFieldName(t, d.field)}: ${detailText(t, locale, d.field, d.value)}`],
          );
          return filled.length > 0 ? [[entry.person.id, filled.join(" · ")] as const] : [];
        }),
  );
  const rosterTexts = {
    protectedTooltip: protectedLabel,
    functions: Object.fromEntries(
      GROUP_FUNCTIONS.map((fn) => [fn, t(enumKey("functions", fn))]),
    ) as Record<GroupFunction, string>,
    otherFunction: t("common.other"),
    guest: t("invitees.guest"),
    ...(manages ? { changeRole: t("groupAdmin.changeRole") } : {}),
  };

  return (
    <>
      <section aria-labelledby="group-owners">
        <h2 id="group-owners" className="mb-2 text-lg font-semibold">
          {t("group.owners")}
        </h2>
        {group.owners.length === 0 ? (
          <p className="text-muted">{t("group.noOwners")}</p>
        ) : (
          <ul className="space-y-1" data-testid="group-owners">
            {group.owners.map((person) => (
              <li key={person.id}>
                <PersonName
                  avatar="xs"
                  person={person}
                  href={profile(person.id)}
                  protectedLabel={protectedLabel}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {roster === null ? (
        <EmptyState title={t("group.members")} headingLevel={2}>
          <p data-testid="roster-hidden">{t("group.rosterHidden")}</p>
        </EmptyState>
      ) : (
        <>
          <section aria-labelledby="group-leaders">
            <h2 id="group-leaders" className="mb-2 text-lg font-semibold">
              {leaderWord?.many ?? t("group.leaders")}
            </h2>
            {leaders.length === 0 ? (
              <p className="text-muted">{t("group.noLeaders")}</p>
            ) : (
              <ul className="space-y-1" data-testid="group-leaders">
                {leaders.map((entry) => (
                  <li key={entry.person.id} className="flex flex-wrap items-center gap-2">
                    <PersonName
                      avatar="xs"
                      person={entry.person}
                      href={profile(entry.person.id)}
                      protectedLabel={protectedLabel}
                    />
                    {entry.functions
                      .filter((fn) => fn !== "member")
                      .map((fn) => (
                        <RoleBadge key={fn} tone="accent" label={t(enumKey("functions", fn))} />
                      ))}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="group-members-heading">
            <h2
              id="group-members-heading"
              className="mb-2 flex items-baseline gap-2 text-lg font-semibold"
            >
              {memberWord?.many ?? t("group.members")}
              <span className="text-sm font-normal text-muted" data-testid="member-count">
                {t("group.memberCount", { count: roster.totalCount })}
              </span>
            </h2>
            {roster.items.length === 0 ? (
              <p className="text-muted">{t("group.noMembers")}</p>
            ) : roster.nextCursor ? (
              <LazyGroupRoster
                groupId={group.id}
                clubId={group.clubId}
                initialPage={{ items: roster.items, nextCursor: roster.nextCursor }}
                pageSize={limit}
                texts={{
                  ...rosterTexts,
                  loadMore: t("common.loadMore"),
                  loading: t("common.loading"),
                  failed: t("common.loadMoreFailed"),
                }}
              />
            ) : (
              <ul className="divide-y divide-border" data-testid="group-members">
                {roster.items.map((entry) => (
                  <li key={entry.person.id} className="py-2">
                    <RosterEntry
                      entry={entry}
                      clubId={group.clubId}
                      texts={rosterTexts}
                      details={details[entry.person.id]}
                    >
                      {manages
                        ? entry.memberships?.map((m, _, all) => (
                            <ChangeRole
                              key={m.id}
                              group={group}
                              person={entry.person}
                              membership={m}
                              several={all.length > 1}
                              on="members"
                              open={change}
                            />
                          ))
                        : null}
                    </RosterEntry>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
