// SPDX-License-Identifier: AGPL-3.0-only
// Changing a name: one's own, also without a club, and a ward's by a
// guardian who acts for the child; nobody else, the club included. It is
// audited, and the event says that the name changed, never to what.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  isPlaceholderName,
  type MeResponse,
  OPERATOR_GIVEN_NAME,
  PRODUCT_NAME,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildFamily, buildPerson } from "../../testing/builders.ts";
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

async function api(personId: string, method: "GET" | "PATCH", url: string, payload?: object) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true })}` },
      ...(payload ? { payload } : {}),
    });
}
const rename = (by: string, whom: string, givenName: string, familyName = "Ny") =>
  api(by, "PATCH", `/people/${whom}/name`, { givenName, familyName });
const nameOf = async (id: string) =>
  (await t.query("admin", "SELECT given_name, family_name FROM people WHERE id = $1", [id]))
    .rows[0];
const events = async (id: string) =>
  (
    await t.query(
      "admin",
      `SELECT actor_person_id, changed_fields FROM audit.events
       WHERE action = 'person.updated' AND resource_id = $1 ORDER BY id`,
      [id],
    )
  ).rows;

describe("PATCH /api/v1/people/{personId}/name", () => {
  it("changes one's own name, also for somebody without a club", async () => {
    const first = await buildPerson(s, {
      givenName: OPERATOR_GIVEN_NAME,
      familyName: PRODUCT_NAME,
    });
    expect(isPlaceholderName(first)).toBe(true);
    expect((await rename(first.id, first.id, " Karin ", "Ek")).statusCode).toBe(200);
    const me = (await api(first.id, "GET", "/me")).json<MeResponse>();
    expect(me.person).toMatchObject({ givenName: "Karin", familyName: "Ek" });
    expect(isPlaceholderName(me.person)).toBe(false);
    // The same name again is no change.
    expect((await rename(first.id, first.id, "Karin", "Ek")).statusCode).toBe(200);
    expect(await events(first.id)).toEqual([
      { actor_person_id: first.id, changed_fields: ["givenName", "familyName"] },
    ]);
    expect(JSON.stringify(await events(first.id))).not.toContain("Karin");
  });

  it("refuses an empty or endless name", async () => {
    const person = await buildPerson(s);
    expect((await rename(person.id, person.id, "  ")).statusCode).toBe(400);
    expect((await rename(person.id, person.id, "a".repeat(101))).statusCode).toBe(400);
  });

  it("changes a child's name for a guardian, not for the club or anybody else", async () => {
    const club = await buildClub(s);
    const { guardian, child } = await buildFamily(s, { club });
    const stranger = await buildPerson(s);
    for (const by of [stranger.id, club.manager.id]) {
      expect([403, 404]).toContain((await rename(by, child.id, "Fel")).statusCode);
    }
    expect((await rename(guardian.id, child.id, "Alva", "Berg")).statusCode).toBe(200);
    expect(await nameOf(child.id)).toEqual({ given_name: "Alva", family_name: "Berg" });
    expect(await events(child.id)).toEqual([
      { actor_person_id: guardian.id, changed_fields: ["givenName", "familyName"] },
    ]);
  });

  it("changes a protected person's name for themselves and tells others nothing", async () => {
    const hidden = await buildPerson(s, { protectedIdentity: true });
    const stranger = await buildPerson(s);
    expect((await rename(hidden.id, hidden.id, "Skyddad")).statusCode).toBe(200);
    const refused = await rename(stranger.id, hidden.id, "Fel");
    expect(refused.statusCode).toBe(404);
    expect(refused.body).not.toContain("Skyddad");
  });
});
