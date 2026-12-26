// SPDX-License-Identifier: AGPL-3.0-only
// Attendance in the outbox (P3.34 part A, ADR 0035). Each tap is on the
// phone's disk before it is over, in one waiting write per activity: a new
// tap joins it, with the time it was made, and gives it a new idempotency
// key. It is sent a few seconds after the last tap, at once when the leader
// leaves the screen or the app, and when there is coverage again. One write
// per activity is sent at a time; what is tapped meanwhile waits for the
// next. Only a refusal ends a write: whatever else goes wrong it waits on
// the phone and is tried again. Corrections after the lock are sent
// explicitly, as ordinary outbox writes (outbox.ts).

import { ApiError } from "@laganda/api-client";
import {
  type Attendance,
  ATTENDANCE_BATCH_MAX,
  type AttendanceRole,
  type AttendanceStatus,
  type RecordAttendanceResult,
} from "@laganda/shared";
import {
  onlineManager,
  type QueryClient,
  skipToken,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useCallback, useMemo } from "react";
import { AppState } from "react-native";

import { dropWrite, keepWrite } from "../cache/account-cache.ts";
import { clockOffset } from "./server-clock.ts";

export const OUTBOX_KEY = ["outbox"] as const;
const WAITING_KEY = ["outbox", "attendance"] as const;
const STALE_KEY = ["outbox", "attendanceStale"] as const;

/** How long after the last tap the marks are sent, and when a failed try is repeated. */
export const SEND_AFTER_MS = 4000;
export const RETRY_AFTER_MS = 60_000;
/** Attendance is not open yet, says the server: seldom, as it may be days (the activity was moved). */
export const NOT_OPEN_RETRY_MS = 5 * 60_000;

export interface NewMark {
  personId: string;
  status: AttendanceStatus;
  role: AttendanceRole;
}
export interface AttendanceWrite {
  kind: "attendance";
  activityId: string;
  /** Without a time of its own (an earlier version of the app): the write's. */
  marks: (NewMark & { madeAt?: string })[];
  /** Corrections after the lock. */
  correctedReason?: string;
  key: string;
  /** The last tap's. */
  madeAt: string;
}
type Waiting = Readonly<Record<string, AttendanceWrite>>;
type Stale = Readonly<Record<string, readonly string[]>>;

const waitingIn = (client: QueryClient) => client.getQueryData<Waiting>(WAITING_KEY) ?? {};

function setWaiting(client: QueryClient, activityId: string, write: AttendanceWrite | null): void {
  client.setQueryData<Waiting>(WAITING_KEY, (old = {}) => {
    const { [activityId]: _gone, ...rest } = old;
    return write ? { ...rest, [activityId]: write } : rest;
  });
}

/** The later write's marks over the earlier one's; other content, so another key. */
function joined(earlier: AttendanceWrite, later: AttendanceWrite): AttendanceWrite {
  const marks = new Map<string, AttendanceWrite["marks"][number]>();
  for (const write of [earlier, later])
    for (const m of write.marks) marks.set(m.personId, { ...m, madeAt: m.madeAt ?? write.madeAt });
  return { ...later, marks: [...marks.values()], key: randomUUID() };
}

/** `write` on the disk before what it replaces leaves it: the app may die in between. */
function replaceKept(write: AttendanceWrite, replaced: readonly AttendanceWrite[]): void {
  keepWrite(write);
  for (const old of replaced) if (old.key !== write.key) dropWrite(old.key);
}

// --- When it is sent ---------------------------------------------------------------------

const timers = new WeakMap<QueryClient, Map<string, ReturnType<typeof setTimeout>>>();
/** Clients of accounts that are signed out. */
const stopped = new WeakSet<QueryClient>();
export const isStopped = (client: QueryClient): boolean => stopped.has(client);

function timersOf(client: QueryClient) {
  const known = timers.get(client);
  if (known) return known;
  const created = new Map<string, ReturnType<typeof setTimeout>>();
  timers.set(client, created);
  return created;
}
function clearTimer(client: QueryClient, activityId: string): void {
  clearTimeout(timersOf(client).get(activityId));
  timersOf(client).delete(activityId);
}
function sendIn(client: QueryClient, activityId: string, ms: number): void {
  clearTimer(client, activityId);
  timersOf(client).set(
    activityId,
    setTimeout(() => flushAttendance(client, activityId), ms),
  );
}

/** Marks people: on the disk at once, sent a little after the last tap. */
export function addMarks(client: QueryClient, activityId: string, marks: readonly NewMark[]): void {
  if (marks.length === 0 || stopped.has(client)) return;
  const madeAt = new Date().toISOString();
  const tapped: AttendanceWrite = {
    kind: "attendance",
    activityId,
    marks: marks.map((m) => ({ ...m, madeAt })),
    key: randomUUID(),
    madeAt,
  };
  const before = waitingIn(client)[activityId];
  const write = before ? joined(before, tapped) : tapped;
  replaceKept(write, before ? [before] : []);
  setWaiting(client, activityId, write);
  sendIn(client, activityId, SEND_AFTER_MS);
}

/**
 * Sends what waits for an activity now. Without coverage, or while an
 * earlier write of the activity is on its way (`settling`: except that one,
 * which is over), it keeps waiting, and is sent as soon as that ends.
 */
export function flushAttendance(client: QueryClient, activityId: string, settling?: string): void {
  clearTimer(client, activityId);
  const write = waitingIn(client)[activityId];
  if (!write || stopped.has(client) || !onlineManager.isOnline()) return;
  const mutations = client.getMutationCache();
  const sending = mutations
    .findAll({ mutationKey: OUTBOX_KEY, exact: true, status: "pending" })
    .map((m) => m.state.variables as AttendanceWrite)
    .some((w) => w.kind === "attendance" && w.activityId === activityId && w.key !== settling);
  if (sending) return;

  let batch = write;
  let rest: AttendanceWrite | null = null;
  if (write.marks.length > ATTENDANCE_BATCH_MAX) {
    const part = (from: number, to?: number) => ({
      ...write,
      marks: write.marks.slice(from, to),
      key: randomUUID(),
    });
    batch = part(0, ATTENDANCE_BATCH_MAX);
    rest = part(ATTENDANCE_BATCH_MAX);
    keepWrite(rest);
    replaceKept(batch, [write]);
  }
  mutations
    .build<unknown, Error, AttendanceWrite, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: OUTBOX_KEY }),
    )
    .execute(batch)
    .catch(() => undefined);
  // It stays on the disk until the API has answered (settleAttendance).
  setWaiting(client, activityId, rest);
}

/** Whether marks of an activity wait on the phone, and whether some are on their way. */
export function activityMarks(client: QueryClient, activityId: string) {
  return {
    waiting: waitingIn(client)[activityId] !== undefined,
    sending: client
      .getMutationCache()
      .findAll({ mutationKey: OUTBOX_KEY, exact: true, status: "pending" })
      .map((m) => m.state.variables as AttendanceWrite)
      .some((w) => w.kind === "attendance" && w.activityId === activityId),
  };
}

/** Every activity's marks: leaving the app, coming back to it, coverage again. */
export function flushAllAttendance(client: QueryClient): void {
  for (const activityId of Object.keys(waitingIn(client))) flushAttendance(client, activityId);
}

/** While an account is signed in; what it returns ends its sending (and its timers). */
export function startAttendance(client: QueryClient): () => void {
  stopped.delete(client);
  const flush = () => flushAllAttendance(client);
  const online = onlineManager.subscribe(flush);
  const app = AppState.addEventListener("change", flush);
  return () => {
    stopped.add(client);
    online();
    app.remove();
    for (const timer of timersOf(client).values()) clearTimeout(timer);
    timersOf(client).clear();
  };
}

// --- When it is answered -------------------------------------------------------------------

/** The clock's correction each write was last sent with. */
const sentWith = new Map<string, number>();
export function noteSentWith(write: AttendanceWrite): number {
  const offset = clockOffset();
  sentWith.set(write.key, offset);
  return offset;
}
/** Refused for its times, sent before the phone knew that its clock is wrong. */
const wrongClock = (write: AttendanceWrite, error: unknown): boolean =>
  codeOf(error) === "recorded_at_out_of_range" && sentWith.get(write.key) !== clockOffset();
const codeOf = (error: unknown) => (error instanceof ApiError ? error.problem?.detail : undefined);
const NOT_OPEN = "activity_not_started";

/**
 * Not the server's no: no coverage, a server that is down or busy, a login
 * being renewed, attendance that is not open yet (a phone whose clock is
 * ahead, an activity moved meanwhile), a clock that was wrong.
 */
export function staysOnPhone(write: { kind: string }, error: unknown): boolean {
  if (write.kind !== "attendance" || (write as AttendanceWrite).correctedReason) return false;
  if (codeOf(error) === NOT_OPEN || wrongClock(write as AttendanceWrite, error)) return true;
  return (
    !(error instanceof ApiError) || error.status >= 500 || [401, 408, 429].includes(error.status)
  );
}

/** The server's marks on the sheets this phone has, and which of ours were older than another's. */
export async function applyAttendance(
  client: QueryClient,
  write: AttendanceWrite,
  result: Partial<RecordAttendanceResult> | undefined,
): Promise<void> {
  const { activityId } = write;
  if (!result?.attendance) return;
  const stored = [...result.attendance.participants, ...result.attendance.leaders];
  const marks = new Map(stored.map((m) => [m.person.id, m]));
  const merge = (list: Attendance["participants"]) =>
    list.map((m) => {
      const now = marks.get(m.person.id);
      if (!now) return m;
      const { status, recordedAt, correctedReason } = now;
      return { ...m, status, recordedAt, correctedReason };
    });
  // An answer already on its way would undo this.
  await client.cancelQueries({ queryKey: ["attendance", activityId] });
  // Who is told when the leader presses "Klar" follows the marks.
  const { absenceNotices } = result.attendance;
  client.setQueriesData<Attendance>({ queryKey: ["attendance", activityId] }, (old) =>
    old
      ? {
          ...old,
          participants: merge(old.participants),
          leaders: merge(old.leaders),
          ...(absenceNotices ? { absenceNotices } : {}),
        }
      : old,
  );
  const older = result.stale ?? [];
  if (older.length > 0)
    client.setQueryData<Stale>(STALE_KEY, (old = {}) => ({
      ...old,
      [activityId]: [...new Set([...(old[activityId] ?? []), ...older])],
    }));
}

/** After an answer, or none: the write leaves the phone, or waits again under what came meanwhile. */
export function settleAttendance(
  client: QueryClient,
  write: AttendanceWrite,
  error: unknown,
): void {
  if (stopped.has(client)) return;
  const { activityId } = write;
  const meanwhile = waitingIn(client)[activityId];
  if (error && staysOnPhone(write, error)) {
    const again = meanwhile ? joined(write, meanwhile) : write;
    replaceKept(again, meanwhile ? [write, meanwhile] : []);
    setWaiting(client, activityId, again);
    const after = wrongClock(write, error)
      ? 0
      : codeOf(error) === NOT_OPEN
        ? NOT_OPEN_RETRY_MS
        : RETRY_AFTER_MS;
    if (!timersOf(client).has(activityId)) sendIn(client, activityId, after);
    return;
  }
  dropWrite(write.key);
  sentWith.delete(write.key);
  // Its turn came while this one was on its way.
  if (meanwhile && !timersOf(client).has(activityId)) {
    flushAttendance(client, activityId, write.key);
  }
}

/** After a restart: what the disk has and no mutation carries, one write per activity again. */
export function restoreAttendance(client: QueryClient, kept: readonly AttendanceWrite[]): void {
  const waiting: Record<string, AttendanceWrite> = {};
  for (const activityId of new Set(kept.map((write) => write.activityId))) {
    const [first, ...later] = kept
      .filter((write) => write.activityId === activityId)
      .sort((a, b) => a.madeAt.localeCompare(b.madeAt));
    if (!first) continue;
    const write = later.reduce(joined, first);
    if (later.length > 0) replaceKept(write, [first, ...later]);
    waiting[activityId] = write;
  }
  // The disk is right, not what the persisted queries remember.
  client.setQueryData<Waiting>(WAITING_KEY, waiting);
  flushAllAttendance(client);
}

export function registerAttendance(client: QueryClient): void {
  // This phone's own: never dropped from memory, never fetched.
  for (const queryKey of [WAITING_KEY, STALE_KEY])
    client.setQueryDefaults(queryKey, {
      gcTime: Number.POSITIVE_INFINITY,
      staleTime: Number.POSITIVE_INFINITY,
    });
}

// --- For the screens -----------------------------------------------------------------------

/** The waiting writes, one per activity. */
export function useWaitingAttendance(): AttendanceWrite[] {
  const { data } = useQuery<Waiting>({ queryKey: WAITING_KEY, queryFn: skipToken });
  return useMemo(() => Object.values(data ?? {}), [data]);
}

/** Every write the server has not answered for, the later last. */
export function useUnsentAttendance(): AttendanceWrite[] {
  const waiting = useWaitingAttendance();
  const sending = useMutationState({
    filters: { mutationKey: OUTBOX_KEY, exact: true, status: "pending" },
    select: (m) => m.state.variables as AttendanceWrite,
  });
  // What waits was tapped after what is on its way.
  return [...sending.filter((write) => write.kind === "attendance"), ...waiting];
}

/** An activity's marks that the server does not have yet, and how to add to them. */
export function useAttendanceMarks(activityId: string) {
  const client = useQueryClient();
  const writes = useUnsentAttendance();
  const stale = useQuery<Stale>({ queryKey: STALE_KEY, queryFn: skipToken }).data?.[activityId];
  const unsent: Record<string, AttendanceStatus> = {};
  for (const write of writes)
    if (write.activityId === activityId) for (const m of write.marks) unsent[m.personId] = m.status;
  return {
    unsent,
    /** Whose marks gave way to a newer one, until dismissed. */
    stale: stale ?? [],
    add: useCallback(
      (marks: readonly NewMark[]) => addMarks(client, activityId, marks),
      [client, activityId],
    ),
    flush: useCallback(() => flushAttendance(client, activityId), [client, activityId]),
    dismissStale: useCallback(
      () =>
        client.setQueryData<Stale>(STALE_KEY, (old = {}) => {
          const { [activityId]: _seen, ...rest } = old;
          return rest;
        }),
      [client, activityId],
    ),
  };
}
