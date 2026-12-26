// SPDX-License-Identifier: AGPL-3.0-only
// Who leads a group; when a sheet is open by the phone's own clock (P3.34);
// which sessions lack marks, and how many (P2.7g, P3.34).

import { attendanceWindow, DEFAULT_ATTENDANCE_LOCK_DAYS } from "@laganda/shared";

/** A group function that takes attendance (leaders; not members or the physio). */
export function isLeaderFunction(fn: string): boolean {
  return fn !== "member" && fn !== "physio";
}

interface SheetAccess {
  open: boolean;
  locked: boolean;
  canRecord: boolean;
  canCorrect: boolean;
}
export interface SheetWindow {
  startsAt: string;
  lockDays: number;
  cancelled: boolean;
  mayRecord: boolean;
  mayCorrect: boolean;
}

/**
 * What one may do with a sheet now, however long ago it was fetched: the
 * API's own rule by `now`. A server that does not send the rule is believed
 * as it answered.
 */
export function sheetAccess(
  sheet: SheetAccess & { window?: SheetWindow | undefined },
  now: number,
): SheetAccess & { opensAt: number | null } {
  const { window, open, locked, canRecord, canCorrect } = sheet;
  if (!window) return { open, locked, canRecord, canCorrect, opensAt: null };
  const rule = attendanceWindow(window.startsAt, window.lockDays, now);
  const taken = rule.open && !window.cancelled;
  return {
    open: taken,
    locked: rule.locked,
    canRecord: taken && !rule.locked && window.mayRecord,
    canCorrect: taken && rule.locked && window.mayCorrect,
    opensAt: window.cancelled ? null : rule.opensAt,
  };
}

/** A session of the groups' lists (the server's), when it was read. */
export interface ListedSession {
  activityId: string;
  title: string;
  startsAt: string;
  timeZone: string;
  groupId: string;
  recorded: boolean;
  /** Without a mark; null once locked, missing from an older server. */
  unmarked?: number | null | undefined;
  /** Missing from an older server: the default. */
  lockDays?: number | undefined;
  readAt: number;
}
/** An activity of the schedule in a group I lead. */
export type ComingSession = Pick<
  ListedSession,
  "activityId" | "title" | "startsAt" | "timeZone" | "groupId"
> & { status: string };
/** A sheet this phone has: who has no mark on it. */
export interface KnownSheet {
  unmarked: readonly string[];
  readAt: number;
}

/**
 * The sessions somebody still lacks a mark in, newest first, a joint one of
 * two of my groups once; `left` is null when this phone cannot know how many.
 * Marks waiting on the phone (`waiting`: whose, per activity) count as made.
 * A list read before a session began does not have it: then the schedule
 * does, from when attendance opens.
 */
export function waitingSessions(
  input: {
    listed: readonly ListedSession[];
    coming: readonly ComingSession[];
    /** When each group's list was read. */
    listReadAt: ReadonlyMap<string, number>;
    sheets: ReadonlyMap<string, KnownSheet>;
    waiting: ReadonlyMap<string, ReadonlySet<string>>;
  },
  now: number,
): (ComingSessionLeft & { left: number | null })[] {
  const listed = new Map(input.listed.map((s) => [s.activityId, s]));
  // Locked since the list was read, too.
  const locked = (s: { startsAt: string; lockDays?: number | undefined }) =>
    attendanceWindow(s.startsAt, s.lockDays ?? DEFAULT_ATTENDANCE_LOCK_DAYS, now).locked;
  const started = input.listed.filter((s) => Date.parse(s.startsAt) <= now && !locked(s));
  const opened = input.coming.filter(
    (s) =>
      s.status === "scheduled" &&
      !listed.has(s.activityId) &&
      !locked(s) &&
      attendanceWindow(s.startsAt, DEFAULT_ATTENDANCE_LOCK_DAYS, now).open &&
      // A list read after the start would have had it.
      (input.listReadAt.get(s.groupId) ?? 0) < Date.parse(s.startsAt),
  );
  const left = (s: ComingSessionLeft): number | null => {
    const made = input.waiting.get(s.activityId) ?? new Set<string>();
    const sheet = input.sheets.get(s.activityId);
    const fromSheet = sheet?.unmarked.filter((id) => !made.has(id)).length;
    const row = listed.get(s.activityId);
    if (row?.unmarked === null) return 0;
    if (fromSheet !== undefined && (row?.unmarked === undefined || sheet!.readAt >= row.readAt))
      return fromSheet;
    if (row?.unmarked !== undefined) {
      const mine = sheet ? sheet.unmarked.length - (fromSheet ?? 0) : made.size;
      return Math.max(0, row.unmarked - mine);
    }
    return row?.recorded ? 0 : null;
  };
  const seen = new Set<string>();
  return [...started, ...opened]
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
    .filter((s) => (seen.has(s.activityId) ? false : (seen.add(s.activityId), true)))
    .map(({ activityId, title, startsAt, timeZone, groupId }) => {
      const session = { activityId, title, startsAt, timeZone, groupId };
      return { ...session, left: left(session) };
    })
    .filter((s) => s.left !== 0);
}
type ComingSessionLeft = Omit<ComingSession, "status">;
