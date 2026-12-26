// SPDX-License-Identifier: AGPL-3.0-only
// A group's activities with my family's answers and car pools (P2.7c), as in
// "Mitt schema": the next ones on the group's start page, all of the weeks on
// its Activities tab.
import type { GroupDetail } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  getCarpoolSummaries,
  getGroupCalendarIfAllowed,
  getMyCarpoolSettings,
  getSchedule,
} from "../server/data.ts";
import { Agenda, agendaItemOf, weekRange } from "./agenda.tsx";
import { CarpoolQuick } from "./carpool-quick.tsx";

/** So many weeks at a time. */
export const CALENDAR_WEEKS = 4;

export async function GroupCalendar({
  group,
  week = 0,
  first,
  more,
}: {
  group: GroupDetail;
  /** The first week, counted from this one. */
  week?: number;
  /** Only so many: each has answers and car pools. */
  first?: number;
  /** Below the list when there are more than `first`: the way to all of them. */
  more?: (count: number) => ReactNode;
}) {
  const range = weekRange(week, CALENDAR_WEEKS);
  const [t, calendar, schedule, defaults] = await Promise.all([
    getTranslations(),
    getGroupCalendarIfAllowed(group.id, range.from, range.to),
    getSchedule(range.from, range.to).catch(() => null),
    // "Skapa samåkning" for those who keep car-pool defaults (P2.7f).
    getMyCarpoolSettings(),
  ]);
  if (!calendar) return null;
  const mine = new Map((schedule?.items ?? []).map((e) => [e.activityId, e]));
  const shown = calendar.items.slice(0, first);
  const carpools = await getCarpoolSummaries(
    shown
      .filter(
        (a) => mine.has(a.id) && a.status === "scheduled" && Date.parse(a.startsAt) > Date.now(),
      )
      .map((a) => ({ activityId: a.id, clubId: group.clubId })),
  );
  const withMine = (item: ReturnType<typeof agendaItemOf>) => {
    const entry = mine.get(item.id);
    if (!entry) return item;
    const carpool = carpools.get(item.id);
    const quick =
      defaults.settings &&
      carpool?.open &&
      carpool.canOffer &&
      !carpool.offers.some((o) => o.mine) ? (
        <CarpoolQuick activityId={item.id} settings={defaults.settings} returnPlace={item.place} />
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
  return (
    <>
      <Agenda
        items={shown.map((a) => withMine(agendaItemOf(a)))}
        emptyText={t("activities.noneInRange")}
        testId="group-calendar"
      />
      {shown.length < calendar.items.length ? more?.(calendar.items.length) : null}
    </>
  );
}
