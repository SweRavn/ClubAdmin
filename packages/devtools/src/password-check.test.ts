// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { type Api, configurePasswordCheck, readPasswordCheck } from "./zitadel.ts";

const NAME = "clubadmin-password-check";
const desired = {
  name: NAME,
  endpoint: "http://caddy:8090/internal/zitadel/password-check",
  timeout: "10s",
  methods: ["/a/SetPassword", "/a/AddUser"],
};

type Json = Record<string, unknown>;

/** Zitadel's actions API, as much of it as the configuration uses. */
function fakeZitadel(targets: Json[] = [], executions = new Map<string, string[]>()) {
  const writes: string[] = [];
  const answer = (method: string, path: string, body: Json): unknown => {
    if (path.endsWith("/targets/search")) return { targets };
    if (path.endsWith("/executions/search")) {
      return {
        executions: [...executions]
          .filter(([, list]) => list.length > 0)
          .map(([name, list]) => ({
            condition: { request: { method: name } },
            targets: list,
          })),
      };
    }
    writes.push(`${method} ${path}`);
    if (path.endsWith("/targets")) {
      const created = { ...body, id: "t1", signingKey: "key-1" };
      targets.push(created);
      return created;
    }
    if (path.endsWith("/executions")) {
      const { condition, targets: list } = body as {
        condition: { request: { method: string } };
        targets: string[];
      };
      executions.set(condition.request.method, list);
      return {};
    }
    Object.assign(targets[0] ?? {}, body);
    return {};
  };
  const api = ((method: string, path: string, body?: unknown) =>
    Promise.resolve(answer(method, path, (body ?? {}) as Json))) as Api;
  const doFetch = ((url: string, init: RequestInit) =>
    Promise.resolve(
      Response.json(
        answer(
          init.method ?? "GET",
          new URL(url).pathname,
          JSON.parse((init.body as string | undefined) ?? "{}") as Json,
        ),
      ),
    )) as typeof fetch;
  return { api, doFetch, targets, executions, writes };
}

const run = async (api: Api, state: "on" | "off", config = desired) => {
  const changes: string[] = [];
  const key = await configurePasswordCheck(api, config, state, (message) => changes.push(message));
  return { key, changes };
};

describe("configurePasswordCheck", () => {
  it("creates a webhook that can stop a request, and calls it for every method", async () => {
    const zitadel = fakeZitadel();
    const { key } = await run(zitadel.api, "on");
    expect(key).toBe("key-1");
    expect(zitadel.targets[0]).toMatchObject({
      endpoint: desired.endpoint,
      restWebhook: { interruptOnError: true },
    });
    expect(Object.fromEntries(zitadel.executions)).toEqual({
      "/a/SetPassword": ["t1"],
      "/a/AddUser": ["t1"],
    });
  });

  it("changes nothing the second time, and still returns the key", async () => {
    const zitadel = fakeZitadel();
    await run(zitadel.api, "on");
    zitadel.writes.length = 0;
    expect(await run(zitadel.api, "on")).toEqual({ key: "key-1", changes: [] });
    expect(zitadel.writes).toEqual([]);
  });

  it("off removes the calls and keeps the target; on brings them back", async () => {
    const zitadel = fakeZitadel();
    await run(zitadel.api, "on");
    expect((await run(zitadel.api, "off")).key).toBe("key-1");
    expect([...zitadel.executions.values()]).toEqual([[], []]);
    expect(zitadel.targets).toHaveLength(1);
    await run(zitadel.api, "on");
    expect([...zitadel.executions.values()]).toEqual([["t1"], ["t1"]]);
  });

  it("follows a changed address and a method that is no longer listed", async () => {
    const zitadel = fakeZitadel();
    await run(zitadel.api, "on");
    await run(zitadel.api, "on", {
      ...desired,
      endpoint: "http://caddy:9999/x",
      methods: ["/a/SetPassword"],
    });
    expect(zitadel.targets[0]).toMatchObject({ endpoint: "http://caddy:9999/x" });
    expect(zitadel.executions.get("/a/AddUser")).toEqual([]);
  });
});

describe("readPasswordCheck", () => {
  const read = (doFetch: typeof fetch) =>
    readPasswordCheck({ baseUrl: "https://auth.test/", token: "t", fetch: doFetch });

  it("reports the state without writing", async () => {
    const zitadel = fakeZitadel();
    expect(await read(zitadel.doFetch)).toEqual({ methods: 0, signingKey: undefined });
    await run(zitadel.api, "on");
    zitadel.writes.length = 0;
    expect(await read(zitadel.doFetch)).toEqual({ methods: 2, signingKey: "key-1" });
    expect(zitadel.writes).toEqual([]);
  });
});
