// SPDX-License-Identifier: AGPL-3.0-only
import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  dehydrate,
  type DehydratedState,
  hydrate,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { createElement, type ReactNode } from "react";

import { keepWrite, keptWrites, openAccountCache } from "../cache/account-cache.ts";
import {
  OUTBOX_KEY,
  type OutboxFailure,
  registerOutbox,
  restoreWrites,
  sendWrite,
  useOutbox,
} from "./outbox.ts";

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

const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const PERSON = "0199d2a0-0000-7000-8000-00000000000b";

function fakeApi(fail?: ApiError) {
  const calls: { method: string; path: string; init: unknown }[] = [];
  const call = (method: string) => (path: string, init: unknown) => {
    calls.push({ method, path, init });
    return fail ? Promise.reject(fail) : Promise.resolve({ data: {} });
  };
  const api = { PUT: call("PUT"), DELETE: call("DELETE"), POST: call("POST") };
  return { api: api as unknown as ApiClient, calls };
}

describe("outbox", () => {
  it("sends answers and marks with the idempotency key and the time they were made", async () => {
    const { api, calls } = fakeApi();
    await sendWrite(api, {
      kind: "attendance",
      activityId: ACTIVITY,
      marks: [{ personId: PERSON, status: "present", role: "participant" }],
      key: "k1",
      madeAt: "2026-10-20T17:05:00.000Z",
    });
    await sendWrite(api, {
      kind: "response",
      activityId: ACTIVITY,
      personId: PERSON,
      status: null,
      key: "k2",
      madeAt: "2026-10-20T17:06:00.000Z",
    });
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/api/v1/activities/{activityId}/attendance",
        init: {
          params: { path: { activityId: ACTIVITY } },
          headers: { "idempotency-key": "k1" },
          body: {
            marks: [
              {
                personId: PERSON,
                status: "present",
                role: "participant",
                recordedAt: "2026-10-20T17:05:00.000Z",
              },
            ],
          },
        },
      },
      {
        method: "DELETE",
        path: "/api/v1/activities/{activityId}/responses/{personId}",
        init: {
          params: { path: { activityId: ACTIVITY, personId: PERSON } },
          headers: { "idempotency-key": "k2" },
        },
      },
    ]);
  });

  it("sends a chat message with the ID chosen on the phone, so a resend never doubles it", async () => {
    const { api, calls } = fakeApi();
    const write = {
      kind: "chatMessage" as const,
      clubId: "0199d2a0-0000-7000-8000-00000000000c",
      chatId: "0199d2a0-0000-7000-8000-00000000000d",
      messageId: "0199d2a0-0000-7000-8000-00000000000e",
      body: "Vi ses kl 17",
      replyToId: null,
      key: "k4",
      madeAt: "2026-10-20T17:08:00.000Z",
    };
    await sendWrite(api, write);
    await sendWrite(api, write);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toEqual({
        method: "POST",
        path: "/api/v1/clubs/{clubId}/chats/{chatId}/messages",
        init: {
          params: { path: { clubId: write.clubId, chatId: write.chatId } },
          body: { id: write.messageId, body: "Vi ses kl 17" },
        },
      });
    }
  });

  it("keeps a refused write as a failure with its reason, without retrying it", async () => {
    const refused = new ApiError(
      409,
      {
        type: "https://laganda.example/problems#conflict",
        title: "Conflict",
        status: 409,
        detail: "response_closed",
        requestId: "0199d2a0-0000-7000-8000-0000000000ff",
      },
      undefined,
    );
    const { api, calls } = fakeApi(refused);
    const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
    registerOutbox(client, api);
    const mutation = client.getMutationCache().build(client, { mutationKey: OUTBOX_KEY });
    await expect(
      mutation.execute({
        kind: "response",
        activityId: ACTIVITY,
        personId: PERSON,
        status: "attending",
        key: "k3",
        madeAt: "2026-10-20T17:07:00.000Z",
      }),
    ).rejects.toBe(refused);
    expect(calls).toHaveLength(1);
    expect(client.getQueryData<OutboxFailure[]>(["outbox", "failures"])).toEqual([
      { key: "k3", kind: "response", activityId: ACTIVITY, code: "response_closed" },
    ]);
  });
});

describe("an app that dies right after a tap", () => {
  const clients: QueryClient[] = [];
  const start = (api: ApiClient) => {
    const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
    clients.push(client);
    registerOutbox(client, api);
    return client;
  };
  const statuses = (calls: { init: unknown }[]) =>
    calls.map((c) => (c.init as { body: { status: string } }).body.status);
  const settled = async (until: () => boolean) => {
    for (let i = 0; i < 200 && !until(); i++) await new Promise((r) => setTimeout(r, 5));
  };

  beforeEach(() =>
    openAccountCache(PERSON, {
      get: () => Promise.resolve(null),
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    }),
  );
  afterEach(() => {
    onlineManager.setOnline(true);
    for (const client of clients.splice(0)) client.clear();
  });

  it("has every write after the restart, and sends them once and in order", async () => {
    onlineManager.setOnline(false);
    const before = start(fakeApi().api);
    const { result, unmount } = renderHook(() => useOutbox(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: before }, children),
    });
    const answer = (status: "attending" | "not_attending") =>
      act(() =>
        result.current({ kind: "response", activityId: ACTIVITY, personId: PERSON, status }),
      );
    answer("attending");
    await settled(() => dehydrate(before).mutations.length === 1);
    const disk = JSON.stringify(dehydrate(before));
    answer("not_attending");
    expect(keptWrites()).toHaveLength(2);
    unmount();

    const { api, calls } = fakeApi();
    const after = start(api);
    hydrate(after, JSON.parse(disk) as DehydratedState);
    onlineManager.setOnline(true);
    void after.resumePausedMutations();
    restoreWrites(after);
    restoreWrites(after);
    await settled(() => keptWrites().length === 0);
    expect(statuses(calls)).toEqual(["attending", "not_attending"]);
    expect(keptWrites()).toEqual([]);
  });

  it("sends what an earlier version of the app left, oldest first", async () => {
    const made = (key: string, status: "attending" | "not_attending", madeAt: string) =>
      keepWrite({
        kind: "response",
        activityId: ACTIVITY,
        personId: PERSON,
        status,
        key,
        madeAt,
      } as {
        key: string;
      });
    made("a", "not_attending", "2026-10-20T17:09:00.000Z");
    made("b", "attending", "2026-10-20T17:08:00.000Z");
    const { api, calls } = fakeApi();
    restoreWrites(start(api));
    await settled(() => keptWrites().length === 0);
    expect(statuses(calls)).toEqual(["attending", "not_attending"]);
  });
});
