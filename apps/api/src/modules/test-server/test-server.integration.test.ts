// SPDX-License-Identifier: AGPL-3.0-only
// The right to switch the app to the test server (S.4, ADR 0086): who can give
// it, that nothing is learnt about an address, GET /me, and that the right
// leaves with the person.

import { createDatabase, isRlsViolation, sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { MeResponse, TestServerUserPage } from "@laganda/shared";
import { TEST_SERVER_USER_TRIES_PER_HOUR } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let operator: BuiltPerson;
let volunteer: BuiltPerson;

const start = (env: Record<string, string>) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    ...NO_RATE_LIMITS,
    ...env,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await start({ TEST_SERVER_SWITCH: "true" });
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift" });
  volunteer = await buildPerson(s);
  await addOperator(t, volunteer.id, {
    label: "Support",
    capabilities: ["support"],
    agreementSignedOn: "2026-12-01",
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function call(
  on: TestApp,
  personId: string,
  method: "GET" | "POST",
  url: string,
  body?: unknown,
  token: Parameters<typeof devToken>[1] = {},
) {
  return on.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true, ...token })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
}
const reason = "Tests the next version";
const give = (email: string, label = "Tester", by = operator.id) =>
  call(app, by, "POST", "/ops/test-users", { email, label, reason });
const list = async () =>
  (await call(app, operator.id, "GET", "/ops/test-users")).json<TestServerUserPage>();
const me = async (personId: string, on = app) =>
  (await call(on, personId, "GET", "/me")).json<MeResponse>().testServer;
const person = (email: string, birthDate?: string | null) =>
  buildPerson(s, { email, ...(birthDate === undefined ? {} : { birthDate: birthDate as string }) });
const events = async (action: string) =>
  (
    await t.query<{ resource_id: string | null; event: string }>(
      "admin",
      `SELECT resource_id, to_jsonb(e)::text AS event FROM audit.events e WHERE action = $1`,
      [action],
    )
  ).rows;

describe("the right", () => {
  it("is given by exact login address, shown in GET /me, and taken back", async () => {
    const karin = await person("karin@example.test");
    expect(await me(karin.id)).toBe(false);
    const res = await give(" Karin@Example.test", "K");
    expect(res.statusCode, res.body).toBe(200);
    expect(await me(karin.id)).toBe(true);
    // Nobody else gets it with her.
    expect(await me(operator.id)).toBe(false);

    const page = await list();
    expect(page).toMatchObject({
      switchedOn: true,
      items: [{ label: "K", reason, givenBy: "Drift" }],
    });
    // Neither the address nor whose it is.
    expect(JSON.stringify(page)).not.toMatch(/example\.test/);
    expect(JSON.stringify(page)).not.toContain(karin.id);

    const id = page.items[0]!.id;
    const end = () => call(app, operator.id, "POST", `/ops/test-users/${id}/end`, { reason });
    expect((await end()).statusCode).toBe(200);
    expect((await end()).statusCode).toBe(404);
    expect(await me(karin.id)).toBe(false);
    expect((await list()).items).toEqual([]);
    expect(await events("platform.test_user.added")).toHaveLength(1);
    expect(await events("platform.test_user.ended")).toHaveLength(1);
    // And again: the ended one is kept, a new one is open.
    expect((await give("karin@example.test")).statusCode).toBe(200);
  });

  it("answers the same whatever is wrong with an address, and records the try", async () => {
    await person("child@example.test", "2015-01-01");
    const unknown = await person("unknown.age@example.test");
    await t.query("admin", "UPDATE people SET birth_date = NULL WHERE id = $1", [unknown.id]);
    await person("twice@example.test");
    expect((await give("twice@example.test")).statusCode).toBe(200);
    const before = (await events("platform.test_user.refused")).length;
    const answers = [];
    for (const who of ["nobody", "child", "unknown.age", "twice"]) {
      const res = await give(`${who}@example.test`);
      const { instance: _, requestId: __, ...body } = res.json<Record<string, unknown>>();
      answers.push({ status: res.statusCode, body });
    }
    expect(answers[0]).toMatchObject({ status: 409, body: { detail: "test_user_not_added" } });
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    const refused = await events("platform.test_user.refused");
    expect(refused).toHaveLength(before + 4);
    for (const e of refused) {
      expect(e.resource_id).toBeNull();
      expect(e.event).not.toContain("example.test");
    }
  });

  it("needs the capability, a second factor and a recent login", async () => {
    expect((await give("x@example.test", "x", volunteer.id)).statusCode).toBe(403);
    expect((await call(app, volunteer.id, "GET", "/ops/test-users")).statusCode).toBe(403);
    const once = await call(app, operator.id, "GET", "/ops/test-users", undefined, { mfa: false });
    expect(once.statusCode).toBe(403);
    const old = { authAgeSeconds: 3 * 3600 };
    const body = { email: "x@example.test", label: "x", reason };
    const late = await call(app, operator.id, "POST", "/ops/test-users", body, old);
    expect(late.statusCode).toBe(403);
    expect(late.body).toContain("reauthentication");
  });

  it("is refused by the database too", async () => {
    const db = createDatabase({ url: t.url("app"), max: 1 });
    const other = await person("other@example.test");
    const insert = (actorKind: "operator" | "person", personId: string) =>
      db.withActor({ actorKind, personId, requestId: "test" }, (tx) =>
        tx.execute(sql`INSERT INTO public.test_server_users (person_id, label, reason)
          VALUES (${other.id}::uuid, 'x', 'x')`),
      );
    try {
      await expect(insert("operator", volunteer.id)).rejects.toSatisfy(isRlsViolation);
      await expect(insert("person", other.id)).rejects.toSatisfy(isRlsViolation);
      const seen = await db.withActor(
        { actorKind: "person", personId: other.id, requestId: "test" },
        async (tx) => (await tx.execute(sql`SELECT id FROM public.test_server_users`)).rows,
      );
      expect(seen).toEqual([]);
    } finally {
      await db.close();
    }
  });
});

describe("GET /me", () => {
  it("never says yes when the switch is off, on a test server, or to a child", async () => {
    const tester = await person("tester@example.test");
    expect((await give("tester@example.test")).statusCode).toBe(200);
    expect(await me(tester.id)).toBe(true);
    for (const env of [
      { TEST_SERVER_SWITCH: "false" },
      {
        TEST_SERVER_SWITCH: "true",
        TEST_SERVER: "true",
        MAIL_ALLOWED_RECIPIENTS: "tester@example.test",
      },
    ]) {
      const other = await start(env);
      try {
        expect(await me(tester.id, other), JSON.stringify(env)).toBe(false);
        const page = await call(other, operator.id, "GET", "/ops/test-users");
        expect(page.json<TestServerUserPage>().switchedOn).toBe(false);
      } finally {
        await other.close();
      }
    }
    // A birth date corrected afterwards counts at once.
    await t.query("admin", "UPDATE people SET birth_date = '2015-01-01' WHERE id = $1", [
      tester.id,
    ]);
    expect(await me(tester.id)).toBe(false);
  });
});

it("limits the tries to twenty an hour", async () => {
  // Its own operator: the limit is per account.
  const other = await buildPerson(s);
  await addOperator(t, other.id, { label: "Drift 2" });
  const statuses = [];
  for (let i = 0; i <= TEST_SERVER_USER_TRIES_PER_HOUR; i++) {
    statuses.push((await give(`guess${i}@example.test`, "x", other.id)).statusCode);
  }
  expect(statuses.slice(0, -1).every((c) => c === 409)).toBe(true);
  expect(statuses.at(-1)).toBe(429);
});

it("goes with a person who is erased, also from the history", async () => {
  const gone = await person("gone@example.test");
  expect((await give("gone@example.test", "Unusual label")).statusCode).toBe(200);
  await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [gone.id]);
  const { rows } = await t.query(
    "admin",
    `SELECT 1 FROM test_server_users WHERE person_id = $1
     UNION ALL SELECT 1 FROM history.record_changes h
     WHERE h.table_name = 'public.test_server_users' AND h::text LIKE '%Unusual label%'`,
    [gone.id],
  );
  expect(rows).toEqual([]);
});
