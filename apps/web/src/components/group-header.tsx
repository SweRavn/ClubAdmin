// SPDX-License-Identifier: AGPL-3.0-only
// The top of a group's pages (ADR 0055, rule 12): its name, what it is, and
// tabs for the parts of what it does. A part with several pages has a page of
// its own with a row for each (GroupPart); with one, the tab leads straight
// there. Everything only for those who may open it; the pages check again.
import { enumKey, profileName, profileWord } from "@laganda/i18n";
import {
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  type GroupDetail,
  PUBLIC_GROUP_KINDS,
} from "@laganda/shared";
import { LinkButton, LinkRows, type MoreItem, type RowItem, type TabItem } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache, type ReactNode } from "react";

import {
  getEntitlements,
  getGroup,
  getGroupCalendarIfAllowed,
  getGroupPosts,
  getMyPermissions,
} from "../server/data.ts";
import { historyItem, type Parts, pathBelow, SubPageHeader } from "./thing-header.tsx";

export const GROUP_PARTS = ["activities", "members", "match", "money", "settings"] as const;
export type GroupPartKey = (typeof GROUP_PARTS)[number];

interface Part {
  key: string;
  label: string;
  /** Shows something itself, not only its rows: the calendar, who is in the group. */
  page?: boolean;
  rows: RowItem[];
}

/** The pages of a group that belong to a tab, by the first part of their address. */
const TAB_OF: Record<string, string> = {
  activities: "activities",
  attendance: "activities",
  programmes: "activities",
  duties: "activities",
  carpools: "activities",
  bookings: "activities",
  series: "activities",
  members: "members",
  manage: "members",
  parts: "members",
  "member-details": "members",
  sizes: "members",
  dietary: "members",
  consents: "members",
  waitlist: "members",
  reached: "members",
  collection: "members",
  announcements: "announcements",
  documents: "documents",
  match: "match",
  rules: "match",
  "playing-time": "match",
  works: "match",
  badges: "match",
  money: "money",
  "cash-desk": "money",
  budget: "money",
  fees: "money",
  settings: "settings",
  edit: "settings",
  profile: "settings",
  automations: "settings",
  "public-page": "settings",
  "public-posts": "activities",
  move: "settings",
  archive: "settings",
  history: "settings",
};

/** The parts of a group for the viewer, with their pages. */
const groupParts = cache(async (groupId: string): Promise<Part[]> => {
  const group = await getGroup(groupId);
  const noActivities = GROUP_KINDS_WITHOUT_ACTIVITIES.includes(group.kind);
  const now = new Date();
  const mayHavePage = PUBLIC_GROUP_KINDS.some((kind) => kind === group.kind) && !group.archived;
  const [t, calendar, entitlements, permissions] = await Promise.all([
    getTranslations(),
    // What the viewer may do with the activities is said with the calendar: a minute of it.
    noActivities
      ? null
      : getGroupCalendarIfAllowed(
          group.id,
          now.toISOString(),
          new Date(now.getTime() + 60_000).toISOString(),
        ),
    mayHavePage ? getEntitlements(group.clubId) : null,
    mayHavePage ? getMyPermissions(group.clubId) : null,
  ]);
  const onSite = entitlements?.features.public_pages === true;
  const posts = onSite ? await getGroupPosts(group.id, "limit=1") : null;
  const base = `/groups/${group.id}`;
  const tools = group.profile?.tools ?? [];
  const plans = calendar?.canManage === true;
  const reads = calendar?.canReadAttendance === true;
  const row = (
    key: string,
    label: string,
    hint: string | null = null,
    path = `${base}/${key}`,
  ): RowItem => ({ key, href: path, label, hint, testId: `group-row-${key}` });
  const when = (yes: unknown, item: () => RowItem) => (yes ? [item()] : []);
  const matches = group.canManagePlayingTime || tools.includes("rules");
  return [
    {
      key: "activities",
      label: t("group.tabs.activities"),
      page: calendar !== null,
      rows: [
        ...(calendar
          ? [
              ...when(reads, () =>
                row("attendance", t("attendance.summary"), t("group.rows.attendance")),
              ),
              ...when(plans, () => row("duties", t("duties.title"), t("group.rows.duties"))),
              ...when(plans, () =>
                row("bookings", t("facilities.groupTitle"), t("group.rows.bookings")),
              ),
              row("programmes", t("programmes.title"), t("group.rows.programmes")),
              row("carpools", t("carpool.stats"), t("group.rows.carpools")),
            ]
          : []),
        ...when(posts && (posts.kinds.length > 0 || posts.items.length > 0), () =>
          row("public-posts", t("publicSiteAdmin.team.posts.title"), t("group.rows.publicPosts")),
        ),
      ],
    },
    {
      key: "members",
      label: profileWord(t, group.profile?.words, "member")?.many ?? t("group.members"),
      page: true,
      rows: [
        ...when(group.kind === "collection", () =>
          row("collection", t("sections.collectionGroups"), t("group.rows.collection")),
        ),
        ...when(group.canManage || group.canManageMembers || group.canManageOwners, () =>
          row("manage", t("groupAdmin.title"), t("group.rows.manage")),
        ),
        ...when(group.kind !== "section" && group.kind !== "collection", () =>
          row(
            "parts",
            profileWord(t, group.profile?.words, "part")?.many ?? t("profiles.parts.title"),
            t("group.rows.parts"),
          ),
        ),
        ...when(
          group.canManageMembers &&
            !group.archived &&
            (group.profile?.fields ?? []).some((f) => f.on === "member"),
          () =>
            row("member-details", t("profiles.memberDetails.title"), t("group.rows.memberDetails")),
        ),
        ...when(group.canManageWaitlist, () =>
          row("waitlist", t("waitlist.tab"), t("group.rows.waitlist")),
        ),
        ...when(group.canReadSizes, () => row("sizes", t("sizes.link"), t("group.rows.sizes"))),
        ...when(group.canReadDietary, () =>
          row("dietary", t("dietary.link"), t("group.rows.dietary")),
        ),
        ...when(reads, () => row("consents", t("privacy.groupConsents"), t("group.rows.consents"))),
        ...when(group.canReadReachedMembers, () =>
          row("reached", t("sections.reachedTitle"), t("group.rows.reached")),
        ),
      ],
    },
    {
      key: "announcements",
      label: t("announcements.title"),
      rows: [row("announcements", t("announcements.title"))],
    },
    {
      key: "documents",
      label: t("documents.groupTitle"),
      rows: [row("documents", t("documents.groupTitle"))],
    },
    {
      key: "match",
      label: t(matches ? "group.tabs.match" : "profiles.group.title"),
      rows: [
        ...when(tools.includes("rules"), () =>
          row("rules", t("profiles.toolNames.rules"), t("group.rows.rules")),
        ),
        ...when(group.canManagePlayingTime, () =>
          row("playing-time", t("matches.season.title"), t("group.rows.playingTime")),
        ),
        ...when(group.canManagePlayingTime, () =>
          row(
            "match-formats",
            t("matches.admin.title"),
            t("group.rows.matchFormats"),
            `/clubs/${group.clubId}/match-formats`,
          ),
        ),
        ...when(tools.includes("repertoire"), () =>
          row("works", t("profiles.toolNames.repertoire"), t("group.rows.works")),
        ),
        ...when(group.canGiveBadges, () =>
          row("badges", t("badges.title"), t("group.rows.badges")),
        ),
      ],
    },
    {
      key: "money",
      label: t("group.tabs.money"),
      rows: [
        ...when(group.canReadMoneySummary, () =>
          row(
            "summary",
            t("sections.moneyTitle"),
            t("group.rows.moneySummary"),
            `${base}/money#money-summary`,
          ),
        ),
        ...when(group.canReadCashDesk, () =>
          row("cash-desk", t("cashDesks.groupTitle"), t("group.rows.cashDesk")),
        ),
        ...when(group.canReadBudget, () =>
          row("budget", t("budgets.title"), t("group.rows.budget")),
        ),
        ...when(group.canReadFees, () => row("fees", t("fees.groupLink"), t("group.rows.fees"))),
      ],
    },
    {
      key: "settings",
      label: t("group.tabs.settings"),
      rows: [
        ...when(group.canManage, () => row("edit", t("groupForm.editTitle"), t("group.rows.edit"))),
        ...when(group.canManage, () =>
          row("profile", t("profiles.group.title"), t("group.rows.profile")),
        ),
        ...when(group.canManageAutomations && !group.archived, () =>
          row("automations", t("automations.title"), t("group.rows.automations")),
        ),
        ...when(
          onSite &&
            (group.canManage ||
              permissions?.groups.some(
                (g) => g.groupId === group.id && g.permissions.includes("group.public_page.manage"),
              )),
          () => row("public-page", t("publicSiteAdmin.team.link"), t("group.rows.publicPage")),
        ),
        ...when(group.canManage && !group.archived && group.kind !== "collection", () =>
          row(
            "subgroup",
            t("groupForm.newSubgroup"),
            t("group.rows.subgroup"),
            `/clubs/${group.clubId}/groups/new?parentGroupId=${group.id}`,
          ),
        ),
        ...when(group.canMove && !group.archived, () =>
          row("move", t("sections.moveTitle"), t("group.rows.move")),
        ),
        ...when(group.canManage && !group.archived, () =>
          row("archive", t("groupForm.archiveTitle"), t("group.rows.archive")),
        ),
      ],
    },
  ].filter((part) => part.page || part.rows.length > 0);
});

const isPart = (key: string): key is GroupPartKey => GROUP_PARTS.some((p) => p === key);

/** What a part is called for this group ("Spelare", "Körsångare"): its tab and its page's heading. */
export async function groupPartLabel(groupId: string, key: GroupPartKey): Promise<string> {
  return (await groupParts(groupId)).find((p) => p.key === key)?.label ?? "";
}

/** Whether the viewer sees the group's activities. */
export const groupReadsCalendar = async (groupId: string): Promise<boolean> =>
  (await groupParts(groupId)).some((p) => p.key === "activities" && p.page === true);

/** The tabs and the "Mer" menu of a group, for its header. */
export async function groupTabs(group: GroupDetail): Promise<Parts> {
  const base = `/groups/${group.id}`;
  const [t, below, parts, history] = await Promise.all([
    getTranslations(),
    pathBelow(base),
    groupParts(group.id),
    historyItem(group.clubId, base),
  ]);
  const segment = below.split("/")[1] ?? "";
  const here = segment ? TAB_OF[segment] : "start";
  const tabs: TabItem[] = [
    { key: "start", href: base, label: t("nav.overview"), current: here === "start" },
    ...parts.map((part) => ({
      key: part.key,
      href:
        isPart(part.key) && (part.page || part.rows.length > 1)
          ? `${base}/${part.key}`
          : part.rows[0]!.href,
      // One page only: it is what the tab leads to.
      label:
        isPart(part.key) && part.key === "match" && part.rows.length === 1
          ? part.rows[0]!.label
          : part.label,
      current: part.key === here,
      testId: `group-tab-${part.key}`,
    })),
  ];
  const more: (MoreItem | null)[] = [history];
  return { name: group.name, tabs, more };
}

/** What a group is, in one line: its activity (else its kind), and whether it is archived. */
export async function groupFacts(group: GroupDetail): Promise<string> {
  const t = await getTranslations();
  return [
    t(enumKey("kinds", group.kind)),
    group.profile ? profileName(t, group.profile) : null,
    group.archived ? t("groups.archived") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The header of every page of a group but its start page. */
export async function GroupHeader({ group }: { group: GroupDetail }) {
  const [facts, parts] = await Promise.all([groupFacts(group), groupTabs(group)]);
  return <SubPageHeader name={group.name} facts={facts} parts={parts} />;
}

/** A part's own page: what it shows itself, and a row for each of its pages. */
export async function GroupPart({
  groupId,
  part: key,
  content,
  children,
}: {
  groupId: string;
  part: GroupPartKey;
  /** What the part shows itself: beside the rows on a wide screen, below them on a narrow one. */
  content?: ReactNode;
  /** The heading, and buttons for what one does there. */
  children: ReactNode;
}) {
  const part = (await groupParts(groupId)).find((p) => p.key === key);
  if (!part) notFound();
  const rows = (
    <LinkRows
      items={part.rows
        // The summary (a section's money) is on the page itself.
        .filter((r) => r.key !== "summary")
        // Above the list on a phone, the rows are short: names only.
        .map((r) =>
          content && r.hint ? { ...r, hint: <span className="max-sm:hidden">{r.hint}</span> } : r,
        )}
      testId={`group-part-${key}`}
    />
  );
  return (
    <div className="space-y-4">
      {children}
      {content && part.rows.length > 0 ? (
        <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {rows}
          <div className="min-w-0 space-y-8">{content}</div>
        </div>
      ) : (
        (content ?? rows)
      )}
    </div>
  );
}

/** "Ny aktivitet" and "Ny träningsserie", for those who plan the group's activities. */
export async function NewActivityButtons({ groupId }: { groupId: string }) {
  const [t, parts] = await Promise.all([getTranslations(), groupParts(groupId)]);
  const plans = parts.some((p) => p.rows.some((r) => r.key === "duties"));
  if (!plans) return null;
  return (
    <>
      <LinkButton
        href={`/groups/${groupId}/activities/new`}
        look="primary"
        data-testid="new-activity"
      >
        {t("activities.newTitle")}
      </LinkButton>
      <LinkButton href={`/groups/${groupId}/series/new`} data-testid="new-series">
        {t("series.newTitle")}
      </LinkButton>
    </>
  );
}
