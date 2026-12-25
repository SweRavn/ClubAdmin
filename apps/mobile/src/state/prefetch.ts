// SPDX-License-Identifier: AGPL-3.0-only
// Cache first (ADR 0040): what the person will most likely open next is
// fetched in the background while the app is open and online, so a tap
// shows it at once and it is there without coverage. Bounded: the coming
// week's activities (at most PREFETCH_ACTIVITIES, with their answers and, when
// the group travels on its own, their car pools; the programme of a cup's
// activity with that day of it, P2.9), the
// programme of a concert with its sheet music (P3.23), the
// training plans of those who lead (P3.13) with the pictures of today's and tomorrow's, the
// matches a coach documents (P3.22), the events on the schedule, the inbox and its count. Prefetched data is kept
// fresh for PREFETCH_FRESH_MS, so reopening the app does not fetch it again.

import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { teamFormsQuery } from "../api/match-rules.ts";
import { documentsMatch, matchFormatsQuery, matchQuery } from "../api/matches.ts";
import {
  activityQuery,
  carpoolQuery,
  eventQuery,
  myPermissionsQuery,
  programmeQuery,
  programmeTimelineQuery,
  responseSummaryQuery,
  type ScheduleEntry,
  type Schemas,
  useScope,
} from "../api/queries.ts";
import { type ActivityWorks, activityWorksQuery, worksFiles } from "../api/repertoire.ts";
import { type ActivityTrainingPlans, planPictures, trainingPlansQuery } from "../api/training.ts";
import { keepSheetMusic } from "../cache/sheet-music.ts";
import { keepTrainingPictures } from "../cache/training-pictures.ts";
import { useSession } from "./session.tsx";

export const PREFETCH_ACTIVITIES = 12;
export const PREFETCH_DAYS = 7;
export const PREFETCH_FRESH_MS = 10 * 60_000;

/** The schedule entries worth having before they are opened: the coming week, soonest first. */
export function prefetchTargets(
  entries: readonly ScheduleEntry[],
  now: number,
): {
  activities: string[];
  answers: string[];
  events: string[];
  matches: (Pick<ScheduleEntry, "activityId" | "kind" | "status" | "groups"> & {
    clubId: string;
  })[];
} {
  const until = now + PREFETCH_DAYS * 86_400_000;
  const coming = entries
    .filter((e) => Date.parse(e.endsAt) > now && Date.parse(e.startsAt) < until)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .slice(0, PREFETCH_ACTIVITIES);
  return {
    activities: coming.map((e) => e.activityId),
    answers: coming.filter((e) => e.responseMode !== "none").map((e) => e.activityId),
    matches: coming
      .filter((e) => e.kind === "match")
      .map(({ activityId, kind, status, groups, club }) => ({
        activityId,
        kind,
        status,
        groups,
        clubId: club.id,
      })),
    events: [...new Set(coming.flatMap((e) => (e.eventId ? [e.eventId] : [])))],
  };
}

/** Whether it starts today or tomorrow, by the phone's clock: pictures are fetched for no more. */
export function soon(startsAt: string, now: number): boolean {
  const end = new Date(now);
  end.setHours(48, 0, 0, 0);
  return Date.parse(startsAt) < end.getTime();
}

/** Prefetches when the schedule has arrived (and again when it changes). */
export function usePrefetch(entries: readonly ScheduleEntry[] | undefined): void {
  const client = useQueryClient();
  const { api } = useSession();
  const scope = useScope();
  const [personId, viewing] = scope;
  useEffect(() => {
    if (!entries || !personId || !onlineManager.isOnline()) return;
    const targets = prefetchTargets(entries, Date.now());
    const options = { staleTime: PREFETCH_FRESH_MS };
    for (const id of targets.activities) {
      const query = activityQuery(api, scope, id);
      void client.prefetchQuery({ ...query, ...options }).then(() => {
        const activity = client.getQueryData<{
          transportMode?: string | null;
          programmeId?: string | null;
          clubId: string;
          startsAt: string;
          timeZone?: string;
          tools?: string[];
          canPlan?: boolean;
          groups: { id: string }[];
        }>(query.queryKey);
        // A cup or a camp (P2.9): its programme and the activity's day of it.
        if (activity?.programmeId) {
          const day = new Intl.DateTimeFormat("sv-SE", {
            timeZone: activity.timeZone ?? "UTC",
          }).format(new Date(activity.startsAt));
          void client.prefetchQuery({
            ...programmeQuery(api, scope, activity.clubId, activity.programmeId),
            ...options,
          });
          void client.prefetchQuery({
            ...programmeTimelineQuery(api, scope, activity.clubId, activity.programmeId, day),
            ...options,
          });
        }
        if (activity?.tools?.includes("repertoire")) {
          const works = activityWorksQuery(api, scope, id);
          void client.prefetchQuery({ ...works, ...options }).then(() => {
            const order = client.getQueryData<ActivityWorks>(works.queryKey);
            if (!order) return;
            const place = { personId, viewing, listId: id };
            const files = worksFiles(order.items.map((i) => i.work));
            void keepSheetMusic(api, activity.clubId, place, files);
          });
        }
        if (activity?.canPlan && activity.tools?.includes("training_plans")) {
          const plans = trainingPlansQuery(api, scope, id);
          void client.prefetchQuery({ ...plans, ...options }).then(() => {
            const plan = client.getQueryData<ActivityTrainingPlans>(plans.queryKey);
            if (!plan || !soon(activity.startsAt, Date.now())) return;
            void keepTrainingPictures(personId, planPictures(plan));
          });
        }
        // The forms the team plays, for their rules in the hall (P3.24).
        const team = activity?.tools?.includes("rules") ? activity.groups[0]?.id : undefined;
        if (team) void client.prefetchQuery({ ...teamFormsQuery(api, scope, team), ...options });
        if (activity?.transportMode === "own") {
          void client.prefetchQuery({ ...carpoolQuery(api, scope, id), ...options });
        }
      });
    }
    // A coach's matches (P3.22): the players and the formats, so that the
    // whole match can be documented without coverage.
    const mine = client.getQueryData<Schemas["MyGroups"]>(["groups", ...scope])?.groups;
    for (const match of targets.matches) {
      // Most who have a match in their schedule lead no team: nothing to fetch for them.
      const leads = (g: NonNullable<typeof mine>[number]) =>
        g.functions.some((f) => f !== "member") && match.groups.some((x) => x.id === g.group.id);
      if (mine && !mine.some(leads)) continue;
      const permissions = myPermissionsQuery(api, personId, match.clubId);
      void client.prefetchQuery({ ...permissions, ...options }).then(() => {
        if (!documentsMatch(client.getQueryData(permissions.queryKey), match)) return;
        void client.prefetchQuery({ ...matchQuery(api, scope, match.activityId), ...options });
        void client.prefetchQuery({ ...matchFormatsQuery(api, scope, match.clubId), ...options });
      });
    }
    for (const id of targets.answers) {
      void client.prefetchQuery({ ...responseSummaryQuery(api, scope, id), ...options });
    }
    for (const id of targets.events) {
      void client.prefetchQuery({ ...eventQuery(api, scope, id), ...options });
    }
    // The scope is two strings; listing them keeps the effect from running on every render.
  }, [entries, client, api, personId, viewing]);
}
