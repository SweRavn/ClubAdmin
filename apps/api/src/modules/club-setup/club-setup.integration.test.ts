// SPDX-License-Identifier: AGPL-3.0-only
// The guide for new clubs over HTTP (ADR 0087): opened with the club, shared
// by its administrators, without a second factor, and nobody else's.
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from "@laganda/db/testing";
import type { ClubSetup } from "@laganda/shared";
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
    CLUB_CREATION: "open",
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function api(personId: string, method: "GET" | "POST" | "PATCH", url: string, body?: object) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
      ...(body ? { payload: body } : {}),
    } satisfies InjectOptions);
}

const update = async (personId: string, clubId: string, body: object) =>
  (await api(personId, "PATCH", `/clubs/${clubId}/setup`, body)).json<ClubSetup>();

describe("the guide for new clubs", () => {
  it("is open for a club made here, and remembers its steps for all administrators", async () => {
    const founder = await buildPerson(s);
    const created = await api(founder.id, "POST", "/clubs", {
      name: "Nya IF",
      slug: `setup-${founder.id.slice(-8)}`,
      country: "SE",
    });
    const clubId = created.json<{ club: { id: string } }>().club.id;
    const get = () => api(founder.id, "GET", `/clubs/${clubId}/setup`);
    expect((await get()).json()).toEqual({ state: "open", done: [] });

    expect(await update(founder.id, clubId, { done: "groups" })).toEqual({
      state: "open",
      done: ["groups"],
    });
    // In the guide's order, each once.
    await update(founder.id, clubId, { done: "language" });
    expect(await update(founder.id, clubId, { done: "groups" })).toEqual({
      state: "open",
      done: ["language", "groups"],
    });
    expect(await update(founder.id, clubId, { done: "help", state: "finished" })).toEqual({
      state: "finished",
      done: ["language", "groups", "help"],
    });
    expect((await update(founder.id, clubId, { state: "open" })).state).toBe("open");

    // Repeating changed nothing: one history row per change.
    const { rows } = await t.query<{ operation: string }>(
      "admin",
      `SELECT operation FROM history.record_changes
        WHERE table_name = 'public.club_setups' AND club_id = $1 ORDER BY id`,
      [clubId],
    );
    expect(rows.map((r) => r.operation)).toEqual([
      "INSERT",
      "UPDATE",
      "UPDATE",
      "UPDATE",
      "UPDATE",
    ]);

    const other = await buildClub(s);
    await expectTenantIsolation(t.db, other.id, (tx) =>
      tx.execute(`SELECT id FROM public.club_setups WHERE club_id = '${clubId}'`),
    );
    expect((await api(other.manager.id, "GET", `/clubs/${clubId}/setup`)).statusCode).toBe(404);
  });

  it("asks nothing of a club made before it, whose administrators can still open it", async () => {
    const club = await buildClub(s);
    const manager = club.manager.id;
    expect((await api(manager, "GET", `/clubs/${club.id}/setup`)).json()).toEqual({
      state: "none",
      done: [],
    });
    expect(await update(manager, club.id, { state: "dismissed" })).toEqual({
      state: "dismissed",
      done: [],
    });
    for (const body of [{}, { done: "elsewhere" }, { state: "none" }]) {
      const res = await api(manager, "PATCH", `/clubs/${club.id}/setup`, body);
      expect(res.statusCode).toBe(400);
    }
  });
});
