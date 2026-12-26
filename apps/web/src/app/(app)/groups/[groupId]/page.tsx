// SPDX-License-Identifier: AGPL-3.0-only
// A group's start page: what it is, its chats, its next activities and
// events. Everything else is a tab (ADR 0055, rule 12): who is in it under
// Members, the whole calendar under Activities.
import { enumKey } from "@laganda/i18n";
import {
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  type GroupDetail,
  type GroupTree,
  isGeneral,
} from "@laganda/shared";
import { personLabel, RoleBadge } from "@laganda/ui";
import { LinkButton, LinkRows, RowLink, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import { Fragment, type ReactNode } from "react";

import { DetailRows, withValues } from "../../../../components/activity-profiles.tsx";
import { weekRange } from "../../../../components/agenda.tsx";
import { CashDeskSummary } from "../../../../components/cash-desk-summary.tsx";
import { ChatRow } from "../../../../components/chat-parts.tsx";
import { EventList } from "../../../../components/event-list.tsx";
import { Notice } from "../../../../components/form-error.tsx";
import {
  choosesActivity,
  formsOfGroup,
  GroupActivityText,
} from "../../../../components/group-activity.tsx";
import { CALENDAR_WEEKS, GroupCalendar } from "../../../../components/group-calendar.tsx";
import { groupTabs } from "../../../../components/group-header.tsx";
import { membersOfGroup } from "../../../../components/group-membership.ts";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PageHeader } from "../../../../components/thing-header.tsx";
import { WriteToLeaders } from "../../../../components/write-to-leaders.tsx";
import {
  getCashDeskSummary,
  getClubGroups,
  getGroup,
  getGroupCalendarIfAllowed,
  getGroupChatsIfAllowed,
  getGroupEvents,
  getGroupTree,
  getLeadersChatIfAllowed,
  getMe,
  getMyGroups,
  getMyWards,
} from "../../../../server/data.ts";

type Params = {
  params: Promise<{ groupId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};
/** So many activities here, and the rest on their tab: each has answers and car pools. */
const NEXT_ACTIVITIES = 5;

export async function generateMetadata({ params }: Params) {
  return { title: (await getGroup((await params).groupId)).name };
}

export default async function GroupPage({ params, searchParams }: Params) {
  const { groupId } = await params;
  const query = (await searchParams) ?? {};
  // The layout read the group already (one read per request).
  const group = await getGroup(groupId);
  // Sections and collections have no activities of their own (P3.20): their groups do.
  const noActivities = GROUP_KINDS_WITHOUT_ACTIVITIES.includes(group.kind);
  const hasTree = group.kind === "section" || group.kind === "collection";
  const range = weekRange(0, CALENDAR_WEEKS);
  const [t, calendar, tree, team, groups, me, myGroups, wards, tabs] = await Promise.all([
    getTranslations(),
    noActivities ? null : getGroupCalendarIfAllowed(groupId, range.from, range.to),
    hasTree ? getGroupTree(groupId) : null,
    formsOfGroup(group),
    getClubGroups(group.clubId),
    getMe(),
    getMyGroups(),
    getMyWards(),
    groupTabs(group),
    // Read by the sections below: fetched with the rest, so that the page
    // arrives whole without waiting for them in turn (ADR 0055, rule 8).
    getGroupChatsIfAllowed(group.clubId, group.id),
    getLeadersChatIfAllowed(group.clubId, group.id),
    group.canReadCashDesk ? null : getCashDeskSummary(group.clubId, group.id),
  ]);
  // Events (P1.6): for those who see the group's activities.
  const events = calendar ? await getGroupEvents(group.id, new Date().toISOString()) : null;
  // Joining or queueing is offered only for those not in the group yet (P2.7b).
  const inGroup = membersOfGroup(myGroups, me.personId, group.id);
  const candidates = [
    me.personId,
    ...wards.wards.filter((w) => w.rights.includes("act_on_behalf")).map((w) => w.person.id),
  ];
  const wardsInGroup = wards.wards.filter((w) => inGroup.has(w.person.id));
  const joins =
    !noActivities &&
    !group.archived &&
    group.admissionMode !== "closed" &&
    candidates.some((id) => !inGroup.has(id));
  const joinHref = `/clubs/find/${group.clubId}?group=${group.id}`;
  const parent = groups.find((g) => g.id === group.parentGroupId) ?? null;
  const subgroups = groups.filter((g) => g.parentGroupId === group.id && !g.archived);
  const plans = calendar?.canManage === true;
  const profile = group.profile;
  const details = withValues(profile?.fields ?? [], "group", group.fieldValues);
  const drafts = events?.items.filter((e) => e.status === "draft") ?? [];
  const facts: ReactNode[] = [
    t(enumKey("kinds", group.kind)),
    parent ? (
      <>
        {t("group.partOf")} <TextLink href={`/groups/${parent.id}`}>{parent.name}</TextLink>
      </>
    ) : null,
    profile &&
    group.kind !== "collection" &&
    (!isGeneral(profile) || choosesActivity(group, team)) ? (
      <GroupActivityText group={group} team={team} />
    ) : null,
    group.birthYearFrom !== null && group.birthYearTo !== null
      ? `${t("group.birthYears")} ${
          group.birthYearFrom === group.birthYearTo
            ? group.birthYearFrom
            : t("group.birthYearRange", {
                from: String(group.birthYearFrom),
                to: String(group.birthYearTo),
              })
        }`
      : null,
    group.capacity !== null ? `${t("group.capacity")}: ${group.capacity}` : null,
    group.archived ? t("groups.archived") : null,
  ].filter(Boolean);
  const member = [
    inGroup.has(me.personId) ? (
      <span key="me" data-testid="group-you-are-member">
        {t("waitlist.youAreMember")}
      </span>
    ) : null,
    ...wardsInGroup.map((w) => (
      <span key={w.person.id} data-testid="group-ward-is-member">
        {t("waitlist.wardIsMember", { name: personLabel(w.person) })}
      </span>
    )),
    group.waitingCount !== undefined && !noActivities ? (
      <span key="waiting" className="text-muted" data-testid="group-waiting-count">
        {t("waitlist.groupWaiting", { count: group.waitingCount })}
      </span>
    ) : null,
    !noActivities &&
    group.admissionMode === "closed" &&
    !group.archived &&
    !group.canManageWaitlist ? (
      <span key="closed" className="text-muted" data-testid="group-closed-note">
        {t("waitlist.closedGroup")}
      </span>
    ) : null,
  ].filter(Boolean);

  return (
    <div className="space-y-8">
      <PageHeader
        heading={
          <PageHeading
            helpTopic="groups.home"
            className="text-2xl font-semibold break-words"
            data-testid="group-name"
          >
            {group.name}
          </PageHeading>
        }
        facts={facts.map((fact, index) => (
          <Fragment key={index}>
            {index > 0 ? " · " : null}
            {fact}
          </Fragment>
        ))}
        actions={
          <>
            {plans ? (
              <LinkButton
                href={`/groups/${group.id}/activities/new`}
                look="primary"
                data-testid="new-activity"
              >
                {t("activities.newTitle")}
              </LinkButton>
            ) : null}
            {/* Only for a family that is not in the group (P3.33): a sibling is under "More". */}
            {joins && inGroup.size === 0 ? (
              <LinkButton
                href={joinHref}
                look={plans ? undefined : "primary"}
                data-testid="group-join-waitlist"
              >
                {/* P1.14: direct groups take an application an owner admits. */}
                {group.admissionMode === "direct" ? t("waitlist.applyPlace") : t("waitlist.join")}
              </LinkButton>
            ) : null}
            <WriteToLeaders clubId={group.clubId} groupId={group.id} />
          </>
        }
        parts={{
          ...tabs,
          more: [
            plans && {
              key: "series",
              href: `/groups/${group.id}/series/new`,
              label: t("series.newTitle"),
              testId: "new-series",
            },
            joins &&
              inGroup.size > 0 &&
              candidates.some((id) => id !== me.personId && !inGroup.has(id)) && {
                key: "join-another",
                href: joinHref,
                label:
                  group.admissionMode === "direct"
                    ? t("waitlist.applyAnother")
                    : t("waitlist.joinAnother"),
                testId: "group-join-another",
              },
            ...tabs.more,
          ],
        }}
      />
      {query.saved ? <Notice>{t("groupForm.saved")}</Notice> : null}
      {query.updated ? <Notice>{t("groupForm.updated")}</Notice> : null}
      {query.archived ? <Notice>{t("groupAdmin.archived")}</Notice> : null}
      {query.moved ? <Notice>{t("sections.moved")}</Notice> : null}
      {query.deleted ? <Notice>{t("activities.deleted")}</Notice> : null}
      {member.length > 0 ? (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">{member}</p>
      ) : null}
      {details.some((d) => d.value !== null) ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <DetailRows details={details} />
        </dl>
      ) : null}
      {/* The team cash desk's summary for the families when shared (P3.8). */}
      {group.canReadCashDesk ? null : <CashDeskSummary clubId={group.clubId} groupId={group.id} />}
      {/* Chat (P2.1). */}
      <GroupChats clubId={group.clubId} groupId={group.id} archived={group.archived} />
      {calendar ? (
        <section aria-labelledby="group-calendar" className="space-y-3">
          <h2 id="group-calendar" className="text-lg font-semibold">
            {t("group.next")}
          </h2>
          <GroupCalendar
            group={group}
            first={NEXT_ACTIVITIES}
            more={(count) => (
              <p>
                <LinkButton
                  href={`/groups/${group.id}/activities?all=1`}
                  data-testid="group-calendar-all"
                >
                  {t("schedule.showAll", { count })}
                </LinkButton>
              </p>
            )}
          />
        </section>
      ) : null}
      {events && (events.items.length > 0 || plans) ? (
        <section aria-labelledby="group-events" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="group-events" className="text-lg font-semibold">
              {t("events.title")}
            </h2>
            {plans ? (
              <LinkButton
                href={`/clubs/${group.clubId}/events/new?groupId=${group.id}`}
                data-testid="group-new-event"
              >
                {t("events.newTitle")}
              </LinkButton>
            ) : null}
          </div>
          <EventList
            events={events.items.filter((e) => e.status !== "draft")}
            testId="group-events"
          />
          {drafts.length > 0 ? (
            <div className="space-y-2" data-testid="group-drafts">
              <h3 className="flex items-center gap-2 font-semibold">
                {t("events.drafts")}
                <span className="rounded-full bg-notice px-2 py-0.5 text-xs text-notice-fg">
                  {drafts.length}
                </span>
              </h3>
              <EventList events={drafts} />
            </div>
          ) : null}
        </section>
      ) : null}
      {tree ? (
        <GroupTreeList group={group} tree={tree} />
      ) : subgroups.length > 0 ? (
        <section aria-labelledby="subgroups">
          <h2 id="subgroups" className="mb-2 text-lg font-semibold">
            {t("group.subgroups", { group: group.name })}
          </h2>
          <LinkRows
            items={subgroups.map((g) => ({ key: g.id, href: `/groups/${g.id}`, label: g.name }))}
          />
        </section>
      ) : null}
    </div>
  );
}

/** The group's chats the viewer may see (nothing when chat is off for the club). */
async function GroupChats({
  clubId,
  groupId,
  archived,
}: {
  clubId: string;
  groupId: string;
  archived: boolean;
}) {
  const [t, chats] = await Promise.all([
    getTranslations(),
    getGroupChatsIfAllowed(clubId, groupId),
  ]);
  if (!chats || (chats.items.length === 0 && !chats.canCreate)) return null;
  return (
    <section className="space-y-2" data-testid="group-channels">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{t("chat.groupChannels")}</h2>
        {chats.canCreate && !archived ? (
          <LinkButton
            href={`/clubs/${clubId}/chats/new?groupId=${groupId}`}
            data-testid="group-new-channel"
          >
            {t("chat.newChannel")}
          </LinkButton>
        ) : null}
      </div>
      <ul className="divide-y divide-border">
        {chats.items.map((chat) => (
          <li key={chat.id}>
            <ChatRow chat={chat} showContext={false} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The groups below a section (indented by level) or in a collection, with
 * how many are in each: structure and counts, never names of people (P3.20).
 */
async function GroupTreeList({ group, tree }: { group: GroupDetail; tree: GroupTree }) {
  const t = await getTranslations();
  if (tree.items.length === 0) {
    return (
      <section aria-labelledby="subgroups">
        <h2 id="subgroups" className="mb-2 text-lg font-semibold">
          {t("sections.treeTitle", { group: group.name })}
        </h2>
        <p className="text-muted" data-testid="group-tree-empty">
          {t(group.kind === "collection" ? "sections.collectionEmpty" : "sections.treeEmpty")}
        </p>
      </section>
    );
  }
  const indent = ["", "pl-0", "pl-4", "pl-8", "pl-12", "pl-16"];
  return (
    <section aria-labelledby="subgroups">
      <h2 id="subgroups" className="mb-2 text-lg font-semibold">
        {t("sections.treeTitle", { group: group.name })}
      </h2>
      <ul className="divide-y divide-border" data-testid="group-tree">
        {tree.items.map((g) => (
          <li
            key={g.id}
            className={`flex flex-wrap items-center gap-2 py-1.5 ${indent[Math.min(g.depth, 5)] ?? ""}`}
            data-depth={g.depth}
          >
            <RowLink href={`/groups/${g.id}`}>{g.name}</RowLink>
            <RoleBadge label={t(enumKey("kinds", g.kind))} />
            <span className="text-sm text-muted">
              {t("group.memberCount", { count: g.memberCount })}
            </span>
          </li>
        ))}
      </ul>
      {tree.nextCursor ? <p className="text-sm text-muted">{t("sections.treeMore")}</p> : null}
    </section>
  );
}
