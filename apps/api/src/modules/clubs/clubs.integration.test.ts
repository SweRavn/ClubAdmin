// SPDX-License-Identifier: AGPL-3.0-only
// The club page's administrators (issue #25, ADR 0046): everyone holding
// club.roles.manage through any role, each once, by the same definition as
// the minimum of two administrators; the managers page (appointing and
// handing over the locked club_manager role, ADR 0018) keeps that role.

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

describe("the club page's administrators (issue #25)", () => {
  it("lists everyone holding club.roles.manage through any role, each once", async () => {
    const club = await buildClub(s);
    // A role of the club's own with the administrators' permission.
    const kansli = await s.clubRoles.createRole(club.ctx, {
      scope: "club",
      names: { sv: "Kansli", en: "Office" },
      permissions: ["club.roles.manage"],
    });
    // The manager holds it as well as club_manager; another member only through it.
    await s.clubRoles.assignClubRole(club.ctx, club.manager.id, kansli.id);
    const office = await buildPerson(s);
    await s.memberships.addMember(club.ctx, office.id);
    await s.clubRoles.assignClubRole(club.ctx, office.id, kansli.id);
    // A member with a role without it is not an administrator.
    const coachRole = await s.clubRoles.createRole(club.ctx, {
      scope: "club",
      names: { sv: "Tränarkoordinator", en: "Coach coordinator" },
      permissions: ["club.members.read"],
    });
    const member = await buildPerson(s);
    await s.memberships.addMember(club.ctx, member.id);
    await s.clubRoles.assignClubRole(club.ctx, member.id, coachRole.id);

    const page = await get<{ managers: { id: string }[] }>(member.id, `/clubs/${club.id}`);
    const ids = page.managers.map((p) => p.id);
    expect([...ids].sort()).toEqual([club.manager.id, office.id].sort());
    expect(ids).not.toContain(member.id);
    // The same people as the administrators' overview (the minimum of two).
    const overview = await s.administrators.overview(club.ctx);
    expect([...ids].sort()).toEqual(overview.administrators.map((x) => x.personId).sort());

    // The managers page stays on the locked club_manager role.
    const managers = await get<{ items: { person: { id: string } }[] }>(
      club.manager.id,
      `/clubs/${club.id}/managers`,
    );
    expect(managers.items.map((m) => m.person.id)).toEqual([club.manager.id]);
  });
});
