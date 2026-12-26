// SPDX-License-Identifier: AGPL-3.0-only
// A group: owners, leaders and members, as the API returns them (people the
// viewer may not see are left out by the API; protected people carry the
// crossed-camera icon). The roster is keyset-paginated. With protected
// people on screen, screenshots are blocked (Android) and the app switcher
// snapshot is blurred (iOS). Since P2.7g the coming activities with "Skapa
// samåkning", and for leaders "Ny aktivitet", "Närvaro", "Nytt anslag" and
// "Ny kanal" (each shown only to those who may). Since P3.20 a section
// lists the groups below it and a collection its groups; neither has
// activities of its own, and a reached member sees the section's chat and
// announcements but not its roster. Since P3.34 at most three buttons come
// before the coming activities; the rest is folded under "Hantera laget".

import { ApiError } from "@laganda/api-client";
import { activityName, enumKey, profileWord } from "@laganda/i18n";
import { GROUP_KINDS_WITHOUT_ACTIVITIES, isSport } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { usePrefetchBudget } from "../../../api/budgets.ts";
import { usePrefetchCashDesk } from "../../../api/cash-desks.ts";
import { useTeamForms } from "../../../api/match-rules.ts";
import {
  type RosterEntry,
  useActivityDefaults,
  useCarpoolSummaries,
  useClubGroups,
  useCollection,
  useGroup,
  useGroupAnnouncements,
  useGroupCalendar,
  useGroupChats,
  useGroupFolders,
  useMyCarpoolSettings,
  useMyPermissions,
  useRoster,
} from "../../../api/queries.ts";
import { AnnouncementRow } from "../../../components/announcements.tsx";
import { CarpoolQuickButton } from "../../../components/carpool.tsx";
import { CashDeskSummarySection } from "../../../components/cash-desks.tsx";
import { ChatRow } from "../../../components/chat-parts.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { groupTree, subtreeOf } from "../../../components/group-tree.ts";
import { PersonName } from "../../../components/person-name.tsx";
import { useDetailLines, withValues } from "../../../components/profile-details.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { RoleBadge } from "../../../components/role-badge.tsx";
import { holds } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { WriteToLeaders } from "../../../components/write-to-leaders.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function GroupScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Group groupId={groupId} />;
}

function Group({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const detailLines = useDetailLines();
  const group = useGroup(groupId);
  const roster = useRoster(groupId);
  // The group's channels (P2.1), in parallel with the group; a club without
  // chat answers 403 and the section stays hidden.
  const chats = useGroupChats(group.data?.clubId, groupId);
  // The group's folders (P2.2); hidden without access or the feature.
  const folders = useGroupFolders(group.data?.clubId, groupId);
  // The group's board (P2.3): pinned and the newest few.
  const board = useGroupAnnouncements(group.data?.clubId, groupId);
  // Sections and collections (P3.20): no activities of their own; a
  // section's groups from the club's (cached) list, a collection's from its rule.
  const kind = group.data?.kind;
  const noActivities = kind !== undefined && GROUP_KINDS_WITHOUT_ACTIVITIES.includes(kind);
  const clubGroups = useClubGroups(kind === "section" ? (group.data?.clubId ?? null) : null);
  const collection = useCollection(groupId, kind === "collection");
  // The coming four weeks (P2.7g): who manages them, "Skapa samåkning".
  const calendar = useGroupCalendar(groupId, !noActivities);
  // The forms it plays (ADR 0073); hidden for those who may not see them.
  const team = useTeamForms(groupId, isSport(group.data?.profile));
  const permissions = useMyPermissions(group.data?.clubId ?? "");
  const carpoolDefaults = useMyCarpoolSettings().data?.settings;
  const coming = (calendar.data?.items ?? []).filter(
    (a) => a.status === "scheduled" && Date.parse(a.startsAt) > Date.now(),
  );
  const carpools = useCarpoolSummaries(
    group.data ? coming.slice(0, 20).map((a) => ({ activityId: a.id, clubId: a.clubId })) : [],
  );
  // P3.8: "Lagkassa" opens at once (cache first).
  usePrefetchCashDesk(group.data?.clubId, groupId, group.data?.canReadCashDesk === true);
  // P3.10: "Budget" too.
  usePrefetchBudget(groupId, group.data?.canReadBudget === true);
  // The kind "Ny aktivitet" begins with, so that the form opens at once.
  useActivityDefaults(groupId, calendar.data?.canManage === true);
  const entries: RosterEntry[] = roster.data?.pages.flatMap((page) => page.items) ?? [];
  const showsProtected =
    entries.some((e) => e.person.protected) || (group.data?.owners ?? []).some((p) => p.protected);
  useProtectScreen(showsProtected, `group-${groupId}`);

  if (!group.data) {
    if (group.isError)
      return (
        <Screen>
          <ErrorView error={group.error} onRetry={() => void group.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const clubId = group.data.clubId;
  // A section's subtree, depth first (its own row left out).
  const below =
    kind === "section" && clubGroups.data
      ? groupTree(subtreeOf(clubGroups.data, groupId)).filter((r) => r.group.id !== groupId)
      : [];
  const inCollection = collection.data?.groups ?? [];
  // Reach is not insight: a reached member may not read the section's roster.
  const rosterHidden = roster.error instanceof ApiError && roster.error.status === 403;
  const leaders = entries.filter((e) => e.functions.some((fn) => fn !== "member"));
  const total = roster.data?.pages[0]?.totalCount ?? entries.length;
  const refresh = () => {
    void group.refetch();
    void roster.refetch();
    void chats.refetch();
    void folders.refetch();
    void board.refetch();
    if (!noActivities) void calendar.refetch();
    if (kind === "section") void clubGroups.refetch();
    if (kind === "collection") void collection.refetch();
  };
  const mayPost =
    permissions.data?.permissions.includes("club.announcements.send") === true ||
    (permissions.data?.groups ?? []).some(
      (g) => g.groupId === groupId && g.permissions.includes("group.announcements.send"),
    );
  // What the group's activity profile (P3.23) says: its words, and the details about members.
  const profile = group.data.profile;
  const word = (which: "member" | "leader" | "part") => profileWord(t, profile?.words, which)?.many;
  const memberFields = (profile?.fields ?? []).filter((f) => f.on === "member");
  const groupDetails = detailLines(
    withValues(profile?.fields ?? [], "group", group.data.fieldValues),
  );
  const canManage = calendar.data?.canManage === true;
  // In sight, before what comes next (P3.34 A6): at most three, with "Skriv till ledarna".
  const firstActions = [
    canManage
      ? {
          label: t("activities.newTitle"),
          href: `/activities/new/${groupId}`,
          testID: "group-new-activity",
        }
      : null,
    calendar.data?.canReadAttendance
      ? {
          label: t("attendance.title"),
          href: `/attendance?groupId=${groupId}`,
          testID: "group-attendance",
        }
      : null,
    mayPost
      ? {
          label: t("mobile.newAnnouncement"),
          href: `/announcements/new?clubId=${clubId}&groupId=${groupId}`,
          testID: "group-new-announcement",
        }
      : null,
  ].filter((a) => a !== null);
  // The rest, folded under "Hantera laget".
  const manageActions = [
    // Roles in the group (P3.2): for those who manage its members.
    holds(permissions.data, "group.members.manage", groupId)
      ? {
          label: t("mobile.admin.groupRoles"),
          href: `/group-roles/${groupId}`,
          testID: "group-roles",
        }
      : null,
    // P3.2 part C: the waiting list and the duty shifts.
    group.data?.canManageWaitlist
      ? {
          label: t("waitlist.tab"),
          href: `/waitlist/${groupId}`,
          testID: "group-waitlist",
        }
      : null,
    canManage
      ? {
          label: t("duties.title"),
          href: `/duties/${groupId}`,
          testID: "group-duties",
        }
      : null,
    group.data?.canReadSizes
      ? {
          label: t("sizes.link"),
          href: `/sizes/${groupId}`,
          testID: "group-sizes",
        }
      : null,
    // P3.22: the season's playing time, for the team's coaches.
    (group.data?.canManagePlayingTime ??
    holds(permissions.data, "group.playing_time.manage", groupId))
      ? {
          label: t("matches.season.title"),
          href: `/playing-time/${groupId}`,
          testID: "group-playing-time",
        }
      : null,
    // P3.23: what the group does, and the details about its members.
    (group.data?.canManage || team.data?.canManage) && !group.data.archived && profile
      ? {
          label: t("profiles.group.title"),
          href: `/group-profile/${groupId}`,
          testID: "group-profile",
        }
      : null,
    memberFields.length > 0 && group.data?.canManageMembers && !group.data.archived
      ? {
          label: t("profiles.memberDetails.title"),
          href: `/member-details/${groupId}`,
          testID: "group-member-details",
        }
      : null,
    // P3.8: the team's cash desk, for its keepers and readers.
    group.data?.canReadCashDesk
      ? {
          label: t("cashDesks.groupTitle"),
          href: `/cash-desk/${groupId}`,
          testID: "group-cash-desk",
        }
      : null,
    // P3.10: the group's budget, for its leaders.
    group.data?.canReadBudget
      ? {
          label: t("budgets.title"),
          href: `/budget/${groupId}`,
          testID: "group-budget",
        }
      : null,
    // P3.7: paid or not per participant, when the club shows it to leaders.
    group.data?.canReadFees
      ? {
          label: t("fees.groupLink"),
          href: `/group-fees/${groupId}`,
          testID: "group-fees",
        }
      : null,
    group.data?.canReadDietary
      ? {
          label: t("dietary.link"),
          href: `/dietary/${groupId}`,
          testID: "group-dietary",
        }
      : null,
    chats.data?.canCreate
      ? {
          label: t("chat.newChannel"),
          href: `/chats/new?clubId=${clubId}&groupId=${groupId}`,
          testID: "group-new-channel",
        }
      : null,
    group.data.canGiveBadges
      ? {
          label: t("badges.title"),
          href: `/group-badges/${groupId}`,
          testID: "group-badges",
        }
      : null,
  ].filter((a) => a !== null);
  const writeToLeaders = <WriteToLeaders clubId={clubId} groupId={groupId} />;
  const memberLines = (entry: RosterEntry) =>
    detailLines(withValues(memberFields, "member", entry.fieldValues)).map(
      (d) => `${d.label}: ${d.text}`,
    );
  const renderEntry = (
    entry: RosterEntry,
    index: number,
    list: RosterEntry[],
    onlyLeaders: boolean,
  ) => (
    <Row key={entry.person.id} last={index === list.length - 1}>
      <PersonName
        avatar="xs"
        person={entry.person}
        href={`/people/${entry.person.id}?clubId=${clubId}`}
      >
        {entry.functions
          .filter((fn) => !onlyLeaders || fn !== "member")
          .map((fn) => (
            <RoleBadge
              key={fn}
              tone={fn === "member" ? "neutral" : "accent"}
              label={t(enumKey("functions", fn))}
            />
          ))}
      </PersonName>
      {memberLines(entry).map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
    </Row>
  );

  return (
    <Screen
      refreshing={group.isRefetching || roster.isRefetching}
      onRefresh={refresh}
      testID="group-screen"
    >
      <Stack.Screen options={{ title: group.data.name }} />
      <View style={{ flexDirection: "row", gap: theme.space(2), flexWrap: "wrap" }}>
        <RoleBadge label={t(enumKey("kinds", group.data.kind))} />
        {profile && profile.source !== "none" ? (
          <RoleBadge
            label={activityName(t, profile, team.data?.items.map((i) => i.format) ?? [])}
          />
        ) : null}
      </View>
      {groupDetails.map((d) => (
        <Muted key={d.key}>{`${d.label}: ${d.text}`}</Muted>
      ))}
      <DataAge updatedAt={roster.dataUpdatedAt || group.dataUpdatedAt} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {firstActions.map((a) => (
          <Button
            key={a.testID}
            kind="secondary"
            label={a.label}
            onPress={() => router.push(a.href)}
            testID={a.testID}
          />
        ))}
        {firstActions.length < 3 ? writeToLeaders : null}
      </View>
      {coming.length > 0 ? (
        <Section title={t("mobile.coming")}>
          {coming.slice(0, 8).map((a, index, list) => (
            <Row
              key={a.id}
              onPress={() => router.push(`/activities/${a.id}`)}
              last={index === list.length - 1}
              testID={`group-activity-${a.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{a.title}</Body>
              <Muted>
                {format.dateTime(new Date(a.startsAt), {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: a.timeZone,
                })}
                {a.location?.name || a.locationText
                  ? ` · ${a.location?.name ?? a.locationText}`
                  : ""}
              </Muted>
              <CarpoolQuickButton
                activityId={a.id}
                summary={carpools.get(a.id)}
                settings={carpoolDefaults}
                returnPlace={a.location?.name ?? a.locationText}
              />
            </Row>
          ))}
        </Section>
      ) : null}
      {manageActions.length > 0 ? (
        <Section
          title={t("mobile.easier.manage", { team: kind === "team" ? "yes" : "no" })}
          collapsible
          initiallyCollapsed
          summary={String(manageActions.length)}
          testID="group-manage"
        >
          {manageActions.map((a, index) => (
            <Row
              key={a.testID}
              onPress={() => router.push(a.href)}
              accessibilityLabel={a.label}
              last={index === manageActions.length - 1}
              testID={a.testID}
            >
              <Body>{a.label}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {kind === "section" || kind === "collection" ? (
        <Section
          title={t(kind === "section" ? "sections.appSubgroups" : "sections.appCollectionGroups")}
          testID="group-subgroups"
        >
          <Muted style={{ paddingTop: theme.space(2) }}>
            {t(kind === "section" ? "sections.appReach" : "sections.appCollectionReach")}
          </Muted>
          {(kind === "section" ? below : inCollection.map((g) => ({ group: g, depth: 1 }))).map(
            ({ group: g, depth }, index, list) => (
              <Row
                key={g.id}
                onPress={() => router.push(`/groups/${g.id}`)}
                last={index === list.length - 1}
                testID={`group-subgroup-${g.id}`}
              >
                <View
                  style={{
                    paddingLeft: Math.max(0, depth - 1) * theme.space(4),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: theme.space(2),
                    flexWrap: "wrap",
                  }}
                >
                  <Body>{g.name}</Body>
                  <RoleBadge label={t(enumKey("kinds", g.kind))} />
                </View>
              </Row>
            ),
          )}
        </Section>
      ) : null}
      {chats.data ? (
        <Section title={t("chat.groupChannels")}>
          {chats.data.items.length === 0 ? (
            <Muted style={{ paddingVertical: theme.space(2) }}>{t("chat.groupChannelsHint")}</Muted>
          ) : (
            chats.data.items.map((chat, index, list) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                showContext={false}
                last={index === list.length - 1}
              />
            ))
          )}
        </Section>
      ) : null}
      {board.data && board.data.pinned.length + board.data.items.length > 0 ? (
        <Section title={t("announcements.title")}>
          {[...board.data.pinned, ...board.data.items].map((a, index, list) => (
            <AnnouncementRow key={a.id} announcement={a} last={index === list.length - 1} />
          ))}
        </Section>
      ) : null}
      {folders.data && folders.data.items.length > 0 ? (
        <Section title={t("documents.title")}>
          {folders.data.items.map((folder, index, list) => (
            <Row
              key={folder.id}
              onPress={() => router.push(`/documents/${clubId}/${folder.id}`)}
              last={index === list.length - 1}
              testID={`group-folder-${folder.id}`}
            >
              <Body>{folder.name}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {/* The cash desk's summary for the families, when shared (P3.9). */}
      {clubId && group.data && group.data.canReadCashDesk !== true ? (
        <CashDeskSummarySection clubId={clubId} groupId={groupId} />
      ) : null}
      <Section
        title={t("group.owners")}
        collapsible
        storageKey="group.owners"
        summary={String(group.data.owners.length)}
        testID="group-owners"
      >
        {group.data.owners.length === 0 ? (
          <EmptyState title={t("group.noOwners")} />
        ) : (
          group.data.owners.map((person, index) => (
            <Row key={person.id} last={index === group.data.owners.length - 1}>
              <PersonName
                avatar="xs"
                person={person}
                href={`/people/${person.id}?clubId=${clubId}`}
              />
            </Row>
          ))
        )}
      </Section>
      {group.data?.profile?.tools.includes("repertoire") ? (
        <Button
          kind="secondary"
          label={t("profiles.toolNames.repertoire")}
          onPress={() => router.push(`/group-works/${groupId}`)}
          testID="group-works"
        />
      ) : null}
      {group.data?.profile?.tools.includes("rules") ? (
        <Button
          kind="secondary"
          label={t("profiles.toolNames.rules")}
          onPress={() => router.push(`/match-rules/${groupId}`)}
          testID="group-rules"
        />
      ) : null}
      {rosterHidden ? (
        <Section title={t("group.members")}>
          <Muted style={{ paddingVertical: theme.space(2) }} testID="roster-hidden">
            {t("group.rosterHidden")}
          </Muted>
        </Section>
      ) : roster.isError ? (
        <Section title={t("group.members")}>
          <ErrorView error={roster.error} onRetry={() => void roster.refetch()} />
        </Section>
      ) : (
        <>
          <Section
            title={word("leader") ?? t("group.leaders")}
            collapsible
            storageKey="group.leaders"
            summary={String(leaders.length)}
            testID="group-leaders"
          >
            {leaders.length === 0 ? (
              <EmptyState title={t("group.noLeaders")} />
            ) : (
              leaders.map((entry, index, list) => renderEntry(entry, index, list, true))
            )}
          </Section>
          {firstActions.length < 3 ? null : writeToLeaders}
          <Section title={word("member") ?? t("group.members")}>
            <Muted style={{ paddingTop: theme.space(2) }}>
              {t("group.memberCount", { count: total })}
            </Muted>
            {noActivities ? null : (
              <Button
                kind="secondary"
                label={word("part") ?? t("profiles.parts.title")}
                onPress={() => router.push(`/group-parts/${groupId}`)}
                testID="group-parts"
              />
            )}
            {entries.length === 0 && !roster.isPending ? (
              <EmptyState title={t("group.noMembers")} />
            ) : (
              entries.map((entry, index, list) => renderEntry(entry, index, list, false))
            )}
          </Section>
          {roster.hasNextPage ? (
            <Button
              label={t("common.loadMore")}
              kind="secondary"
              busy={roster.isFetchingNextPage}
              onPress={() => void roster.fetchNextPage()}
              testID="roster-more"
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}
