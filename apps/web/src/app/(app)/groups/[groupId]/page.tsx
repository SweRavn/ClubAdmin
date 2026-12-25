// SPDX-License-Identifier: AGPL-3.0-only
// A group: details, owners, leaders and members. People appear only as the
// API presents them (PersonSummary): hidden people are not in the response,
// protected people the viewer may see carry the crossed-camera icon.
import { enumKey, profileFieldName, profileName, profileWord } from "@laganda/i18n";
import {
  GROUP_FUNCTIONS,
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  type GroupDetail,
  type GroupFunction,
  type GroupTree,
  PUBLIC_GROUP_KINDS,
} from "@laganda/shared";
import { EmptyState, personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "../../../../components/action-form.tsx";
import { DetailRows, detailText, withValues } from "../../../../components/activity-profiles.tsx";
import { Agenda, agendaItemOf, weekOffset, weekRange } from "../../../../components/agenda.tsx";
import { CarpoolQuick } from "../../../../components/carpool-quick.tsx";
import { CashDeskSummary } from "../../../../components/cash-desk-summary.tsx";
import { ChatRow } from "../../../../components/chat-parts.tsx";
import { EventList } from "../../../../components/event-list.tsx";
import { Notice } from "../../../../components/form-error.tsx";
import { membersOfGroup } from "../../../../components/group-membership.ts";
import { HistoryLink } from "../../../../components/history-view.tsx";
import { LazyGroupRoster } from "../../../../components/lazy-group-roster.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { RosterEntry } from "../../../../components/roster-entry.tsx";
import { SubscribeCalendar } from "../../../../components/subscribe-calendar.tsx";
import {
  getCarpoolSummaries,
  getCashDeskSummary,
  getClub,
  getClubGroups,
  getEntitlements,
  getGroup,
  getGroupCalendarIfAllowed,
  getGroupChatsIfAllowed,
  getGroupEvents,
  getGroupMembers,
  getGroupPosts,
  getGroupTree,
  getMe,
  getMyCarpoolSettings,
  getMyGroups,
  getMyPermissions,
  getMyWards,
  getSchedule,
} from "../../../../server/data.ts";

type Params = {
  params: Promise<{ groupId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};
const PAGE_SIZE = 100;
const CALENDAR_WEEKS = 4;

/** Roster page size: `?limit=` between 10 and 200, else 100. */
function pageSize(value: string | string[] | undefined): number {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isInteger(n) ? Math.min(200, Math.max(10, n)) : PAGE_SIZE;
}

export async function generateMetadata({ params }: Params) {
  return { title: (await getGroup((await params).groupId)).name };
}

export default async function GroupPage({ params, searchParams }: Params) {
  const { groupId } = await params;
  const query = (await searchParams) ?? {};
  const limit = pageSize(query.limit);
  const week = weekOffset(query.week);
  const range = weekRange(week, CALENDAR_WEEKS);
  // The layout read the group already (one read per request).
  const group = await getGroup(groupId);
  // Sections and collections have no activities of their own (P3.20): their groups do.
  const noActivities = GROUP_KINDS_WITHOUT_ACTIVITIES.includes(group.kind);
  const hasTree = group.kind === "section" || group.kind === "collection";
  const [t, locale, roster, calendar, tree] = await Promise.all([
    getTranslations(),
    getLocale(),
    getGroupMembers(groupId, limit),
    noActivities ? null : getGroupCalendarIfAllowed(groupId, range.from, range.to),
    hasTree ? getGroupTree(groupId) : null,
  ]);
  const [club, groups, events, me, myGroups, wards, mySchedule, permissions] = await Promise.all([
    getClub(group.clubId),
    getClubGroups(group.clubId),
    // Events (P1.6): for those who see the group's activities.
    calendar ? getGroupEvents(group.id, new Date().toISOString()) : null,
    getMe(),
    getMyGroups(),
    getMyWards(),
    // My family's answers on the group's activities (P2.7c), as in "Mitt schema".
    calendar ? getSchedule(range.from, range.to).catch(() => null) : null,
    getMyPermissions(group.clubId),
    // Read by the sections below: fetched with the rest, so that the page
    // arrives whole without waiting for them in turn (ADR 0055, rule 8).
    getGroupChatsIfAllowed(group.clubId, group.id),
    group.canReadCashDesk ? null : getCashDeskSummary(group.clubId, group.id),
  ]);
  // What the team shows on the club's public page (P3.11).
  const mayHavePage =
    PUBLIC_GROUP_KINDS.some((kind) => kind === group.kind) &&
    !group.archived &&
    // Off for the installation, or not in the club's plan: no link to a page that is not there.
    (await getEntitlements(group.clubId))?.features.public_pages === true;
  const publicPage =
    mayHavePage &&
    (group.canManage ||
      permissions.groups.some(
        (g) => g.groupId === group.id && g.permissions.includes("group.public_page.manage"),
      ));
  // Match reports and posts (part B): for those the team lets write.
  const posts = mayHavePage ? await getGroupPosts(group.id, "limit=1") : null;
  // "Skapa samåkning" for those who keep car-pool defaults (P2.7f).
  const carpoolDefaults = calendar ? (await getMyCarpoolSettings()).settings : null;
  const mine = new Map((mySchedule?.items ?? []).map((e) => [e.activityId, e]));
  const carpools = await getCarpoolSummaries(
    (calendar?.items ?? [])
      .filter(
        (a) => mine.has(a.id) && a.status === "scheduled" && Date.parse(a.startsAt) > Date.now(),
      )
      .map((a) => ({ activityId: a.id, clubId: group.clubId })),
  );
  /** A group calendar item with my family's answers and car pool (P2.7c). */
  const withMine = (item: ReturnType<typeof agendaItemOf>) => {
    const entry = mine.get(item.id);
    if (!entry) return item;
    const carpool = carpools.get(item.id);
    const quick =
      carpoolDefaults &&
      carpool?.open &&
      carpool.canOffer &&
      !carpool.offers.some((o) => o.mine) ? (
        <CarpoolQuick activityId={item.id} settings={carpoolDefaults} returnPlace={item.place} />
      ) : null;
    return {
      ...item,
      ...(quick ? { actions: quick } : {}),
      carpool,
      respondBy: entry.respondBy ?? null,
      ...(entry.responseMode ? { responseMode: entry.responseMode } : {}),
      responses: (entry.responses ?? []).map((r) => {
        const who = entry.people.find((p) => p.id === r.personId);
        return {
          personId: r.personId,
          label: entry.people.length > 1 && who ? personLabel(who) : null,
          status: r.status,
          canRespond: r.canRespond,
        };
      }),
    };
  };
  // Joining or queueing is offered only for those not in the group yet (P2.7b).
  const inGroup = membersOfGroup(myGroups, me.personId, group.id);
  const candidates = [
    me.personId,
    ...wards.wards.filter((w) => w.rights.includes("act_on_behalf")).map((w) => w.person.id),
  ];
  const canStillJoin = candidates.some((id) => !inGroup.has(id));
  const wardsInGroup = wards.wards.filter((w) => inGroup.has(w.person.id));
  const parent = groups.find((g) => g.id === group.parentGroupId) ?? null;
  const subgroups = groups.filter((g) => g.parentGroupId === group.id && !g.archived);
  const leaders =
    roster?.items.filter((entry) => entry.functions.some((fn) => fn !== "member")) ?? [];
  const protectedLabel = t("protected.tooltip");
  const profile = (personId: string) => `/people/${personId}?clubId=${group.clubId}`;
  // What the group's activity profile (P3.23) says: its words, and the details about members.
  const activityProfile = group.profile;
  const memberWord = profileWord(t, activityProfile?.words, "member");
  const leaderWord = profileWord(t, activityProfile?.words, "leader");
  const partWord = profileWord(t, activityProfile?.words, "part");
  const memberFields = (activityProfile?.fields ?? []).filter((f) => f.on === "member");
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
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm text-muted">
          <a href={`/clubs/${club.id}`} className="underline">
            {club.name}
          </a>
          {parent ? (
            <>
              {" / "}
              <a href={`/groups/${parent.id}`} className="underline">
                {parent.name}
              </a>
            </>
          ) : null}
        </p>
        <PageHeading
          helpTopic="groups.home"
          className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-semibold"
          data-testid="group-name"
        >
          {group.name}
          <RoleBadge label={t(enumKey("kinds", group.kind))} />
          {group.archived ? <RoleBadge label={t("groups.archived")} /> : null}
        </PageHeading>
        <HistoryLink clubId={group.clubId} href={`/groups/${group.id}/history`} />
        <p className="mt-1 text-sm">
          <a
            href={`/groups/${group.id}/announcements`}
            className="underline"
            data-testid="group-announcements-link"
          >
            {t("announcements.title")}
          </a>
          {" · "}
          <a
            href={`/groups/${group.id}/documents`}
            className="underline"
            data-testid="group-documents-link"
          >
            {t("documents.title")}
          </a>
          {group.profile?.tools.includes("repertoire") ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/works`}
                className="underline"
                data-testid="group-works-link"
              >
                {t("profiles.toolNames.repertoire")}
              </a>
            </>
          ) : null}
          {group.profile?.tools.includes("rules") ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/rules`}
                className="underline"
                data-testid="group-rules-link"
              >
                {t("profiles.toolNames.rules")}
              </a>
            </>
          ) : null}
          {group.canGiveBadges ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/badges`}
                className="underline"
                data-testid="group-badges-link"
              >
                {t("badges.title")}
              </a>
            </>
          ) : null}
          {group.canManagePlayingTime ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/playing-time`}
                className="underline"
                data-testid="group-playing-time-link"
              >
                {t("matches.season.title")}
              </a>
              {" · "}
              <a
                href={`/clubs/${group.clubId}/match-formats`}
                className="underline"
                data-testid="group-match-formats-link"
              >
                {t("matches.admin.title")}
              </a>
            </>
          ) : null}
          {group.canReadCashDesk ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/cash-desk`}
                className="underline"
                data-testid="group-cash-desk-link"
              >
                {t("cashDesks.groupTitle")}
              </a>
            </>
          ) : null}
          {group.canReadBudget ? (
            <>
              {" · "}
              <a
                href={`/groups/${group.id}/budget`}
                className="underline"
                data-testid="group-budget-link"
              >
                {t("budgets.title")}
              </a>
            </>
          ) : null}
        </p>
        {query.saved ? <Notice>{t("groupForm.saved")}</Notice> : null}
        {query.updated ? <Notice>{t("groupForm.updated")}</Notice> : null}
        {query.archived ? <Notice>{t("groupAdmin.archived")}</Notice> : null}
        {query.moved ? <Notice>{t("sections.moved")}</Notice> : null}
        {!noActivities &&
        (group.canManageWaitlist || (group.admissionMode !== "closed" && !group.archived)) ? (
          <p className="mt-2 flex flex-wrap items-center gap-2">
            {group.canManageWaitlist ? (
              <a
                href={`/groups/${group.id}/waitlist`}
                className={secondaryButtonClass}
                data-testid="group-waitlist-link"
              >
                {t("waitlist.tab")}
              </a>
            ) : null}
            {inGroup.has(me.personId) ? (
              <span className="text-sm" data-testid="group-you-are-member">
                {t("waitlist.youAreMember")}
              </span>
            ) : null}
            {wardsInGroup.map((w) => (
              <span key={w.person.id} className="text-sm" data-testid="group-ward-is-member">
                {t("waitlist.wardIsMember", { name: personLabel(w.person) })}
              </span>
            ))}
            {group.admissionMode !== "closed" && !group.archived && canStillJoin ? (
              <a
                href={`/clubs/find/${group.clubId}?group=${group.id}`}
                className={secondaryButtonClass}
                data-testid="group-join-waitlist"
              >
                {/* P1.14: direct groups take an application an owner admits. */}
                {group.admissionMode === "direct" ? t("waitlist.applyPlace") : t("waitlist.join")}
              </a>
            ) : null}
            {group.waitingCount !== undefined ? (
              <span className="text-sm text-muted" data-testid="group-waiting-count">
                {t("waitlist.groupWaiting", { count: group.waitingCount })}
              </span>
            ) : null}
          </p>
        ) : null}
        {!noActivities &&
        group.admissionMode === "closed" &&
        !group.archived &&
        !group.canManageWaitlist ? (
          <p className="mt-2 text-sm text-muted" data-testid="group-closed-note">
            {t("waitlist.closedGroup")}
          </p>
        ) : null}
        {!group.canManage && (group.canManageMembers || group.canManageOwners) ? (
          <p className="mt-2">
            <a
              href={`/groups/${group.id}/manage`}
              className={secondaryButtonClass}
              data-testid="group-manage-link"
            >
              {t("groupAdmin.manageLink")}
            </a>
          </p>
        ) : null}
        {publicPage ? (
          <p className="mt-2">
            <a
              href={`/groups/${group.id}/public-page`}
              className={secondaryButtonClass}
              data-testid="group-public-page"
            >
              {t("publicSiteAdmin.team.link")}
            </a>
          </p>
        ) : null}
        {posts && (posts.kinds.length > 0 || posts.items.length > 0) ? (
          <p className="mt-2">
            <a
              href={`/groups/${group.id}/public-posts`}
              className={secondaryButtonClass}
              data-testid="group-public-posts"
            >
              {t("publicSiteAdmin.team.posts.title")}
            </a>
          </p>
        ) : null}
        {group.canManage ? (
          <p className="mt-2 flex flex-wrap gap-2">
            <a
              href={`/groups/${group.id}/edit`}
              className={secondaryButtonClass}
              data-testid="group-edit"
            >
              {t("groupForm.editTitle")}
            </a>
            <a
              href={`/groups/${group.id}/manage`}
              className={secondaryButtonClass}
              data-testid="group-manage-link"
            >
              {t("groupAdmin.manageLink")}
            </a>
            {!group.archived && group.kind !== "collection" ? (
              <a
                href={`/clubs/${group.clubId}/groups/new?parentGroupId=${group.id}`}
                className={secondaryButtonClass}
                data-testid="group-new-subgroup"
              >
                {t("groupForm.newSubgroup")}
              </a>
            ) : null}
          </p>
        ) : null}
        <SectionLinks group={group} />
        <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          {activityProfile && (activityProfile.source !== "none" || group.canManage) ? (
            <>
              <dt className="text-muted">{t("profiles.group.title")}</dt>
              <dd data-testid="group-activity-profile">
                {profileName(t, activityProfile)}
                {activityProfile.source === "above" && activityProfile.from ? (
                  <span className="text-muted">
                    {" ("}
                    {t("profiles.group.above", { group: activityProfile.from.name })}
                    {")"}
                  </span>
                ) : null}
                {group.canManage && !group.archived ? (
                  <>
                    {" · "}
                    <a
                      href={`/groups/${group.id}/profile`}
                      className="underline"
                      data-testid="group-profile-link"
                    >
                      {t("profiles.group.change")}
                    </a>
                  </>
                ) : null}
              </dd>
            </>
          ) : null}
          <DetailRows
            details={withValues(activityProfile?.fields ?? [], "group", group.fieldValues)}
          />
          {group.sport ? (
            <>
              <dt className="text-muted">{t("group.sport")}</dt>
              <dd>{group.sport}</dd>
            </>
          ) : null}
          {group.birthYearFrom !== null && group.birthYearTo !== null ? (
            <>
              <dt className="text-muted">{t("group.birthYears")}</dt>
              <dd>
                {t("group.birthYearRange", {
                  from: String(group.birthYearFrom),
                  to: String(group.birthYearTo),
                })}
              </dd>
            </>
          ) : null}
          {group.capacity !== null ? (
            <>
              <dt className="text-muted">{t("group.capacity")}</dt>
              <dd>{group.capacity}</dd>
            </>
          ) : null}
        </dl>
      </div>
      {/* The team cash desk's summary for the families when shared (P3.8). */}
      {group.canReadCashDesk ? null : <CashDeskSummary clubId={group.clubId} groupId={group.id} />}
      {/* Chat (P2.1). */}
      <GroupChannels clubId={group.clubId} groupId={group.id} archived={group.archived} />

      {events && (events.items.length > 0 || calendar?.canManage) ? (
        <section aria-labelledby="group-events" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="group-events" className="text-lg font-semibold">
              {t("events.title")}
            </h2>
            {calendar?.canManage ? (
              <a
                href={`/clubs/${club.id}/events/new?groupId=${group.id}`}
                className={secondaryButtonClass}
                data-testid="group-new-event"
              >
                {t("events.newTitle")}
              </a>
            ) : null}
          </div>
          <EventList
            events={events.items.filter((e) => e.status !== "draft")}
            testId="group-events"
          />
          {events.items.some((e) => e.status === "draft") ? (
            <div className="space-y-2" data-testid="group-drafts">
              <h3 className="flex items-center gap-2 font-semibold">
                {t("events.drafts")}
                <span className="rounded-full bg-notice px-2 py-0.5 text-xs text-notice-fg">
                  {events.items.filter((e) => e.status === "draft").length}
                </span>
              </h3>
              <EventList events={events.items.filter((e) => e.status === "draft")} />
            </div>
          ) : null}
        </section>
      ) : null}

      {query.deleted ? <Notice>{t("activities.deleted")}</Notice> : null}
      {calendar ? (
        <section aria-labelledby="group-calendar" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="group-calendar" className="text-lg font-semibold">
              {t("activities.calendar")}
            </h2>
            {/* Car-pool statistics (P2.5): what each member sees is the API's. */}
            <a
              href={`/groups/${group.id}/carpools`}
              className="text-sm underline"
              data-testid="group-carpool-stats"
            >
              {t("carpool.stats")}
            </a>
            <a
              href={`/groups/${group.id}/programmes`}
              className="text-sm underline"
              data-testid="group-programmes"
            >
              {t("programmes.title")}
            </a>
            {calendar.canManage || calendar.canReadAttendance ? (
              <div className="flex flex-wrap gap-2">
                {calendar.canManage ? (
                  <a
                    href={`/groups/${group.id}/duties`}
                    className={secondaryButtonClass}
                    data-testid="group-duties"
                  >
                    {t("duties.title")}
                  </a>
                ) : null}
                {group.canReadSizes ? (
                  <a
                    href={`/groups/${group.id}/sizes`}
                    className={secondaryButtonClass}
                    data-testid="group-sizes"
                  >
                    {t("sizes.link")}
                  </a>
                ) : null}
                {group.canReadDietary ? (
                  <a
                    href={`/groups/${group.id}/dietary`}
                    className={secondaryButtonClass}
                    data-testid="group-dietary"
                  >
                    {t("dietary.link")}
                  </a>
                ) : null}
                {group.canReadFees ? (
                  <a
                    href={`/groups/${group.id}/fees`}
                    className={secondaryButtonClass}
                    data-testid="group-fees"
                  >
                    {t("fees.groupLink")}
                  </a>
                ) : null}
                {calendar.canReadAttendance ? (
                  <a
                    href={`/groups/${group.id}/attendance`}
                    className={secondaryButtonClass}
                    data-testid="group-attendance"
                  >
                    {t("attendance.summary")}
                  </a>
                ) : null}
                {calendar.canReadAttendance ? (
                  <a
                    href={`/groups/${group.id}/consents`}
                    className={secondaryButtonClass}
                    data-testid="group-consents"
                  >
                    {t("privacy.groupConsents")}
                  </a>
                ) : null}
                {calendar.canManage ? (
                  <>
                    <a
                      href={`/groups/${group.id}/activities/new`}
                      className={secondaryButtonClass}
                      data-testid="new-activity"
                    >
                      {t("activities.newTitle")}
                    </a>
                    <a
                      href={`/groups/${group.id}/series/new`}
                      className={secondaryButtonClass}
                      data-testid="new-series"
                    >
                      {t("series.newTitle")}
                    </a>
                    {/* Facility booking (P3.15): the group's times at the club's places. */}
                    <a
                      href={`/groups/${group.id}/bookings`}
                      className={secondaryButtonClass}
                      data-testid="group-bookings"
                    >
                      {t("facilities.groupTitle")}
                    </a>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
          <Agenda
            items={calendar.items.map((a) => withMine(agendaItemOf(a)))}
            emptyText={t("activities.noneInRange")}
            testId="group-calendar"
          />
          <SubscribeCalendar target="group" targetId={group.id} />
          <nav className="flex justify-between text-sm" aria-label={t("schedule.weeks")}>
            <a href={`/groups/${group.id}?week=${week - CALENDAR_WEEKS}`} className="underline">
              {t("schedule.earlier")}
            </a>
            <a href={`/groups/${group.id}?week=${week + CALENDAR_WEEKS}`} className="underline">
              {t("schedule.later")}
            </a>
          </nav>
        </section>
      ) : null}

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
            {group.kind === "section" || group.kind === "collection" ? null : (
              <p className="mb-2 flex flex-wrap gap-x-4 text-sm">
                <a
                  href={`/groups/${group.id}/parts`}
                  className="underline"
                  data-testid="group-parts-link"
                >
                  {partWord?.many ?? t("profiles.parts.title")}
                </a>
                {memberFields.length > 0 && group.canManageMembers && !group.archived ? (
                  <a
                    href={`/groups/${group.id}/member-details`}
                    className="underline"
                    data-testid="group-member-details-link"
                  >
                    {t("profiles.memberDetails.title")}
                  </a>
                ) : null}
              </p>
            )}
            {group.canManageMembers && !group.archived ? (
              <p className="mb-2 text-sm">
                <a
                  href={`/groups/${group.id}/manage?guest=1#add-member`}
                  className="underline"
                  data-testid="group-add-guest"
                >
                  {t("group.addGuest")}
                </a>
                <span className="block text-muted">{t("group.guestHint")}</span>
              </p>
            ) : null}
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
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {tree ? (
        <GroupTreeList group={group} tree={tree} />
      ) : subgroups.length > 0 ? (
        <section aria-labelledby="subgroups">
          <h2 id="subgroups" className="mb-2 text-lg font-semibold">
            {t("group.subgroups", { group: group.name })}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {subgroups.map((g) => (
              <li key={g.id}>
                <a
                  href={`/groups/${g.id}`}
                  className="inline-block rounded-md border border-border px-3 py-1.5 hover:bg-surface"
                >
                  {g.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** The group's channels the viewer may see (nothing when chat is off for the club). */
async function GroupChannels({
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
          <a
            href={`/clubs/${clubId}/chats/new?groupId=${groupId}`}
            className={secondaryButtonClass}
            data-testid="group-new-channel"
          >
            {t("chat.newChannel")}
          </a>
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

/** A section's or collection's links (P3.20): its groups, who it reaches, its money, moving it. */
async function SectionLinks({ group }: { group: GroupDetail }) {
  const t = await getTranslations();
  const links = [
    group.kind === "collection"
      ? {
          href: `/groups/${group.id}/collection`,
          label: t("sections.collectionGroups"),
          id: "collection",
        }
      : null,
    group.canReadReachedMembers
      ? { href: `/groups/${group.id}/reached`, label: t("sections.reachedTitle"), id: "reached" }
      : null,
    group.canReadMoneySummary
      ? { href: `/groups/${group.id}/money`, label: t("sections.moneyTitle"), id: "money" }
      : null,
    group.canMove && !group.archived
      ? { href: `/groups/${group.id}/move`, label: t("sections.moveTitle"), id: "move" }
      : null,
  ].filter((l) => l !== null);
  if (links.length === 0) return null;
  return (
    <p className="mt-2 flex flex-wrap gap-2">
      {links.map((l) => (
        <a
          key={l.id}
          href={l.href}
          className={secondaryButtonClass}
          data-testid={`group-${l.id}-link`}
        >
          {l.label}
        </a>
      ))}
    </p>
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
            <a
              href={`/groups/${g.id}`}
              className="font-medium text-accent underline-offset-2 hover:underline"
            >
              {g.name}
            </a>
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
