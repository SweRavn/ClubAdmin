// SPDX-License-Identifier: AGPL-3.0-only
// Two API instances on one database and one Valkey (P3.16 decision 9,
// docs/architecture.md "Several API instances"): what one instance does is
// seen at once on the other, without the worker. A chat message sent
// through the first reaches a WebSocket client of the second; rate limits
// count requests to both; an app session works on both and its revocation
// on one is refused by the other; a role given or ended on one counts on the
// other's next request (#8: the version bump right after the commit).
// CI checks the same behind Caddy with the production images
// (.github/workflows/production.yml, scripts/two-instances.sh).

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import {
  type ChatMessage,
  CLIENT_PLATFORM_HEADER,
  type RealtimeTicket,
  uuidv7,
} from "@clubadmin/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { subscribeToFeatures } from "./testing/billing.ts";
import {
  buildBackgroundCheck,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "./testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "./testing/oidc.ts";
import { type CoreServices, createCoreServices } from "./testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "./testing/test-app.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";

let t: TestDatabase;
let s: CoreServices;
const instances: TestApp[] = [];
let club: BuiltClub;
let groupId: string;
let coach: BuiltPerson;
let assistant: BuiltPerson;
let member: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  // Counters of this run only, shared by both instances.
  const namespace = `test-two-${uuidv7().slice(-12)}`;
  for (let i = 0; i < 2; i++) {
    instances.push(
      await createTestApp({
        NODE_ENV: "development",
        DATABASE_URL: t.url("app"),
        VALKEY_URL,
        DEV_AUTH: "true",
        DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
        ...NO_RATE_LIMITS,
        RATE_LIMIT_NAMESPACE: namespace,
      }),
    );
  }
  club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["chat"]);
  const group = await s.groups.createGroup(club.ctx, { name: "F2014", kind: "team" });
  groupId = group.id;
  coach = await buildPerson(s);
  assistant = await buildPerson(s);
  member = await buildPerson(s);
  for (const p of [coach, assistant, member]) await s.memberships.addMember(club.ctx, p.id);
  await s.memberships.addToGroup(club.ctx, groupId, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, groupId, assistant.id, "assistant_coach");
  await buildBackgroundCheck(s, club, coach.id);
  await buildBackgroundCheck(s, club, assistant.id);
});
afterAll(async () => {
  for (const instance of instances) await instance.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(
  instance: number,
  personId: string | null,
  method: Method,
  url: string,
  options: { body?: unknown; headers?: Record<string, string>; mfa?: boolean } = {},
) {
  return instances[instance]!.app.getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: url.startsWith("/api/") ? url : `/api/v1${url}`,
      headers: {
        ...(personId
          ? { authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? true })}` }
          : {}),
        ...options.headers,
      },
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}

const until = async <T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> => {
  let value = await read();
  for (let i = 0; i < 100 && !done(value); i++) {
    await new Promise((r) => setTimeout(r, 10));
    value = await read();
  }
  return value;
};

describe("two API instances", () => {
  it("relays a chat message sent through one to a client of the other", async () => {
    const urls: string[] = [];
    for (const instance of instances) {
      await instance.app.listen({ host: "127.0.0.1", port: 0 });
      const address = instance.app.getHttpServer().address() as { port: number };
      urls.push(`ws://127.0.0.1:${address.port}/api/v1/realtime`);
    }
    // The first connection of the second instance: its subscriber connects now.
    const ticket = (await api(1, assistant.id, "POST", "/realtime/tickets")).json<RealtimeTicket>();
    const ws = new WebSocket(`${urls[1]}?ticket=${encodeURIComponent(ticket.ticket)}`);
    const events: Record<string, unknown>[] = [];
    ws.on("message", (data: Buffer) =>
      events.push(JSON.parse(data.toString("utf8")) as Record<string, unknown>),
    );
    await until(
      () => Promise.resolve(events),
      (e) => e.some((x) => x.type === "ready"),
    );
    expect(events.some((e) => e.type === "ready")).toBe(true);
    // A chat made on the first instance: the person's channel tells the
    // second, which starts listening to the chat.
    const chat = (
      await api(0, coach.id, "POST", `/clubs/${club.id}/groups/${groupId}/chats`, {
        body: { name: "Två instanser", visibility: "closed", memberIds: [assistant.id] },
      })
    ).json<{ id: string }>();
    await until(
      () => Promise.resolve(events),
      (e) => e.some((x) => x.type === "chats.changed"),
    );
    expect(events.some((e) => e.type === "chats.changed")).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const sent = (
      await api(0, coach.id, "POST", `/clubs/${club.id}/chats/${chat.id}/messages`, {
        body: { body: "hej från instans 1" },
      })
    ).json<ChatMessage>();
    const arrived = await until(
      () => Promise.resolve(events),
      (e) => e.some((x) => x.type === "message.created"),
    );
    expect(arrived.find((e) => e.type === "message.created")).toEqual({
      type: "message.created",
      clubId: club.id,
      chatId: chat.id,
      messageId: sent.id,
    });
    ws.close();
  });

  it("counts a rate limit over both instances", async () => {
    // GET /test/limited allows two requests a minute per address.
    expect((await api(0, null, "GET", "/test/limited")).statusCode).toBe(200);
    expect((await api(1, null, "GET", "/test/limited")).statusCode).toBe(200);
    expect((await api(0, null, "GET", "/test/limited")).statusCode).toBe(429);
    expect((await api(1, null, "GET", "/test/limited")).statusCode).toBe(429);
  });

  it("serves an app session on both, and its revocation on one is refused by the other at once", async () => {
    const tokens = (
      await api(0, null, "POST", "/dev/tokens", { body: { personId: member.id } })
    ).json<{ accessToken: string }>();
    const headers = {
      authorization: `Bearer ${tokens.accessToken}`,
      [CLIENT_PLATFORM_HEADER]: "android",
    };
    // Both instances accept it (and remember "not revoked" for a while).
    expect((await api(0, null, "GET", "/me", { headers })).statusCode).toBe(200);
    expect((await api(1, null, "GET", "/me", { headers })).statusCode).toBe(200);
    const sessions = await until(
      async () =>
        (await api(1, null, "GET", "/me/sessions", { headers })).json<{
          sessions: { id: string; client: string }[];
        }>().sessions,
      (list) => list.length > 0,
    );
    expect(sessions).toEqual([expect.objectContaining({ client: "mobile" })]);
    expect(
      (await api(1, null, "DELETE", `/me/sessions/${sessions[0]!.id}`, { headers })).statusCode,
    ).toBe(204);
    // Refused on the other instance without waiting for its "not revoked" to expire.
    const refused = await until(
      () => api(0, null, "GET", "/me", { headers }),
      (res) => res.statusCode === 401,
    );
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toMatchObject({ detail: "session_revoked" });
  });

  it("counts a role given or ended on one instance on the other's next request", async () => {
    const archived = await s.groups.createGroup(club.ctx, { name: "Arkiverad", kind: "team" });
    await s.memberships.archiveGroup(club.ctx, archived.id);
    const names = async (instance: number) =>
      (await api(instance, member.id, "GET", `/clubs/${club.id}/groups`))
        .json<{ items: { name: string }[] }>()
        .items.map((g) => g.name);
    // Both instances cache the member's relationship set (in Valkey).
    expect(await names(0)).not.toContain("Arkiverad");
    expect(await names(1)).not.toContain("Arkiverad");
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM public.roles WHERE club_id = $1 AND scope = 'club' AND template_key = 'registrar'",
      [club.id],
    );
    const given = await api(0, club.manager.id, "POST", `/clubs/${club.id}/role-assignments`, {
      body: { personId: member.id, roleId: rows[0]!.id },
    });
    expect(given.statusCode).toBe(201);
    // No worker runs here: the API bumped the version after its commit.
    expect(await names(1)).toContain("Arkiverad");
    expect(await names(0)).toContain("Arkiverad");
    const ended = await api(
      1,
      club.manager.id,
      "DELETE",
      `/clubs/${club.id}/role-assignments/${given.json<{ id: string }>().id}`,
    );
    expect(ended.statusCode).toBe(200);
    expect(await names(0)).not.toContain("Arkiverad");
    expect(await names(1)).not.toContain("Arkiverad");
  });

  it("counts a group membership added or ended on one instance on the other's next request", async () => {
    const roster = (instance: number) =>
      api(instance, member.id, "GET", `/groups/${groupId}/members`);
    expect((await roster(1)).statusCode).toBe(403);
    const added = await api(0, club.manager.id, "POST", `/groups/${groupId}/members`, {
      body: { personId: member.id, function: "member" },
    });
    expect(added.statusCode).toBe(201);
    expect((await roster(1)).statusCode).toBe(200);
    expect((await roster(0)).statusCode).toBe(200);
    const ended = await api(
      1,
      club.manager.id,
      "DELETE",
      `/groups/${groupId}/memberships/${added.json<{ id: string }>().id}`,
    );
    expect(ended.statusCode).toBe(204);
    expect((await roster(0)).statusCode).toBe(403);
    expect((await roster(1)).statusCode).toBe(403);
  });
});
