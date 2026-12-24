// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { LOGIN_EVENTS_PATH, ZITADEL_LOGIN_EVENTS } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { type Api, configureLoginEvents, type DesiredConfig, zitadelConfigDir } from "./zitadel.ts";

const { loginEvents } = JSON.parse(
  readFileSync(join(zitadelConfigDir, "laganda.json"), "utf8"),
) as DesiredConfig;

describe("the login events", () => {
  it("are the ones the API counts, sent where it listens", () => {
    expect([...loginEvents.events].sort()).toEqual(Object.keys(ZITADEL_LOGIN_EVENTS).sort());
    expect(new URL(loginEvents.endpoint).pathname).toBe(LOGIN_EVENTS_PATH);
  });

  it("are set up as events that stop nothing, and only once", async () => {
    const targets: Record<string, unknown>[] = [];
    const executions: { condition: unknown; targets: string[] }[] = [];
    const api = ((_method: string, path: string, body?: unknown) => {
      if (path.endsWith("/targets/search")) return Promise.resolve({ targets });
      if (path.endsWith("/executions/search")) return Promise.resolve({ executions });
      if (path.endsWith("/executions")) {
        executions.push(body as (typeof executions)[number]);
        return Promise.resolve({});
      }
      const created = { ...(body as object), id: "t1", signingKey: "key" };
      targets.push(created);
      return Promise.resolve(created);
    }) as Api;
    const changes: string[] = [];
    const set = () => configureLoginEvents(api, loginEvents, (message) => changes.push(message));

    expect(await set()).toBe("key");
    expect(targets[0]).toMatchObject({ restWebhook: { interruptOnError: false } });
    expect(executions[0]).toEqual({
      condition: { event: { event: loginEvents.events[0] } },
      targets: ["t1"],
    });
    expect(executions).toHaveLength(loginEvents.events.length);
    expect(changes).toHaveLength(2);
    expect(await set()).toBe("key");
    expect(changes).toHaveLength(2);
  });
});
