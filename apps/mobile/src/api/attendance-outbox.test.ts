// SPDX-License-Identifier: AGPL-3.0-only
// Attendance marks in the outbox (P3.34 part A): none is lost, and each is
// sent with the time it was made.
import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  dehydrate,
  type DehydratedState,
  hydrate,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { renderHook } from "@testing-library/react-native";
import { createElement, type ReactNode } from "react";
import { AppState, type AppStateStatus } from "react-native";

import {
  keepWrite,
  keptWrites,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";
import {
  addMarks,
  type AttendanceWrite,
  flushAttendance,
  NOT_OPEN_RETRY_MS,
  RETRY_AFTER_MS,
  SEND_AFTER_MS,
  startAttendance,
  useAttendanceMarks,
} from "./attendance-outbox.ts";
import {
  OUTBOX_KEY,
  type OutboxFailure,
  registerOutbox,
  restoreWrites,
  usePendingWrites,
} from "./outbox.ts";
import { forgetServerTime, noteServerTime } from "./server-clock.ts";

let mockIds = 0;
jest.mock("expo-crypto", () => ({
  randomUUID: () => `key-${++mockIds}`,
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => i),
}));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    exists = false;
  },
}));

const LEADER = "0199d2a0-0000-7000-8000-00000000000f";
const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const OTHER = "0199d2a0-0000-7000-8000-00000000000b";
const secure = {
  get: () => Promise.resolve(null),
  set: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};
const START = Date.parse("2026-10-20T17:00:00.000Z");

interface Sent {
  activityId: string;
  key: string;
  marks: { personId: string; status: string; recordedAt: string; madeAt?: string }[];
  reason?: string;
  answer: (result?: unknown) => Promise<void>;
  refuse: (error: Error) => Promise<void>;
}
/** An API that answers when the test says. */
function heldApi() {
  const sent: Sent[] = [];
  const settle = () => jest.advanceTimersByTimeAsync(0);
  const PUT = (
    _path: string,
    init: {
      params: { path: { activityId: string } };
      headers: Record<string, string>;
      body: { marks: Sent["marks"]; correctedReason?: string };
    },
  ) =>
    new Promise((resolve, reject) => {
      sent.push({
        activityId: init.params.path.activityId,
        key: init.headers["idempotency-key"]!,
        marks: init.body.marks,
        ...(init.body.correctedReason ? { reason: init.body.correctedReason } : {}),
        answer: (result = {}) => {
          resolve({ data: result });
          return settle();
        },
        refuse: (error) => {
          reject(error);
          return settle();
        },
      });
    });
  return { api: { PUT } as unknown as ApiClient, sent };
}
const refusal = (status: number, detail: string) =>
  new ApiError(
    status,
    { type: "about:blank", title: "", status, detail, requestId: "r" },
    undefined,
  );

const clients: QueryClient[] = [];
const stops: (() => void)[] = [];
function start(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  clients.push(client);
  registerOutbox(client, api);
  client.mount();
  stops.push(startAttendance(client));
  return client;
}
const tap = (
  client: QueryClient,
  personId: string,
  status: "present" | "absent" | "excused",
  activityId = ACTIVITY,
) => addMarks(client, activityId, [{ personId, status, role: "participant" }]);
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const kept = () => keptWrites() as AttendanceWrite[];
const statuses = (sent: Sent | undefined) =>
  Object.fromEntries((sent?.marks ?? []).map((m) => [m.personId, m.status]));
const failures = (client: QueryClient) =>
  client.getQueryData<OutboxFailure[]>(["outbox", "failures"]) ?? [];
const hook = <T>(client: QueryClient, use: () => T) =>
  renderHook(use, {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  }).result;

let appState: ((state: AppStateStatus) => void)[] = [];
beforeEach(async () => {
  jest.useFakeTimers({ now: START });
  appState = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    appState.push(listener);
    return { remove: () => (appState = appState.filter((l) => l !== listener)) };
  });
  await openAccountCache(LEADER, secure);
});
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const client of clients.splice(0)) {
    client.unmount();
    client.clear();
  }
  await wipeAccountCache(LEADER, secure);
  onlineManager.setOnline(true);
  forgetServerTime();
  jest.useRealTimers();
});

describe("a tap", () => {
  it("is on the disk at once, in one write per activity with a new key each time", () => {
    const client = start(heldApi().api);
    tap(client, "alva", "present");
    const [first] = kept();
    expect(first?.marks).toEqual([
      {
        personId: "alva",
        status: "present",
        role: "participant",
        madeAt: "2026-10-20T17:00:00.000Z",
      },
    ]);
    jest.setSystemTime(START + 1000);
    tap(client, "bo", "absent");
    tap(client, "cleo", "present", OTHER);
    expect(kept()).toHaveLength(2);
    const joined = kept().find((w) => w.activityId === ACTIVITY);
    expect(joined?.marks.map((m) => [m.personId, m.madeAt])).toEqual([
      ["alva", "2026-10-20T17:00:00.000Z"],
      ["bo", "2026-10-20T17:00:01.000Z"],
    ]);
    expect(joined?.key).not.toBe(first?.key);
  });

  it("is sent a few seconds after the last one, together, each with its own time", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS - 1000);
    tap(client, "bo", "present");
    tap(client, "alva", "absent");
    await wait(SEND_AFTER_MS - 1);
    expect(sent).toHaveLength(0);
    await wait(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.marks).toEqual([
      {
        personId: "alva",
        status: "absent",
        role: "participant",
        recordedAt: "2026-10-20T17:00:03.000Z",
      },
      {
        personId: "bo",
        status: "present",
        role: "participant",
        recordedAt: "2026-10-20T17:00:03.000Z",
      },
    ]);
    expect(kept()).toHaveLength(1);
    await sent[0]?.answer();
    expect(kept()).toEqual([]);
    await wait(RETRY_AFTER_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it("made while a write is on its way goes in the next one, with another key", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    tap(client, "alva", "absent");
    tap(client, "bo", "present");
    await wait(SEND_AFTER_MS);
    // One at a time; both are on the disk.
    expect(sent).toHaveLength(1);
    expect(kept()).toHaveLength(2);
    await sent[0]?.answer();
    expect(sent).toHaveLength(2);
    expect(statuses(sent[1])).toEqual({ alva: "absent", bo: "present" });
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    await sent[1]?.answer();
    expect(kept()).toEqual([]);
  });

  it("goes in parts when there are more people than one request takes", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    addMarks(
      client,
      ACTIVITY,
      Array.from({ length: 230 }, (_, i) => ({
        personId: `p${i}`,
        status: "present" as const,
        role: "participant" as const,
      })),
    );
    flushAttendance(client, ACTIVITY);
    await wait(0);
    expect(sent.map((s) => s.marks.length)).toEqual([200]);
    expect(kept().reduce((n, w) => n + w.marks.length, 0)).toBe(230);
    await sent[0]?.answer();
    expect(sent.map((s) => s.marks.length)).toEqual([200, 30]);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    await sent[1]?.answer();
    expect(kept()).toEqual([]);
  });
});

describe("leaving", () => {
  it("the screen sends at once, and once", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    flushAttendance(client, ACTIVITY);
    await wait(0);
    expect(sent).toHaveLength(1);
    await sent[0]?.answer();
    await wait(SEND_AFTER_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it("the app sends every activity's at once", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    tap(client, "bo", "absent", OTHER);
    for (const listener of appState) listener("background");
    await wait(0);
    await sent[0]?.answer();
    expect(sent.map((s) => s.activityId)).toEqual([ACTIVITY, OTHER]);
  });
});

describe("without coverage", () => {
  it("everything waits in one write, counted as unsent, and is sent when there is some", async () => {
    onlineManager.setOnline(false);
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS * 3);
    tap(client, "bo", "absent");
    await wait(SEND_AFTER_MS * 3);
    expect(kept()).toHaveLength(1);
    expect(hook(client, usePendingWrites).current).toHaveLength(1);
    expect(hook(client, () => useAttendanceMarks(ACTIVITY)).current.unsent).toEqual({
      alva: "present",
      bo: "absent",
    });
    onlineManager.setOnline(true);
    await wait(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.marks.map((m) => m.recordedAt)).toEqual([
      "2026-10-20T17:00:00.000Z",
      "2026-10-20T17:00:12.000Z",
    ]);
  });

  it("a server that is down loses nothing: the marks wait and are tried again", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    tap(client, "bo", "present");
    await wait(SEND_AFTER_MS);
    // Tapped while the tries go on.
    tap(client, "bo", "absent");
    for (let i = 0; i < 3; i++) {
      await sent[i]?.refuse(refusal(503, "unavailable"));
      await wait(2000);
    }
    expect(sent).toHaveLength(3);
    expect(failures(client)).toEqual([]);
    expect(kept()).toHaveLength(1);
    await wait(RETRY_AFTER_MS);
    expect(sent).toHaveLength(4);
    expect(statuses(sent[3])).toEqual({ alva: "present", bo: "absent" });
    // Other content than the tries before: another key.
    expect(sent[3]?.key).not.toBe(sent[0]?.key);
    await sent[3]?.answer();
    expect(kept()).toEqual([]);
  });

  it("unchanged content keeps its key when it is tried again", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    for (let i = 0; i < 3; i++) {
      await sent[i]?.refuse(refusal(502, "bad_gateway"));
      await wait(2000);
    }
    await wait(RETRY_AFTER_MS);
    expect(new Set(sent.map((s) => s.key)).size).toBe(1);
    expect(sent).toHaveLength(4);
  });
});

describe("after a restart", () => {
  /** Another start of the app, with what the persister had written. */
  const restart = (client: QueryClient, api: ApiClient, disk: string) => {
    stops.pop()?.();
    client.unmount();
    client.clear();
    const after = start(api);
    hydrate(after, JSON.parse(disk) as DehydratedState);
    void after.resumePausedMutations();
    restoreWrites(after);
    restoreWrites(after);
    return after;
  };

  it("what was tapped just before the app died is sent, once", async () => {
    const before = start(heldApi().api);
    const disk = JSON.stringify(dehydrate(before));
    tap(before, "alva", "present");
    tap(before, "bo", "absent");
    const { api, sent } = heldApi();
    restart(before, api, disk);
    await wait(0);
    expect(sent).toHaveLength(1);
    expect(statuses(sent[0])).toEqual({ alva: "present", bo: "absent" });
    await sent[0]?.answer();
    await wait(RETRY_AFTER_MS * 2);
    expect(sent).toHaveLength(1);
    expect(kept()).toEqual([]);
  });

  it("what was on its way and what waited are one write again, the later tap last", async () => {
    const before = start(heldApi().api);
    tap(before, "alva", "present");
    await wait(SEND_AFTER_MS);
    tap(before, "alva", "absent");
    // The persisted queries remember less than the disk.
    const disk = JSON.stringify(dehydrate(before));
    onlineManager.setOnline(false);
    const { api, sent } = heldApi();
    const after = restart(before, api, disk);
    expect(kept()).toHaveLength(1);
    expect(hook(after, () => useAttendanceMarks(ACTIVITY)).current.unsent).toEqual({
      alva: "absent",
    });
    onlineManager.setOnline(true);
    await wait(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.marks[0]).toMatchObject({
      status: "absent",
      recordedAt: "2026-10-20T17:00:04.000Z",
    });
  });

  it("does not bring back what the persisted queries remember and the server has", async () => {
    const first = heldApi();
    const before = start(first.api);
    tap(before, "alva", "present");
    const disk = JSON.stringify(dehydrate(before));
    await wait(SEND_AFTER_MS);
    await first.sent[0]?.answer();
    const { api, sent } = heldApi();
    restart(before, api, disk);
    await wait(RETRY_AFTER_MS);
    expect(sent).toEqual([]);
  });

  it("what an earlier version of the app stored has the write's time", async () => {
    const old = (key: string, personId: string, status: string, madeAt: string, more = {}) =>
      keepWrite({
        kind: "attendance",
        activityId: ACTIVITY,
        marks: [{ personId, status, role: "participant" }],
        key,
        madeAt,
        ...more,
      } as { key: string });
    old("a", "alva", "present", "2026-10-20T16:00:00.000Z");
    old("b", "bo", "absent", "2026-10-20T16:10:00.000Z");
    old("c", "alva", "excused", "2026-10-20T16:20:00.000Z");
    old("d", "cleo", "present", "2026-10-20T16:30:00.000Z", { correctedReason: "Fel person" });
    const { api, sent } = heldApi();
    restoreWrites(start(api));
    await wait(0);
    await sent[0]?.answer();
    await sent[1]?.answer();
    const marks = sent
      .find((s) => !s.reason)
      ?.marks.map((m) => [m.personId, m.status, m.recordedAt]);
    expect(marks).toEqual([
      ["alva", "excused", "2026-10-20T16:20:00.000Z"],
      ["bo", "absent", "2026-10-20T16:10:00.000Z"],
    ]);
    // A correction is never mixed with marks.
    expect(sent.filter((s) => s.reason).map(statuses)).toEqual([{ cleo: "present" }]);
    expect(sent.flatMap((s) => s.marks).some((m) => "madeAt" in m)).toBe(false);
    expect(kept()).toEqual([]);
  });

  it("a paused write of an earlier version is sent as it was", async () => {
    onlineManager.setOnline(false);
    const before = start(heldApi().api);
    const old: AttendanceWrite = {
      kind: "attendance",
      activityId: ACTIVITY,
      marks: [{ personId: "alva", status: "present", role: "participant" }],
      key: "old",
      madeAt: "2026-10-20T16:00:00.000Z",
    };
    keepWrite(old);
    void before
      .getMutationCache()
      .build(before, before.defaultMutationOptions({ mutationKey: OUTBOX_KEY }))
      .execute(old);
    await wait(0);
    const disk = JSON.stringify(dehydrate(before));
    const { api, sent } = heldApi();
    restart(before, api, disk);
    onlineManager.setOnline(true);
    await wait(0);
    expect(sent.map((s) => [s.key, s.marks[0]?.recordedAt])).toEqual([
      ["old", "2026-10-20T16:00:00.000Z"],
    ]);
  });
});

describe("a wrong clock", () => {
  const HOUR = 3_600_000;

  it("not open yet, says the server: the marks stay and are sent when it is", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    await sent[0]?.refuse(refusal(409, "activity_not_started"));
    expect(failures(client)).toEqual([]);
    expect(kept()).toHaveLength(1);
    expect(hook(client, () => useAttendanceMarks(ACTIVITY)).current.unsent).toEqual({
      alva: "present",
    });
    await wait(RETRY_AFTER_MS);
    expect(sent).toHaveLength(1);
    await wait(NOT_OPEN_RETRY_MS);
    expect(sent).toHaveLength(2);
    await sent[1]?.answer();
    expect(kept()).toEqual([]);
  });

  it("refused for its times, a write is sent once more with the server's", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    // The answer says what the time is: the phone is two hours ahead.
    noteServerTime(new Date(Date.now() - 2 * HOUR).toUTCString(), Date.now());
    await sent[0]?.refuse(refusal(400, "recorded_at_out_of_range"));
    await wait(0);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.marks[0]?.recordedAt).toBe("2026-10-20T15:00:00.000Z");
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    // Still no: then it is no.
    await sent[1]?.refuse(refusal(400, "recorded_at_out_of_range"));
    expect(failures(client)).toMatchObject([{ code: "recorded_at_out_of_range" }]);
    await wait(NOT_OPEN_RETRY_MS);
    expect(sent).toHaveLength(2);
  });

  it("a clock put right after the tap gives no mark from the future", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    jest.setSystemTime(START - 2 * HOUR);
    flushAttendance(client, ACTIVITY);
    await wait(0);
    expect(sent[0]?.marks[0]?.recordedAt).toBe("2026-10-20T15:00:00.000Z");
  });

  it("a cancelled activity refuses the marks, with the reason", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    await sent[0]?.refuse(refusal(409, "activity_cancelled"));
    expect(failures(client)).toMatchObject([{ code: "activity_cancelled" }]);
    expect(kept()).toEqual([]);
  });
});

describe("the server's answer", () => {
  const person = (id: string) => ({ id, displayName: id });
  const row = (id: string, status: string | null) => ({
    person: person(id),
    role: "participant",
    status,
    suggested: null,
    guest: false,
    recordedAt: null,
    correctedReason: null,
  });
  const KEY = ["attendance", ACTIVITY, LEADER, "self"];
  const shown = (client: QueryClient) =>
    client
      .getQueryData<{ participants: { person: { id: string }; status: string | null }[] }>(KEY)
      ?.participants.map((m) => m.status);

  it("a refusal is kept with its reason and the marks are undone", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    client.setQueryData(KEY, { participants: [row("alva", null)], leaders: [] });
    tap(client, "alva", "present");
    await wait(SEND_AFTER_MS);
    await sent[0]?.refuse(refusal(403, "attendance_locked"));
    expect(sent).toHaveLength(1);
    expect(failures(client)).toMatchObject([
      { kind: "attendance", activityId: ACTIVITY, code: "attendance_locked" },
    ]);
    // A refetch of everything (changed permissions) does not hide it.
    await client.invalidateQueries();
    expect(failures(client)).toHaveLength(1);
    expect(kept()).toEqual([]);
    expect(hook(client, () => useAttendanceMarks(ACTIVITY)).current.unsent).toEqual({});
    expect(shown(client)).toEqual([null]);
    await wait(RETRY_AFTER_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it("a mark that was older than another's shows the newer value", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    client.setQueryData(KEY, { participants: [row("alva", null), row("bo", null)], leaders: [] });
    tap(client, "alva", "present");
    tap(client, "bo", "present");
    await wait(SEND_AFTER_MS);
    await sent[0]?.answer({
      attendance: { participants: [row("alva", "absent"), row("bo", "present")], leaders: [] },
      stale: ["alva"],
    });
    expect(shown(client)).toEqual(["absent", "present"]);
    const { current } = hook(client, () => useAttendanceMarks(ACTIVITY));
    expect(current.unsent).toEqual({});
    expect(current.stale).toEqual(["alva"]);
  });
});

describe("signing out", () => {
  it("erases the marks and sends nothing afterwards", async () => {
    const { api, sent } = heldApi();
    const client = start(api);
    tap(client, "alva", "present");
    expect(kept()).toHaveLength(1);
    stops.pop()?.();
    await wipeAccountCache(LEADER, secure);
    // Somebody else signs in on the same phone.
    await openAccountCache(OTHER, secure);
    flushAttendance(client, ACTIVITY);
    tap(client, "alva", "absent");
    await wait(RETRY_AFTER_MS * 2);
    expect(sent).toEqual([]);
    expect(kept()).toEqual([]);
    await openAccountCache(LEADER, secure);
    expect(kept()).toEqual([]);
  });
});
