// SPDX-License-Identifier: AGPL-3.0-only
// The top of everything that has parts (ADR 0055, rule 12): what it is
// called, one line of facts, what one does there to the right, and the tabs
// below. An activity, a series and an event have it on every page of theirs:
// the start page draws it around its own heading (PageHeader), the others get
// it from their layout (SubPageHeader). A group: group-header.tsx.
import {
  type ActivityDetail,
  type EventDetail,
  type GroupDetail,
  MATCH_TOOL_PERMISSIONS,
  MATCH_TOOLS,
} from "@laganda/shared";
import { BackLink, type MoreItem, MoreMenu, type TabItem, Tabs } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  currentPath,
  getActivity,
  getActivityTrainingPlans,
  getAgenda,
  getEvent,
  getMyClubs,
  getMyPermissions,
  getResponseList,
  getSeries,
} from "../server/data.ts";
import { ClubTime } from "./club-time.tsx";
import { readsHistory } from "./history-view.tsx";

type Series = Awaited<ReturnType<typeof getSeries>>;

export interface Parts {
  /** Accessible name of the tabs. */
  name: string;
  tabs: readonly TabItem[];
  more: readonly (MoreItem | false | null)[];
}

/** Heading, facts, actions to the right, tabs below. */
export async function PageHeader({
  heading,
  above,
  facts,
  actions,
  parts,
}: {
  heading: ReactNode;
  /** What it belongs to. */
  above?: ReactNode;
  facts?: ReactNode;
  /** Buttons, at most one of them filled. "Mer" comes last. */
  actions?: ReactNode;
  parts: Parts;
}) {
  const t = await getTranslations("nav");
  const more = parts.more.some(Boolean);
  return (
    <header className="space-y-1 print:hidden" data-testid="page-header">
      {above}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          {heading}
          {facts ? <p className="text-sm text-muted">{facts}</p> : null}
        </div>
        {actions || more ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            <MoreMenu label={t("more")} items={parts.more} />
          </div>
        ) : null}
      </div>
      <Tabs label={parts.name} items={parts.tabs} testId="page-tabs" />
    </header>
  );
}

/** The same on a page below: the name is not the page's heading there. */
export function SubPageHeader(props: {
  name: string;
  above?: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
  parts: Parts;
}) {
  const { name, ...rest } = props;
  return (
    <PageHeader
      heading={
        <p className="text-2xl font-semibold break-words" data-testid="page-header-name">
          {name}
        </p>
      }
      {...rest}
    />
  );
}

/** The path below `base`: "" on the start page itself. */
export async function pathBelow(base: string): Promise<string> {
  const pathname = new URL(await currentPath(), "https://internal.invalid").pathname;
  return pathname.startsWith(base) ? pathname.slice(base.length).replace(/\/$/, "") : "";
}

/** Tabs from [key, name, test ID], the first one the start page; the one of the path is current. */
function tabsOf(
  base: string,
  below: string,
  entries: readonly ([key: string, label: string, testId?: string] | false | null)[],
): TabItem[] {
  const here = below.split("/")[1] ?? "";
  return entries
    .filter((e) => Boolean(e))
    .map((e) => {
      const [key, label, testId] = e as [string, string, string?];
      return {
        key: key || "start",
        href: key ? `${base}/${key}` : base,
        label,
        current: key === here,
        testId,
      };
    });
}

/** "Visa historik" for those who read it (club managers and registrars). */
export async function historyItem(clubId: string, base: string): Promise<MoreItem | null> {
  const [t, mine] = await Promise.all([getTranslations(), getMyClubs()]);
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  return readsHistory(permissions)
    ? { key: "history", href: `${base}/history`, label: t("history.show"), testId: "history-link" }
    : null;
}

/** Match documentation (P3.22): for those with a match tool in one of the teams. */
async function documentsMatches(activity: ActivityDetail): Promise<boolean> {
  return (
    activity.kind === "match" &&
    (activity.tools ?? []).some((tool) => tool in MATCH_TOOLS) &&
    (await getMyPermissions(activity.clubId)).groups.some(
      (g) =>
        MATCH_TOOL_PERMISSIONS.some((p) => g.permissions.includes(p)) &&
        activity.groups.some((a) => a.id === g.groupId),
    )
  );
}

export async function activityParts(activity: ActivityDetail): Promise<Parts> {
  const base = `/activities/${activity.id}`;
  const [t, below, list, plans, matches, history] = await Promise.all([
    getTranslations(),
    pathBelow(base),
    getResponseList(activity.id),
    activity.canPlan ? getActivityTrainingPlans(activity.id) : null,
    documentsMatches(activity),
    historyItem(activity.clubId, base),
  ]);
  const planned =
    plans && (plans.items.length > 0 || (activity.tools ?? []).includes("training_plans"));
  return {
    name: activity.title,
    tabs: tabsOf(base, below, [
      ["", t("nav.overview")],
      Boolean(list || activity.canManage) && [
        "attendance",
        t("attendance.summary"),
        "take-attendance",
      ],
      Boolean(list) && ["invitees", t("invitees.title"), "invitees-link"],
      Boolean(planned) && ["training-plan", t("training.plan.title"), "activity-plan-tab"],
      matches && ["match", t("matches.title"), "activity-match-link"],
      activity.kind === "meeting" && ["agenda", t("meetings.agenda"), "agenda-link"],
    ]),
    more: [
      // What one comes to an activity to do (P3.33): the forms open at its top.
      activity.canManage && {
        key: "edit",
        href: `${base}?edit=1`,
        label: t("activities.edit"),
        testId: "activity-edit",
      },
      activity.canManage &&
        activity.status !== "cancelled" && {
          key: "cancel",
          href: `${base}?cancel=1`,
          label: t("activities.cancelOpen"),
          testId: "activity-cancel-open",
        },
      activity.programmeId
        ? {
            key: "programme",
            href: `/clubs/${activity.clubId}/programmes/${activity.programmeId}`,
            label: t("programmes.openProgramme"),
            testId: "activity-programme",
          }
        : null,
      history,
    ],
  };
}

export async function seriesParts(series: Series): Promise<Parts> {
  const base = `/activity-series/${series.id}`;
  const [t, below, history] = await Promise.all([
    getTranslations(),
    pathBelow(base),
    historyItem(series.clubId, base),
  ]);
  return {
    name: series.title,
    tabs: tabsOf(base, below, [
      ["", t("nav.overview")],
      series.canManage && ["invitees", t("seriesInvitees.title"), "series-invitees-link"],
      Boolean(series.canPlan) && [
        "training-plan",
        t("training.plan.title"),
        "series-training-plan-link",
      ],
    ]),
    more: [history],
  };
}

export async function eventParts(event: EventDetail): Promise<Parts> {
  const base = `/events/${event.id}`;
  const [t, below, agenda, history] = await Promise.all([
    getTranslations(),
    pathBelow(base),
    // The annual meeting's agenda (P2.4): once it has one, or for those who may write it.
    getAgenda("events", event.id),
    historyItem(event.clubId, base),
  ]);
  return {
    name: event.title,
    tabs: tabsOf(base, below, [
      ["", t("nav.overview")],
      Boolean(agenda && (agenda.items.length > 0 || agenda.canEdit)) && [
        "agenda",
        t("meetings.agenda"),
        "agenda-link",
      ],
      event.canManage && event.servesFood && ["dietary", t("dietary.link"), "event-dietary"],
    ]),
    more: [history],
  };
}

/** The groups something is for, on the way back to them. */
export function GroupBackLinks({
  groups,
}: {
  groups: readonly Pick<GroupDetail, "id" | "name">[];
}) {
  return (
    <p className="flex flex-wrap gap-x-4">
      {groups.map((g) => (
        <BackLink key={g.id} href={`/groups/${g.id}`}>
          {g.name}
        </BackLink>
      ))}
    </p>
  );
}

/** Around every page of an activity. */
export async function ActivityFrame({ id, children }: { id: string; children: ReactNode }) {
  if (!(await pathBelow(`/activities/${id}`))) return children;
  const activity = await getActivity(id);
  return (
    <div className="space-y-6">
      <SubPageHeader
        name={activity.title}
        above={<GroupBackLinks groups={activity.groups} />}
        facts={
          <ClubTime
            value={activity.startsAt}
            timeZone={activity.timeZone}
            dateStyle="full"
            {...(activity.allDay ? {} : { timeStyle: "short" as const })}
          />
        }
        parts={await activityParts(activity)}
      />
      {children}
    </div>
  );
}

/** Around every page of a series. */
export async function SeriesFrame({ id, children }: { id: string; children: ReactNode }) {
  if (!(await pathBelow(`/activity-series/${id}`))) return children;
  const series = await getSeries(id);
  return (
    <div className="space-y-6">
      <SubPageHeader
        name={series.title}
        above={<GroupBackLinks groups={series.groups} />}
        parts={await seriesParts(series)}
      />
      {children}
    </div>
  );
}

/** Around every page of an event. */
export async function EventFrame({ id, children }: { id: string; children: ReactNode }) {
  if (!(await pathBelow(`/events/${id}`))) return children;
  const [t, event] = await Promise.all([getTranslations(), getEvent(id)]);
  return (
    <div className="space-y-6">
      <SubPageHeader
        name={event.title}
        above={<BackLink href={`/clubs/${event.clubId}/events`}>{t("events.title")}</BackLink>}
        facts={
          <ClubTime
            value={event.startsAt}
            timeZone={event.timeZone}
            dateStyle="full"
            timeStyle="short"
          />
        }
        parts={await eventParts(event)}
      />
      {children}
    </div>
  );
}
