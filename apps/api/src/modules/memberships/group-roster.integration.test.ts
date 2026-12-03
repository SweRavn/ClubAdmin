// SPDX-License-Identifier: AGPL-3.0-only
// A group's roster for those who manage its members (P3.2): each membership
// with its ID and the club's group role, so the app shows and changes roles.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function get<T>(personId: string, url: string): Promise<T> {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "GET",
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
    } satisfies InjectOptions);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}

describe("a group's roster (P3.2)", () => {
  it("names each membership's group role for those who manage the members", async () => {
    const club = await buildClub(s);
    const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
    const player = await buildPerson(s);
    await s.memberships.addMember(club.ctx, player.id);
    const membership = await s.memberships.addToGroup(club.ctx, group.id, player.id);
    const roster = await get<{
      items: { person: { id: string }; memberships?: { id: string; roleId?: string }[] }[];
    }>(club.manager.id, `/groups/${group.id}/members`);
    const entry = roster.items.find((i) => i.person.id === player.id);
    expect(entry?.memberships).toEqual([
      expect.objectContaining({ id: membership.id, roleId: expect.any(String) as unknown }),
    ]);
    // The player (no group.members.manage) sees no memberships.
    const own = await get<{ items: { memberships?: unknown }[] }>(
      player.id,
      `/groups/${group.id}/members`,
    );
    expect(own.items.every((i) => i.memberships === undefined)).toBe(true);
  });
});
