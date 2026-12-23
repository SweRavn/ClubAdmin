// SPDX-License-Identifier: AGPL-3.0-only
// The match on the phone (P3.22): nothing recorded is lost or doubled, also
// after a restart or a lost answer, and the times are put right.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type { MatchFormatCopy, MatchFormationCopy } from "@laganda/shared";
import {
  dehydrate,
  type DehydratedState,
  hydrate,
  onlineManager,
  QueryClient,
} from "@tanstack/react-query";

import { keptUnsent, openAccountCache } from "../cache/account-cache.ts";
import { messageId } from "./chat-ids.ts";
import {
  allEvents,
  EMPTY_LOCAL,
  flushMatches,
  type LocalMatch,
  type MatchDocumentation,
  registerMatches,
  sendMatch,
  type UnsentEvent,
  updateLocal,
} from "./match-outbox.ts";
import { restoreUnsent } from "./match-unsent.ts";
import { documentsMatch } from "./matches.ts";

jest.mock("expo-crypto", () => ({
  randomUUID: () => "0199d2a0-0000-4000-8000-000000000001",
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => Math.random() * 256),
}));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    exists = false;
  },
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));
const mockSettings = new Map<string, string>();
jest.mock("../cache/settings.ts", () => ({
  appSettings: {
    matchDevice: () => mockSettings.get("d") ?? null,
    setMatchDevice: (id: string) => mockSettings.set("d", id),
  },
}));

const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const OTHER = "0199d2a0-0000-7000-8000-0000000000aa";
const ME = "0199d2a0-0000-7000-8000-00000000000b";
const DEVICE = "0199d2a0-0000-4000-8000-0000000000dd";
const vars = { activityId: ACTIVITY, personId: ME };
const localKey = (activityId = ACTIVITY) => ["matchLocal", activityId, ME];
const docKey = ["match", ACTIVITY, ME, "self"];
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-20T13:00:00.000Z");

const format: MatchFormatCopy = {
  id: null,
  key: "football_7",
  name: "Football 7",
  sport: "football",
  periodKind: "time",
  periodCount: 2,
  periodSeconds: 1500,
  clockStops: false,
  playersOnPitch: 7,
  pitch: "football",
};
const formation: MatchFormationCopy = {
  id: null,
  key: "2-3-1",
  name: "2-3-1",
  positions: [{ id: "gk", label: "GK", name: "Goalkeeper", x: 0.5, y: 0.95, goalkeeper: true }],
};
const doc = (over: Partial<MatchDocumentation> = {}): MatchDocumentation => ({
  activityId: ACTIVITY,
  groupId: OTHER,
  tools: ["playing_time"],
  record: { format, formation, createdAt: "2026-12-20T12:00:00.000Z" } as never,
  events: [],
  players: [],
  previous: null,
  serverTime: "2026-12-20T13:00:00.000Z",
  clockOffsetMs: 0,
  ...over,
});
const event = (at: number, type = "clock_stopped"): UnsentEvent => ({
  id: messageId(at),
  tool: "clock",
  type,
  payload: {},
  replacesEventId: null,
  occurredAt: at,
});

interface Sent {
  deviceId: string;
  sentAt: string;
  events: { id: string; occurredAt: string }[];
}
function fakeApi(options: { offset?: number; refuse?: Set<string>; fail?: Error[] } = {}) {
  const calls: { method: string; body: unknown }[] = [];
  const stored = new Map<string, number>();
  const api = {
    POST: (_path: string, init: { body: Sent }) => {
      const failure = options.fail?.shift();
      if (failure) return Promise.reject(failure);
      calls.push({ method: "POST", body: init.body });
      const results = init.body.events.map((e) => {
        if (options.refuse?.has(e.id)) return { id: e.id, status: "refused" };
        const known = stored.has(e.id);
        stored.set(e.id, (stored.get(e.id) ?? 0) + 1);
        return { id: e.id, status: known ? "known" : "stored" };
      });
      return Promise.resolve({ data: { results, clockOffsetMs: options.offset ?? 0 } });
    },
    PUT: (_path: string, init: { body: unknown }) => {
      calls.push({ method: "PUT", body: init.body });
      const failure = options.fail?.shift();
      return failure ? Promise.reject(failure) : Promise.resolve({ data: doc() });
    },
    GET: () => {
      calls.push({ method: "GET", body: null });
      return Promise.resolve({ data: doc({ groupId: ACTIVITY }) });
    },
  };
  return { api: api as unknown as ApiClient, calls, stored };
}
const problem = (status: number) =>
  Object.assign(Object.create(ApiError.prototype) as ApiError, { status, message: "problem" });

const clients: QueryClient[] = [];
const newClient = () => {
  const client = new QueryClient();
  clients.push(client);
  return client;
};
const clientWith = (local: Partial<LocalMatch>, documentation = doc()) => {
  const client = newClient();
  client.setQueryData(docKey, documentation);
  client.setQueryData<LocalMatch>(localKey(), { ...EMPTY_LOCAL, ...local });
  return client;
};
const local = (client: QueryClient) => client.getQueryData<LocalMatch>(localKey())!;
const stored = (client: QueryClient) => client.getQueryData<MatchDocumentation>(docKey)!;
const settled = async (until: () => boolean) => {
  for (let i = 0; i < 200 && !until(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(until()).toBe(true);
};

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.clear();
});

describe("sending a match", () => {
  it("sends in batches of at most 200 and keeps the order", async () => {
    const unsent = Array.from({ length: 450 }, (_, i) => event(T0 + i * 1000));
    const client = clientWith({ unsent });
    const { api, calls } = fakeApi({ offset: 5000 });
    await sendMatch(client, api, vars, DEVICE);
    const batches = calls.map((c) => (c.body as Sent).events);
    expect(batches.map((b) => b.length)).toEqual([200, 200, 50]);
    expect(batches.flat().map((e) => e.id)).toEqual(unsent.map((e) => e.id));
    expect(local(client)).toEqual({ ...EMPTY_LOCAL, offset: 5000 });
    // Shown at the server's time from now on, without fetching the match again.
    expect(stored(client).events).toHaveLength(450);
    expect(stored(client).events[0]!.occurredAt).toBe("2026-12-20T13:00:05.000Z");
  });

  it("keeps what is recorded while it sends", async () => {
    const client = clientWith({ unsent: [event(T0)] });
    const { api, calls } = fakeApi();
    const slow = { ...api } as unknown as { POST: (p: string, i: unknown) => Promise<unknown> };
    const post = slow.POST;
    let added = false;
    slow.POST = async (path, init) => {
      if (!added) {
        added = true;
        client.setQueryData<LocalMatch>(localKey(), (l) => ({
          ...l!,
          unsent: [...l!.unsent, event(T0 + 1000)],
        }));
      }
      return post(path, init);
    };
    await sendMatch(client, slow as unknown as ApiClient, vars, DEVICE);
    expect(calls).toHaveLength(2);
    expect(local(client).unsent).toEqual([]);
    expect(stored(client).events).toHaveLength(2);
  });

  it("counts an event the server cannot use, and goes on with the others", async () => {
    const [bad, good] = [event(T0), event(T0 + 1)];
    const client = clientWith({ unsent: [bad, good] });
    const { api } = fakeApi({ refuse: new Set([bad.id]) });
    await sendMatch(client, api, vars, DEVICE);
    expect(local(client)).toMatchObject({ unsent: [], refused: 1 });
    expect(stored(client).events.map((e) => e.id)).toEqual([good.id]);
  });

  it("keeps everything when the request fails, and stores nothing twice when it is sent again", async () => {
    const unsent = [event(T0), event(T0 + 1)];
    const client = clientWith({ unsent });
    const server = fakeApi();
    // The server stored them, but the answer never came.
    await sendMatch(clientWith({ unsent }), server.api, vars, DEVICE);
    await expect(
      sendMatch(client, fakeApi({ fail: [new Error("network")] }).api, vars, DEVICE),
    ).rejects.toThrow("network");
    expect(local(client).unsent).toEqual(unsent);
    await sendMatch(client, server.api, vars, DEVICE);
    expect(server.stored.size).toBe(2);
    expect(stored(client).events).toHaveLength(2);
    expect(allEvents(stored(client), unsent, 0, DEVICE)).toHaveLength(2);
  });

  it("sends the choice of formation first, and takes the server's when another phone began", async () => {
    const setup = {
      input: { format: { key: "football_7" }, formation: { key: "2-3-1" } },
      format,
      formation,
    };
    const client = clientWith({ setup, unsent: [event(T0)] });
    const first = fakeApi();
    await sendMatch(client, first.api, vars, DEVICE);
    expect(first.calls.map((c) => c.method)).toEqual(["PUT", "POST"]);
    expect(local(client)).toMatchObject({ setup: null, unsent: [] });

    const late = clientWith({ setup, unsent: [event(T0)] });
    const second = fakeApi({ fail: [problem(409)] });
    await sendMatch(late, second.api, vars, DEVICE);
    expect(second.calls.map((c) => c.method)).toEqual(["PUT", "GET", "POST"]);
    expect(local(late).setup).toBeNull();
    expect(stored(late).groupId).toBe(ACTIVITY);

    const unlucky = clientWith({ setup });
    await expect(
      sendMatch(unlucky, fakeApi({ fail: [problem(503)] }).api, vars, DEVICE),
    ).rejects.toMatchObject({ status: 503 });
    expect(local(unlucky).setup).toEqual(setup);
  });

  it("survives a restart without coverage and sends everything once online", async () => {
    onlineManager.setOnline(false);
    const before = clientWith({ unsent: [event(T0), event(T0 + 1000)] });
    const { api, calls } = fakeApi();
    // The app that is closed; its requests would go nowhere.
    registerMatches(before, fakeApi().api);
    flushMatches(before, ME);
    flushMatches(before, ME);
    expect(before.getMutationCache().getAll()).toHaveLength(1);
    const disk = JSON.stringify(dehydrate(before));

    const after = newClient();
    registerMatches(after, api);
    hydrate(after, JSON.parse(disk) as DehydratedState);
    // Another account's match on the same phone is not this one's to send.
    after.setQueryData<LocalMatch>(["matchLocal", OTHER, OTHER], {
      ...EMPTY_LOCAL,
      unsent: [event(T0)],
    });
    after.setQueryData(["matchRunning", ME], { activityId: ACTIVITY, since: T0 });
    expect(local(after).unsent).toHaveLength(2);
    onlineManager.setOnline(true);
    await after.resumePausedMutations();
    flushMatches(after, ME);
    await settled(() => local(after).unsent.length === 0);
    expect(calls).toHaveLength(1);
    expect((calls[0]!.body as Sent).events).toHaveLength(2);
  });
});

describe("an app that dies right after a tap", () => {
  beforeEach(() =>
    openAccountCache(ME, {
      get: () => Promise.resolve(null),
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    }),
  );
  const add = (client: QueryClient, e: UnsentEvent) =>
    updateLocal(client, vars, (l) => ({ unsent: [...l.unsent, e] }));

  it("has the tap after the restart, though the queries were not written yet", async () => {
    const before = newClient();
    add(before, event(T0));
    const disk = JSON.stringify(dehydrate(before));
    add(before, event(T0 + 1000));

    const after = newClient();
    hydrate(after, JSON.parse(disk) as DehydratedState);
    expect(local(after).unsent).toHaveLength(1);
    restoreUnsent(after);
    expect(local(after).unsent).toHaveLength(2);

    // Also when the persisted queries are gone (another version of the app).
    const updated = newClient();
    restoreUnsent(updated);
    expect(local(updated).unsent).toHaveLength(2);

    // Sent: it does not come back, and nothing is left on the disk.
    await sendMatch(updated, fakeApi().api, vars, DEVICE);
    const last = newClient();
    hydrate(last, JSON.parse(disk) as DehydratedState);
    restoreUnsent(last);
    expect(local(last).unsent).toEqual([]);
    expect(keptUnsent()).toEqual([]);
  });

  it("keeps nothing for an account that is not signed in", () => {
    updateLocal(newClient(), { ...vars, personId: OTHER }, () => ({ unsent: [event(T0)] }));
    expect(keptUnsent()).toEqual([]);
  });
});

describe("the match as this phone knows it", () => {
  it("puts this phone's times right and leaves out what it does not understand", () => {
    const correction = { ...event(T0 + HOUR, "clock_resumed"), occurredAt: T0 + 1000 };
    const events = allEvents(
      doc({
        events: [
          {
            id: messageId(T0),
            tool: "film",
            type: "started",
            payload: {},
            occurredAt: "2026-12-20T13:00:00.000Z",
            madeAt: "2026-12-20T13:00:00.000Z",
            deviceId: OTHER,
            replacesEventId: null,
          },
        ],
      }),
      [event(T0), { ...correction, replacesEventId: ACTIVITY }],
      -2000,
      DEVICE,
    );
    expect(events.map((e) => [e.type, e.at - T0, e.madeAt - T0])).toEqual([
      ["clock_stopped", -2000, -2000],
      // Corrected an hour later, about something that happened then.
      ["clock_resumed", -1000, HOUR - 2000],
    ]);
  });

  it("is offered to the coaches of the match's group only", () => {
    const match = { kind: "match", status: "scheduled", groups: [{ id: OTHER }] };
    const may = (permission: string) =>
      ({ groups: [{ groupId: OTHER, permissions: [permission] }] }) as never;
    expect(documentsMatch(may("group.playing_time.manage"), match)).toBe(true);
    expect(documentsMatch(may("group.match_score.record"), match)).toBe(true);
    expect(documentsMatch(may("group.attendance.manage"), match)).toBe(false);
    expect(documentsMatch(undefined, match)).toBe(false);
    // The group's profile has none of the tools (P3.23), or one of them.
    const coach = may("group.playing_time.manage");
    expect(documentsMatch(coach, { ...match, tools: [] })).toBe(false);
    expect(documentsMatch(coach, { ...match, tools: ["notes"] })).toBe(true);
    expect(
      documentsMatch(may("group.playing_time.manage"), { ...match, groups: [{ id: ACTIVITY }] }),
    ).toBe(false);
    expect(
      documentsMatch(may("group.playing_time.manage"), { ...match, status: "cancelled" }),
    ).toBe(false);
  });
});
