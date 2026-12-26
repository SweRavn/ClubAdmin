// SPDX-License-Identifier: AGPL-3.0-only
// "Done" in attendance (P3.33, ADR 0035): the parents of a child who was
// expected and did not come are told, once, and only when a leader says that
// the list is done, never on a tap. Expected: on the list, and answered yes,
// or asked for an answer without having said no. A child marked "excused" or
// not marked at all is told about to nobody. What was told last is kept on
// the mark, so a second press tells only what is new: another child, or that
// a child who was away came after all.

import type { Tx } from "@laganda/db";
import { ABSENCE_NOTICE_HOURS, type AttendanceStatus } from "@laganda/shared";

import type { ActivityRow } from "./activities.repository.ts";
import * as records from "./attendance.repository.ts";

const HOUR_MS = 3_600_000;

/** What is read of an entry on the attendance list (attendance.service.ts). */
interface Entry {
  personId: string;
  mark: Pick<records.MarkRow, "status" | "guardiansTold"> | null;
  suggested: AttendanceStatus | null;
  guest: boolean;
}

export interface AbsenceNotices {
  /** From the start until a day after the end. */
  open: boolean;
  /** Children whose parents hear with "Done" that they did not come. */
  absent: string[];
  /** Children whose parents heard that, and who are marked present since. */
  arrived: string[];
  /** Children whose parents have heard that they did not come. */
  told: string[];
  /** Children who did not come, and whom no parent hears about: the leader calls. */
  notReached: string[];
}

/** Whether parents are told now: not before the start, nor long after the end. */
export function absenceNoticesOpen(
  activity: Pick<ActivityRow, "startsAt" | "endsAt" | "status">,
  now: Date,
): boolean {
  return (
    activity.status === "scheduled" &&
    activity.startsAt.getTime() <= now.getTime() &&
    now.getTime() <= activity.endsAt.getTime() + ABSENCE_NOTICE_HOURS * HOUR_MS
  );
}

/** Was the person expected (docs/domain-model.md, "Responses and attendance")? */
export const expected = (
  entry: Pick<Entry, "guest" | "suggested">,
  responseMode: string,
): boolean =>
  !entry.guest &&
  (entry.suggested === "present" || (entry.suggested === null && responseMode === "requested"));

/** What "Done" would do now (nothing is saved); one statement, and none without a mark for it. */
export async function absenceNoticesInTx(
  tx: Tx,
  activity: ActivityRow,
  entries: readonly Entry[],
  viewerPersonId: string,
  now: Date,
): Promise<AbsenceNotices> {
  const open = absenceNoticesOpen(activity, now);
  const toldAbsent = (e: Entry) => e.mark?.guardiansTold === "absent";
  const absent = entries.filter(
    (e) => e.mark?.status === "absent" && !toldAbsent(e) && expected(e, activity.responseMode),
  );
  const arrived = entries.filter((e) => e.mark?.status === "present" && toldAbsent(e));
  const reached = open
    ? await records.childrenAndGuardians(
        tx,
        [...absent, ...arrived].map((e) => e.personId),
        viewerPersonId,
      )
    : new Map<string, records.Reached>();
  const by = (list: readonly Entry[], reach: records.Reached) =>
    list.map((e) => e.personId).filter((id) => reached.get(id) === reach);
  return {
    open,
    absent: by(absent, "guardian"),
    arrived: by(arrived, "guardian"),
    told: entries
      .filter((e) => toldAbsent(e) && e.mark?.status === "absent")
      .map((e) => e.personId),
    notReached: by(absent, "none"),
  };
}
