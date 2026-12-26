// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D, ADR 0084, part D): who gets in. Nothing of
// a club is read without its access, by anybody but the one who handles the
// case; every opening is in the club's log first; and the access ends at
// once: on time, taken back, with the case, with the handler and with the
// role of whoever gave it. Also in the database, and never from a cache.

import { createDatabase, databaseError, sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type OpsClub,
  type OpsOverview,
  type OpsSupportCase,
  type OpsSupportCasePage,
  type OpsSuspensionList,
  type SupportCase,
  type SupportCasePage,
  type SupportMembersView,
  uuidv7,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import {
  actor,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const keys = {
  masterKeys: `test:${generateKeyBase64()}`,
  blindIndexKey: generateKeyBase64(),
};
let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let selma: BuiltPerson;
let other: BuiltPerson;
let clubsOnly: BuiltPerson;
let clubA: BuiltClub;
let clubB: BuiltClub;
let secret: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
    ...NO_RATE_LIMITS,
  });
  const operator = async (label: string, capabilities: ("support" | "clubs")[]) => {
    const person = await buildPerson(s);
    const signed = capabilities.includes("support") ? { agreementSignedOn: "2026-12-01" } : {};
    await addOperator(t, person.id, { label, capabilities, ...signed });
    return person;
  };
  await addOperator(t, (await buildPerson(s)).id, { label: "Alla" });
  selma = await operator("Selma, volontär", ["support"]);
  other = await operator("Olle, volontär", ["support"]);
  clubsOnly = await operator("Drift", ["clubs"]);
  clubA = await buildClub(s, { name: "Ankan IF" });
  clubB = await buildClub(s, { name: "Bävern IF" });
  secret = await buildPerson(s, { givenName: "Hemlig", familyName: "Gömd" });
  await s.memberships.addMember(clubA.ctx, secret.id);
  await t.query("admin", "UPDATE people SET protected_identity = true WHERE id = $1", [secret.id]);
  const member = await buildPerson(s, { givenName: "Vera", familyName: "Vanlig" });
  await s.memberships.addMember(clubA.ctx, member.id);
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
const NOTE = { reason: "Case from the club", explanation: "We help you with your case" };
const VIEWS = ["settings", "groups", "roles", "members"] as const;

const base = (club: BuiltClub) => `/clubs/${club.id}/support-cases`;
async function write(club = clubA, over: object = {}) {
  const res = await api(club.manager.id, "POST", base(club), {
    subject: "Gruppen syns inte",
    body: "En ledare ser inte sin grupp.",
    ...over,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}
const ops = (by: BuiltPerson, id: string, path: string, body: object = NOTE) =>
  api(by.id, "POST", `/ops/support/cases/${id}/${path}`, body);
const give = (id: string, hours = 24, club = clubA) =>
  api(club.manager.id, "PUT", `${base(club)}/${id}/access`, { hours });
const view = (by: BuiltPerson, id: string, name: string = "members") =>
  api(by.id, "GET", `/ops/support/cases/${id}/access/${name}`);
/** A case that Selma handles, with access. */
async function opened(club = clubA) {
  const id = await write(club);
  expect((await ops(selma, id, "take")).statusCode).toBe(200);
  expect((await give(id, 24, club)).statusCode).toBe(200);
  return id;
}
const expectShut = async (id: string, by = selma) => {
  for (const name of VIEWS) {
    const res = await view(by, id, name);
    expect(res.statusCode, `${name}: ${res.body}`).toBe(403);
    expect(code(res)).toBe("support_access_missing");
  }
};
const readsOf = async (caseId: string) =>
  (
    await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE resource_id = $1 AND action LIKE 'support.access.%_read' ORDER BY id",
      [caseId],
    )
  ).rows.map((r) => r.action);

describe("a case", () => {
  it("goes back and forth, with the page's address without IDs, and is sealed", async () => {
    const id = await write(clubA, {
      page: `/clubs/${clubA.id}/members/${secret.id}?q=Hemlig#x`,
      subject: "Hjälp <b>oss</b>",
    });
    const taken = await ops(selma, id, "take");
    expect(taken.statusCode, taken.body).toBe(200);
    expect((await ops(selma, id, "messages", { ...NOTE, body: "Vad ser ni?" })).statusCode).toBe(
      201,
    );
    let mine = (await api(clubA.manager.id, "GET", `${base(clubA)}/${id}`)).json<SupportCase>();
    expect(mine).toMatchObject({
      subject: "Hjälp <b>oss</b>",
      status: "waiting",
      page: "/clubs/:id/members/:id",
      handler: "Selma, volontär",
      accessUntil: null,
      reads: [],
    });
    expect(mine.messages.map((m) => [m.fromSupport, m.body])).toEqual([
      [false, "En ledare ser inte sin grupp."],
      [true, "Vad ser ni?"],
    ]);
    expect(JSON.stringify(mine)).not.toContain(selma.id);
    await api(clubA.manager.id, "POST", `${base(clubA)}/${id}/messages`, { body: "Ingenting" });
    mine = (await api(clubA.manager.id, "GET", `${base(clubA)}/${id}`)).json();
    expect(mine.status).toBe("open");

    // Nothing readable in the tables, the history, the outbox or the log.
    for (const from of [
      "public.support_cases",
      "public.support_case_messages",
      "history.record_changes",
      "outbox.events",
      "audit.events",
      "ops.operator_actions",
    ]) {
      const { rows } = await t.query("admin", `SELECT * FROM ${from}`);
      expect(rows.length, from).toBeGreaterThan(0);
      expect(JSON.stringify(rows), from).not.toMatch(/ser inte sin|Vad ser ni|<b>oss|Hemlig#/);
    }
    expect((await ops(selma, id, "close")).statusCode).toBe(200);
    for (const res of [
      await api(clubA.manager.id, "POST", `${base(clubA)}/${id}/messages`, { body: "Hej" }),
      await ops(selma, id, "messages", { ...NOTE, body: "Hej" }),
      await give(id),
    ]) {
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe("support_case_closed");
    }
  });

  it("belongs to its club, and to those who may write to the support", async () => {
    const id = await write(clubA);
    for (const [method, path, body] of [
      ["GET", "", undefined],
      ["POST", "/messages", { body: "x" }],
      ["POST", "/close", undefined],
      ["PUT", "/access", { hours: 1 }],
      ["DELETE", "/access", undefined],
    ] as const) {
      // Another club's manager, by their own club's address and by this one's.
      for (const club of [clubA, clubB]) {
        const res = await api(clubB.manager.id, method, `${base(club)}/${id}${path}`, body);
        expect(res.statusCode, `${method} ${path}`).toBe(404);
      }
    }
    const list = await api(clubB.manager.id, "GET", base(clubB));
    expect(list.json<SupportCasePage>().items).toEqual([]);
    const member = await buildPerson(s);
    await s.memberships.addMember(clubA.ctx, member.id);
    expect((await api(member.id, "GET", `${base(clubA)}/${id}`)).statusCode).toBe(403);
    // An operator is nobody in the club.
    expect((await api(selma.id, "GET", `${base(clubA)}/${id}`)).statusCode).toBe(404);
  });

  it("ends for a manager who loses the role, and so does the access they gave", async () => {
    const club = await buildClub(s);
    const second = await buildPerson(s);
    // Three, so that one may go.
    for (const p of [second, await buildPerson(s)]) {
      await s.memberships.addMember(club.ctx, p.id);
      await s.roles.assignRole(club.ctx, p.id, "club_manager");
    }
    const id = await write(club);
    await ops(selma, id, "take");
    const url = `${base(club)}/${id}`;
    expect((await api(second.id, "PUT", `${url}/access`, { hours: 72 })).statusCode).toBe(200);
    expect((await view(selma, id)).statusCode).toBe(200);
    await s.roles.endRole(club.ctx, second.id, "club_manager");
    await expectShut(id);
    expect((await api(second.id, "GET", url)).statusCode).toBe(403);
    // The club's others still see the case, without access.
    const seen = (await api(club.manager.id, "GET", url)).json<SupportCase>();
    expect(seen.accessUntil).toBeNull();
  });

  it("says when a club has too many", async () => {
    const club = await buildClub(s);
    await t.query(
      "admin",
      `INSERT INTO support_cases (club_id, app_version) SELECT $1, 'test' FROM generate_series(1, 20)`,
      [club.id],
    );
    const res = await api(club.manager.id, "POST", base(club), { subject: "Hej hej", body: "x" });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe("support_cases_too_many");
  });

  it("refuses anything but text, 1, 24 or 72 hours", async () => {
    const id = await write();
    for (const hours of [0, 2, 73, 8760, -1, "24"]) {
      expect((await give(id, hours as number)).statusCode, String(hours)).toBe(400);
    }
    const extra = { subject: "Hej hej", body: "x", clubId: clubB.id };
    expect((await api(clubA.manager.id, "POST", base(clubA), extra)).statusCode).toBe(400);
  });
});

describe("a person's own texts", () => {
  it("are in their data, go when they are erased and end the access they gave", async () => {
    const club = await buildClub(s, { name: "Cykeln IF" });
    const second = await buildPerson(s);
    await s.memberships.addMember(club.ctx, second.id);
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club.id, second.id],
    );
    const id = await opened(club);
    await ops(selma, id, "messages", { ...NOTE, body: "Svaret" });
    await api(second.id, "POST", `${base(club)}/${id}/messages`, { body: "Från den andra" });

    const sealed = createCoreServices(t.db, {
      encryption: new FieldEncryption(
        createKeyring({
          masterKeys: parseMasterKeys(keys.masterKeys),
          blindIndexKey: keys.blindIndexKey,
        }),
      ),
    });
    const textsOf = (personId: string) =>
      t.db.withTenant(actor(personId, club.id), (tx) =>
        sealed.support.writtenByInTx(tx, club.id, personId),
      );
    expect((await textsOf(club.manager.id)).map((m) => [m.subject, m.body])).toEqual([
      ["Gruppen syns inte", "En ledare ser inte sin grupp."],
    ]);
    expect((await textsOf(second.id)).map((m) => m.body)).toEqual(["Från den andra"]);

    await t.query("retention", "SELECT privacy.erase_person($1, 'account_deleted')", [
      club.manager.id,
    ]);
    const { rows } = await t.query(
      "admin",
      `SELECT from_support, author_person_id AS author, body_sealed IS NULL AS gone
       FROM support_case_messages WHERE case_id = $1 ORDER BY id`,
      [id],
    );
    expect(rows).toEqual([
      { from_support: false, author: null, gone: true },
      { from_support: true, author: selma.id, gone: false },
      { from_support: false, author: second.id, gone: false },
    ]);
    const left = (await api(second.id, "GET", `${base(club)}/${id}`)).json<SupportCase>();
    expect(left).toMatchObject({ subject: null, accessUntil: null });
    expect(left.messages[0]!.body).toBeNull();
    await expectShut(id);
  });
});

describe("the operators", () => {
  it("see every club's cases with support, and only with it", async () => {
    const id = await write(clubB);
    const list = (
      await api(selma.id, "GET", "/ops/support/cases?limit=100")
    ).json<OpsSupportCasePage>();
    const row = list.items.find((c) => c.id === id);
    expect(row).toMatchObject({ clubName: "Bävern IF", handler: null, mine: false });
    for (const path of ["", `/${id}`, ...VIEWS.map((v) => `/${id}/access/${v}`)]) {
      const url = `/ops/support/cases${path}`;
      for (const by of [clubsOnly, clubA.manager]) {
        expect((await api(by.id, "GET", url)).statusCode, url).toBe(403);
      }
      const single = await api(selma.id, "GET", url, undefined, { mfa: false });
      expect(single.statusCode, url).toBe(403);
    }
    expect((await api(selma.id, "GET", `/ops/support/cases/${uuidv7()}`)).statusCode).toBe(404);
  });

  it("act with a reason and an explanation, on the case they handle, and not on their own", async () => {
    const id = await write();
    expect((await ops(selma, id, "take", { reason: "Only this" })).statusCode).toBe(400);
    const early = await ops(selma, id, "messages", { ...NOTE, body: "Hej" });
    expect(code(early)).toBe("support_case_not_yours");
    await ops(selma, id, "take");
    expect(code(await ops(selma, id, "take"))).toBe("support_case_yours");
    expect(code(await ops(other, id, "close"))).toBe("support_case_not_yours");
    const { rows } = await t.query<{ reason: string; explanation: string; club_id: string }>(
      "admin",
      "SELECT reason, explanation, club_id FROM ops.operator_actions WHERE resource_id = $1",
      [id],
    );
    expect(rows).toEqual([{ ...NOTE, club_id: clubA.id }]);

    // An operator who manages a club and writes to the support does not answer themselves.
    const club = await buildClub(s);
    await addOperator(t, club.manager.id, { label: "Båda", capabilities: ["support"] });
    const own = await write(club);
    expect(code(await ops(club.manager, own, "take"))).toBe("operator_not_self");
  });

  it("write notes that no club sees, also not in its log or history", async () => {
    const id = await write();
    const noted = await ops(selma, id, "notes", { body: "Verkar stressad" });
    expect(noted.statusCode, noted.body).toBe(201);
    const seen = (await api(other.id, "GET", `/ops/support/cases/${id}`)).json<OpsSupportCase>();
    expect(seen.notes).toMatchObject([{ body: "Verkar stressad", by: "Selma, volontär" }]);
    const mine = await api(clubA.manager.id, "GET", `${base(clubA)}/${id}`);
    expect(mine.body).not.toMatch(/notes|stressad/);
    const log = await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/audit-events`);
    expect(log.statusCode, log.body).toBe(200);
    expect(log.body).not.toContain("support.case.noted");
    const rows = await t.db.withTenant(clubA.ctx, (tx) =>
      tx.execute(sql`SELECT id FROM support_case_notes`),
    );
    expect(rows.rows).toEqual([]);
  });

  it("read a volunteer's reach in the database too: no rights raised, no side changed", async () => {
    const id = await write();
    const db = createDatabase({ url: t.url("app"), max: 1 });
    const as = { actorKind: "operator", personId: selma.id, requestId: "test" } as const;
    const inClub = { ...as, clubId: clubA.id };
    const refused = async (
      statement: ReturnType<typeof sql>,
      context: typeof as | typeof inClub,
      codes: unknown[] = [0, "42501"],
    ) => {
      const run =
        "clubId" in context
          ? db.withTenant(context, (tx) => tx.execute(statement))
          : db.withActor(context, (tx) => tx.execute(statement));
      const result = await run.then(
        (r) => r.rowCount,
        (e: unknown) => databaseError(e)?.code,
      );
      expect(codes, String(result)).toContain(result);
    };
    try {
      await refused(
        sql`INSERT INTO platform_operator_capabilities (person_id, capability)
        VALUES (${selma.id}, 'clubs')`,
        as,
        ["42501", "23514"],
      );
      // Gives themselves access, or longer.
      await refused(
        sql`INSERT INTO support_access_grants (club_id, case_id, operator_person_id,
        granted_by_person_id, expires_at) VALUES (${clubA.id}, ${id}, ${selma.id},
        ${clubA.manager.id}, now() + interval '1 hour')`,
        inClub,
      );
      await give(id);
      await refused(
        sql`UPDATE support_access_grants SET expires_at = now() + interval '3 days'
        WHERE case_id = ${id}`,
        inClub,
      );
      // Writes as the club.
      await refused(
        sql`INSERT INTO support_case_messages (case_id, club_id, from_support,
        author_person_id, body_sealed) VALUES (${id}, ${clubA.id}, false, ${selma.id}, 'x')`,
        inClub,
      );
      await refused(sql`DELETE FROM support_cases WHERE id = ${id}`, inClub);
      // Names of clubs that have not written.
      const silent = await buildClub(s);
      const names = await db.withActor(as, async (tx) => {
        await tx.execute(sql`SELECT set_config('app.lookup', 'ops_support', true)`);
        return (await tx.execute<{ id: string }>(sql`SELECT id FROM clubs`)).rows.map((r) => r.id);
      });
      expect(names).toContain(clubA.id);
      expect(names).not.toContain(silent.id);
    } finally {
      await db.close();
    }
  });
});

describe("the access", () => {
  it("is off until a manager gives it, with a second factor", async () => {
    const id = await write();
    await expectShut(id);
    await ops(selma, id, "take");
    await expectShut(id);
    const url = `${base(clubA)}/${id}/access`;
    const single = await api(clubA.manager.id, "PUT", url, { hours: 1 }, { mfa: false });
    expect(single.statusCode).toBe(403);
    await expectShut(id);
    expect(await readsOf(id)).toEqual([]);
    expect((await give(id, 1)).statusCode).toBe(200);
    expect((await view(selma, id)).statusCode).toBe(200);
    // Taking it back needs no second factor: a lost telephone must not stand in the way.
    const back = await api(clubA.manager.id, "DELETE", url, undefined, { mfa: false });
    expect(back.statusCode).toBe(200);
    await expectShut(id);
  });

  it("opens four views, without protected people, contact details or birth dates", async () => {
    const id = await opened();
    const members = await view(selma, id, "members");
    expect(members.statusCode, members.body).toBe(200);
    expect(members.headers["cache-control"]).toBe("no-store");
    const { items } = members.json<SupportMembersView>();
    expect(items.map((m) => m.name)).toContain("Vera Vanlig");
    expect(Object.keys(items[0]!).sort()).toEqual(
      ["groups", "memberNumber", "membershipType", "name", "status"].sort(),
    );
    for (const name of VIEWS) {
      const res = await view(selma, id, name);
      expect(res.statusCode, `${name}: ${res.body}`).toBe(200);
      expect(res.body, name).not.toMatch(/Hemlig|Gömd|@example|\+46|birth|email|phone/i);
      expect(res.body, name).not.toContain(secret.id);
    }
    // Nothing else of the club.
    for (const url of [
      `/clubs/${clubA.id}`,
      `/clubs/${clubA.id}/members`,
      `/clubs/${clubA.id}/documents`,
      `/clubs/${clubA.id}/audit-events`,
      `/people/${secret.id}?clubId=${clubA.id}`,
      `/people/${clubA.manager.id}?clubId=${clubA.id}`,
    ]) {
      const res = await api(selma.id, "GET", url);
      expect([403, 404], `${url}: ${res.body}`).toContain(res.statusCode);
    }
  });

  it("is seen in the club's own log and on the case: who, what and when", async () => {
    const id = await opened();
    await view(selma, id, "settings");
    await view(selma, id, "members");
    expect(await readsOf(id)).toEqual([
      "support.access.settings_read",
      "support.access.members_read",
    ]);
    const seen = (await api(clubA.manager.id, "GET", `${base(clubA)}/${id}`)).json<SupportCase>();
    expect(seen.reads.map((r) => [r.view, r.by])).toEqual([
      ["members", "Selma, volontär"],
      ["settings", "Selma, volontär"],
    ]);
    const log = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/audit-events?limit=100`)
    ).json<{ items: { action: string }[] }>();
    const event = log.items.find((e) => e.action === "support.access.members_read");
    expect(event).toBeDefined();
    expect(JSON.stringify(event)).toContain("Selma, volontär");
  });

  it("is only for the one who handles the case; a colleague who takes over gets none", async () => {
    const id = await opened();
    await expectShut(id, other);
    expect((await ops(other, id, "take")).statusCode).toBe(200);
    await expectShut(id, other);
    await expectShut(id, selma);
    // Access given before anybody handles a case is for the first who does.
    const early = await write();
    await give(early);
    await expectShut(early, selma);
    await ops(selma, early, "take");
    expect((await view(selma, early)).statusCode).toBe(200);
    await ops(other, early, "take");
    await expectShut(early, other);
  });

  it("ends on time in the middle of a session, taken back, and with the case", async () => {
    const end = async (id: string) =>
      t.query(
        "admin",
        `UPDATE support_access_grants SET created_at = now() - interval '2 hours',
           expires_at = now() - interval '1 second' WHERE case_id = $1`,
        [id],
      );
    const late = await opened();
    // The same login, the same view: open, then shut; no cache answers.
    const sid = uuidv7();
    const url = `/ops/support/cases/${late}/access/members`;
    expect((await api(selma.id, "GET", url, undefined, { sid })).statusCode).toBe(200);
    await end(late);
    expect((await api(selma.id, "GET", url, undefined, { sid })).statusCode).toBe(403);
    const seen = (await api(selma.id, "GET", `/ops/support/cases/${late}`)).json<OpsSupportCase>();
    expect(seen.accessUntil).toBeNull();

    const closed = await opened();
    await api(clubA.manager.id, "POST", `${base(clubA)}/${closed}/close`);
    await expectShut(closed);
    const byThem = await opened();
    await ops(selma, byThem, "close");
    await expectShut(byThem);

    // An operator who is one no longer.
    const gone = await buildPerson(s);
    await addOperator(t, gone.id, { label: "Gick", capabilities: ["support"] });
    const theirs = await write();
    await ops(gone, theirs, "take");
    await give(theirs);
    expect((await view(gone, theirs)).statusCode).toBe(200);
    await t.query("admin", "UPDATE platform_operators SET valid_to = now() WHERE person_id = $1", [
      gone.id,
    ]);
    const res = await view(gone, theirs);
    expect([403, 404]).toContain(res.statusCode);
  });

  it("does not outlive 72 hours, also not when the database is asked", async () => {
    const id = await write();
    const long = t.db.withTenant(clubA.ctx, (tx) =>
      tx.execute(sql`INSERT INTO support_access_grants (club_id, case_id, granted_by_person_id, expires_at)
        VALUES (${clubA.id}, ${id}, ${clubA.manager.id}, now() + interval '73 hours')`),
    );
    await expect(long).rejects.toSatisfy(
      (e) => databaseError(e)?.constraint === "support_access_grants_hours",
    );
  });
});

describe("the console's pages", () => {
  it("count the cases that wait, for those who may see them", async () => {
    const club = await buildClub(s);
    await write(club);
    const overview = async (by: BuiltPerson) =>
      (await api(by.id, "GET", "/ops/overview")).json<OpsOverview>();
    const cases = (await overview(selma)).issues.find((i) => i.issue === "support_cases");
    expect(cases?.count).toBeGreaterThan(0);
    expect(JSON.stringify(await overview(clubsOnly))).not.toContain("support_cases");
    const page = await api(clubsOnly.id, "GET", `/ops/clubs/${club.id}`);
    expect(page.json<OpsClub>()).toMatchObject({ supportCases: 1, suspensionsToConfirm: 0 });
    // The count and nothing more.
    const rows = await t.db.withTenant(
      { ...actor(clubsOnly.id, club.id), actorKind: "operator" },
      (tx) => tx.execute(sql`SELECT id FROM support_case_messages`),
    );
    expect(rows.rows).toEqual([]);
  });
});

describe("an operator as the second person of a suspension", () => {
  it("sees the club and the reason, never who, and ends the roles", async () => {
    const club = await buildClub(s, { name: "Två IF" });
    const target = await buildPerson(s, { givenName: "Måltavla" });
    await s.memberships.addMember(club.ctx, target.id);
    await s.roles.assignRole(club.ctx, target.id, "club_manager");
    const asked = await api(
      club.manager.id,
      "POST",
      `/clubs/${club.id}/administrators/${target.id}/suspensions`,
      { reason: "compromised", demote: false },
    );
    expect(asked.statusCode, asked.body).toBe(201);

    const list = await api(clubsOnly.id, "GET", "/ops/administrator-suspensions");
    expect(list.statusCode, list.body).toBe(200);
    const item = list.json<OpsSuspensionList>().items.find((i) => i.clubId === club.id)!;
    expect(item).toMatchObject({ clubName: "Två IF", reason: "compromised" });
    expect(list.body).not.toMatch(/Måltavla/);
    expect(list.body).not.toContain(target.id);
    expect((await api(selma.id, "GET", "/ops/administrator-suspensions")).statusCode).toBe(403);

    const url = `/ops/clubs/${club.id}/administrator-suspensions/${item.id}/confirm`;
    const old = await api(clubsOnly.id, "POST", url, NOTE, { authAgeSeconds: 3600 });
    expect(code(old)).toBe("recent_auth_required");
    expect((await api(clubsOnly.id, "POST", url, { reason: "Only" })).statusCode).toBe(400);
    expect((await api(selma.id, "POST", url, NOTE)).statusCode).toBe(403);
    const elsewhere = url.replace(club.id, clubA.id);
    expect((await api(clubsOnly.id, "POST", elsewhere, NOTE)).statusCode).toBe(404);
    const done = await api(clubsOnly.id, "POST", url, NOTE);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toEqual({ ok: true });
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM club_role_assignments WHERE club_id = $1 AND person_id = $2 AND valid_to IS NULL",
      [club.id, target.id],
    );
    expect(rows).toEqual([]);
    const { rows: recorded } = await t.query(
      "admin",
      "SELECT reason, explanation FROM ops.operator_actions WHERE resource_id = $1",
      [item.id],
    );
    expect(recorded).toEqual([NOTE]);
    expect((await api(clubsOnly.id, "POST", url, NOTE)).statusCode).not.toBe(200);
  });

  it("is not asked in a club with three administrators", async () => {
    const club = await buildClub(s);
    const others = [await buildPerson(s), await buildPerson(s)];
    for (const p of others) {
      await s.memberships.addMember(club.ctx, p.id);
      await s.roles.assignRole(club.ctx, p.id, "club_manager");
    }
    const asked = await api(
      club.manager.id,
      "POST",
      `/clubs/${club.id}/administrators/${others[0]!.id}/suspensions`,
      {
        reason: "other",
        demote: false,
      },
    );
    expect(asked.statusCode, asked.body).toBe(201);
    const list = await api(clubsOnly.id, "GET", "/ops/administrator-suspensions");
    expect(list.body).not.toContain(club.id);
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM administrator_suspensions WHERE club_id = $1",
      [club.id],
    );
    const url = `/ops/clubs/${club.id}/administrator-suspensions/${rows[0]!.id}/confirm`;
    expect((await api(clubsOnly.id, "POST", url, NOTE)).statusCode).not.toBe(200);
  });
});
