// SPDX-License-Identifier: AGPL-3.0-only
// Messages to the clubs (P3.26 part C, ADR 0084): only operators with
// `messages`, with a second factor; what is sent is what was on the screen;
// a message to every member needs a second operator; no operator can read who
// got it, also not in the database; managers read and confirm their own. The
// worker's part is in apps/worker/src/tasks/platform-messages.integration.test.ts.

import { createDatabase, sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type MyPlatformMessage,
  type OpsClub,
  type OpsMessageClubList,
  type OpsOverview,
  type PlatformMessage,
  type PlatformMessagePage,
  type UnconfirmedClubs,
  uuidv7,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let operator: BuiltPerson;
let second: BuiltPerson;
let volunteer: BuiltPerson;
let clubA: BuiltClub;
let clubB: BuiltClub;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    ...NO_RATE_LIMITS,
  });
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift" });
  second = await buildPerson(s);
  volunteer = await buildPerson(s);
  await addOperator(t, volunteer.id, {
    label: "Support",
    capabilities: ["support"],
    agreementSignedOn: "2026-12-01",
  });
  clubA = await buildClub(s, { name: "Ankan IF" });
  clubB = await buildClub(s, { name: "Bävern IF" });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "DELETE";
async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  token: Parameters<typeof devToken>[1] = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true, ...token })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
}
const code = (res: { json: () => unknown }) => (res.json() as { detail?: string }).detail;

const TEXTS = { sv: { title: "Avbrott på lördag", body: "Vi är borta **en timme**." } };
const draft = (over: object = {}) => ({
  kind: "operations",
  audience: "managers",
  allClubs: true,
  texts: TEXTS,
  ...over,
});
const create = async (over: object = {}) => {
  const res = await api(operator.id, "POST", "/ops/platform-messages", draft(over));
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
};
const get = async (id: string, by = operator) =>
  (await api(by.id, "GET", `/ops/platform-messages/${id}`)).json<PlatformMessage>();
/** As the worker counts it. */
const counted = (id: string, clubs = 2, people = 2, locales = ["sv"]) =>
  t.query(
    "admin",
    `UPDATE platform_messages SET audience_clubs = $2, audience_people = $3,
       audience_locales = $4, counted_at = now() WHERE id = $1`,
    [id, clubs, people, locales],
  );
const confirmation = (over: object = {}) => ({
  version: 1,
  clubs: 2,
  people: 2,
  reason: "The planned work on Saturday",
  ...over,
});
const send = (id: string, over: object = {}, by = operator, path = "send") =>
  api(by.id, "POST", `/ops/platform-messages/${id}/${path}`, confirmation(over));
const events = async (type: string, id: string) =>
  (
    await t.query("admin", "SELECT payload FROM outbox.events WHERE type = $1 AND payload = $2", [
      type,
      { messageId: id },
    ])
  ).rows.length;

/** As the worker sends it, to these clubs' managers. */
async function delivered(id: string, clubs: readonly BuiltClub[]) {
  for (const club of clubs) {
    await t.query(
      "admin",
      `INSERT INTO platform_message_clubs (message_id, club_id, sent_at, recipients, needs_confirmation)
       VALUES ($1, $2, now(), 1, true)`,
      [id, club.id],
    );
    await t.query(
      "admin",
      "INSERT INTO platform_message_receipts (message_id, club_id, person_id) VALUES ($1, $2, $3)",
      [id, club.id, club.manager.id],
    );
  }
  await t.query(
    "admin",
    "UPDATE platform_messages SET status = 'sent', sent_clubs = $2, sent_people = $2 WHERE id = $1",
    [id, clubs.length],
  );
}

describe("writing and sending", () => {
  it("is for operators with the capability, a second factor and a recent login", async () => {
    const id = await create();
    await counted(id);
    for (const person of [volunteer, clubA.manager]) {
      expect((await api(person.id, "GET", "/ops/platform-messages")).statusCode).toBe(403);
      expect((await send(id, {}, person)).statusCode).toBe(403);
    }
    const url = `/ops/platform-messages/${id}/send`;
    const noMfa = await api(operator.id, "POST", url, confirmation(), { mfa: false });
    expect(noMfa.statusCode).toBe(403);
    const old = await api(operator.id, "POST", url, confirmation(), { authAgeSeconds: 3600 });
    expect(old.statusCode).toBe(403);
    expect((await get(id)).status).toBe("draft");
  });

  it("sends what was on the screen, to as many as it said", async () => {
    const id = await create();
    expect(await events("platform.message.changed", id)).toBe(1);
    expect(code(await send(id))).toBe("platform_message_not_counted");
    await counted(id, 2, 2, ["sv", "nb"]);
    expect((await get(id)).missingLocales).toEqual(["nb"]);
    expect(code(await send(id))).toBe("platform_message_language_missing");
    await counted(id);
    for (const other of [{ version: 2 }, { clubs: 1 }, { people: 3 }]) {
      const res = await send(id, other);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe("platform_message_changed");
    }
    expect((await send(id, { reason: undefined })).statusCode).toBe(400);
    // A change makes it a new version, counted again.
    const unfinished = { sv: { title: "Avbrott [datum]", body: "Se [här](https://example.test)" } };
    await api(operator.id, "PUT", `/ops/platform-messages/${id}`, draft({ texts: unfinished }));
    expect(await get(id)).toMatchObject({ version: 2, counted: null });
    await counted(id);
    expect(code(await send(id, { version: 2 }))).toBe("platform_message_unfinished");
    await api(operator.id, "PUT", `/ops/platform-messages/${id}`, draft());
    await counted(id);
    const res = await send(id, { version: 3 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: "sending" });
    expect(await events("platform.message.sent", id)).toBe(1);
    // Once; and what has been sent stays as it is.
    expect(code(await send(id, { version: 3 }))).toBe("platform_message_sent");
    const change = await api(operator.id, "PUT", `/ops/platform-messages/${id}`, draft());
    expect(code(change)).toBe("platform_message_sent");
    const removal = await api(operator.id, "DELETE", `/ops/platform-messages/${id}`);
    expect(code(removal)).toBe("platform_message_sent");
    const { rows } = await t.query(
      "admin",
      "SELECT reason, operator_person_id FROM ops.operator_actions WHERE action = 'platform.message.sent' AND resource_id = $1",
      [id],
    );
    expect(rows).toEqual([
      { reason: "The planned work on Saturday", operator_person_id: operator.id },
    ]);
  });

  it("sends to nobody only when told so, and to chosen clubs found by name", async () => {
    const id = await create({ allClubs: false });
    await counted(id, 0, 0, []);
    expect(code(await send(id, { clubs: 0, people: 0 }))).toBe("platform_message_nobody");
    const found = await api(operator.id, "GET", "/ops/platform-message-clubs?q=ankan");
    expect(found.json<OpsMessageClubList>().items).toEqual([{ id: clubA.id, name: "Ankan IF" }]);
    const url = `/ops/platform-messages/${id}/clubs`;
    expect((await api(operator.id, "PUT", url, { clubIds: [uuidv7()] })).statusCode).toBe(404);
    const res = await api(operator.id, "PUT", url, { clubIds: [clubA.id, clubA.id] });
    expect(res.statusCode, res.body).toBe(200);
    expect(await get(id)).toMatchObject({
      chosenClubs: [{ id: clubA.id, name: "Ankan IF" }],
      counted: null,
    });
    expect((await api(operator.id, "DELETE", `/ops/platform-messages/${id}`)).statusCode).toBe(200);
    expect((await api(operator.id, "GET", `/ops/platform-messages/${id}`)).statusCode).toBe(404);
  });

  it("refuses security messages and downtime to every member", async () => {
    const body = draft({ kind: "security", audience: "members" });
    expect((await api(operator.id, "POST", "/ops/platform-messages", body)).statusCode).toBe(400);
    const none = draft({ texts: {} });
    expect((await api(operator.id, "POST", "/ops/platform-messages", none)).statusCode).toBe(400);
  });

  it("asks a second operator before every member gets something, when there is one", async () => {
    const news = { kind: "news", audience: "members" };
    const alone = await create(news);
    await counted(alone);
    expect(code(await send(alone))).toBe("platform_message_members_only_if_concerned");
    expect((await send(alone, { concernsMembers: true })).json()).toEqual({ status: "sending" });

    await addOperator(t, second.id, { label: "Reserv", capabilities: ["messages"] });
    const id = await create(news);
    await counted(id);
    expect((await get(id)).needsApproval).toBe(true);
    const asked = await send(id, { concernsMembers: true });
    expect(asked.json()).toEqual({ status: "awaiting_approval" });
    expect(await events("platform.message.sent", id)).toBe(0);
    expect(code(await send(id, {}, operator, "approve"))).toBe("platform_message_other_operator");
    const overview = await api(second.id, "GET", "/ops/overview");
    expect(overview.json<OpsOverview>().issues.map((i) => i.issue)).toContain(
      "messages_to_approve",
    );
    // The text is changed: it has to be asked for again.
    const texts = { sv: { title: "Ny text", body: "Ny" } };
    await api(operator.id, "PUT", `/ops/platform-messages/${id}`, draft({ ...news, texts }));
    await counted(id);
    expect(code(await send(id, { version: 2 }, second, "approve"))).toBe(
      "platform_message_changed",
    );
    await send(id, { version: 2, concernsMembers: true });
    expect(await get(id, second)).toMatchObject({ mayApprove: true, sentBy: "Drift" });
    const approved = await send(id, { version: 2 }, second, "approve");
    expect(approved.statusCode, approved.body).toBe(200);
    expect(await get(id)).toMatchObject({ status: "sending", approvedBy: "Reserv" });
    expect(await events("platform.message.sent", id)).toBe(1);
  });
});

describe("reading and confirming", () => {
  it("shows operators clubs and counts, never people", async () => {
    const id = await create({ kind: "security" });
    await counted(id);
    await send(id);
    await delivered(id, [clubA, clubB]);
    const mine = `/me/platform-messages/${id}`;

    const read = await api(clubA.manager.id, "GET", `${mine}?locale=en`);
    expect(read.json<MyPlatformMessage>()).toMatchObject({
      kind: "security",
      title: "Avbrott på lördag",
      locale: "sv",
      needsConfirmation: true,
      confirmedAt: null,
    });
    // Nobody else, and no operator through this path.
    for (const other of [operator, volunteer]) {
      expect((await api(other.id, "GET", mine)).statusCode).toBe(404);
      expect((await api(other.id, "POST", `${mine}/confirm`)).statusCode).toBe(404);
    }
    for (let i = 0; i < 2; i++) await api(clubA.manager.id, "POST", `${mine}/read`);
    expect((await get(id)).results).toEqual({ clubs: 2, people: 2, read: 1, confirmedClubs: 0 });
    for (let i = 0; i < 2; i++) {
      const res = await api(clubA.manager.id, "POST", `${mine}/confirm`);
      expect(res.statusCode, res.body).toBeLessThan(300);
    }
    expect((await get(id)).results).toEqual({ clubs: 2, people: 2, read: 1, confirmedClubs: 1 });
    const { rows } = await t.query(
      "admin",
      "SELECT club_id, actor_person_id FROM audit.events WHERE action = 'platform.message.confirmed' AND resource_id = $1",
      [id],
    );
    expect(rows).toEqual([{ club_id: clubA.id, actor_person_id: clubA.manager.id }]);

    const left = await api(operator.id, "GET", `/ops/platform-messages/${id}/unconfirmed`);
    expect(left.json<UnconfirmedClubs>().items).toMatchObject([
      { id: clubB.id, name: "Bävern IF", recipients: 1, read: 0, remindedAt: null },
    ]);
    const list = await api(operator.id, "GET", "/ops/platform-messages?limit=50");
    expect(list.json<PlatformMessagePage>().contactListAt).toBeNull();
    const whole = [left.body, list.body, JSON.stringify(await get(id))].join();
    for (const person of [clubA.manager, clubB.manager]) {
      for (const secret of [person.id, person.givenName, person.familyName, person.email!]) {
        expect(whole).not.toContain(secret);
      }
    }
    // A day later it is on the first page and on the club's.
    await t.query(
      "admin",
      "UPDATE platform_messages SET sent_at = now() - interval '25 hours' WHERE id = $1",
      [id],
    );
    const overview = (await api(operator.id, "GET", "/ops/overview")).json<OpsOverview>();
    expect(overview.issues).toContainEqual(
      expect.objectContaining({ issue: "messages_unconfirmed", count: 1 }),
    );
    const club = await api(operator.id, "GET", `/ops/clubs/${clubB.id}`);
    expect(club.json<OpsClub>().unconfirmedMessages).toBe(1);
  });

  it("keeps the recipients and the contact list from the application's roles", async () => {
    const db = createDatabase({ url: t.url("app"), max: 1 });
    try {
      const as = (personId: string, actorKind: "operator" | "person") =>
        ({ actorKind, personId, requestId: "test" }) as const;
      const receipts = (personId: string, kind: "operator" | "person") =>
        db.withActor(
          as(personId, kind),
          async (tx) =>
            (await tx.execute(sql`SELECT person_id FROM public.platform_message_receipts`)).rows,
        );
      expect(await receipts(operator.id, "operator")).toEqual([]);
      expect(await receipts(clubA.manager.id, "person")).toEqual([{ person_id: clubA.manager.id }]);
      expect(await receipts(volunteer.id, "person")).toEqual([]);
      await expect(
        db.withActor(as(operator.id, "operator"), (tx) =>
          tx.execute(sql`SELECT * FROM ops.manager_contact_list()`),
        ),
      ).rejects.toThrow();
      await expect(
        db.withSystem("test", {}, (tx) =>
          tx.execute(sql`SELECT * FROM ops.manager_contact_list()`),
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  });

  it("lists the managers for the vault, without details of protected people", async () => {
    const hidden = await buildClub(s, { name: "=Dolda IF" });
    await t.query("admin", "UPDATE people SET protected_identity = true WHERE id = $1", [
      hidden.manager.id,
    ]);
    const { rows } = await t.query<Record<string, string | null>>(
      "admin",
      "SELECT * FROM ops.manager_contact_list()",
    );
    expect(rows.find((r) => r.club === "Ankan IF")).toMatchObject({
      name: `${clubA.manager.givenName} ${clubA.manager.familyName}`,
      email: clubA.manager.email,
      note: null,
    });
    // A name that a spreadsheet would run as a formula is text.
    expect(rows.find((r) => r.club === "'=Dolda IF")).toMatchObject({
      name: null,
      email: null,
      phone: null,
      note: expect.stringContaining("protected") as string,
    });
  });
});
