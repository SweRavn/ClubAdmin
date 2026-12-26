// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data (P3.31 part A, ADR 0091) through the API:
// who gets a case and who never does, protected identity until it is opened,
// families, the public form, limits, the audit log, the data export, erasure
// and merging duplicate people.

import { createDatabase, type Database, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { openOutgoingEmail } from "@laganda/server-kit/notifications";
import type {
  MyPrivacyCase,
  MyPrivacyCasePage,
  PrivacyCaseDetail,
  PrivacyCasePage,
  PrivacyMessagePage,
  PrivacyOverview,
  PrivacyQuestionReceipt,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildFamily,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { plainText } from "./privacy-cases.service.ts";

const TOKEN_KEY = "notification-token-key-for-tests-0123456789";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let retention: Database;
let address = 0;

type Method = "GET" | "POST" | "PUT";

async function api(
  person: { id: string } | null,
  method: Method,
  url: string,
  body?: unknown,
  options: { mfa?: boolean; headers?: Record<string, string> } = {},
) {
  address += 1;
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      remoteAddress: `10.0.${address >> 8}.${address & 255}`,
      headers: {
        ...(person
          ? { authorization: `Bearer ${await devToken(person.id, { mfa: options.mfa ?? true })}` }
          : {}),
        ...options.headers,
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

interface Setup {
  club: BuiltClub;
  contact: BuiltPerson;
  member: BuiltPerson;
}

const join = async (club: BuiltClub, overrides: Parameters<typeof buildPerson>[1] = {}) => {
  const person = await buildPerson(s, overrides);
  await s.memberships.addMember(club.ctx, person.id);
  return person;
};
async function setup(): Promise<Setup> {
  const club = await buildClub(s);
  const contact = await join(club);
  await s.roles.assignRole(club.ctx, contact.id, "data_protection_contact");
  return { club, contact, member: await join(club) };
}
async function ask(
  club: BuiltClub,
  person: { id: string },
  body: Record<string, unknown> = {},
): Promise<MyPrivacyCase> {
  const res = await api(person, "POST", `/clubs/${club.id}/privacy/my-cases`, {
    kind: "question",
    text: "What do you know about me?",
    ...body,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<MyPrivacyCase>();
}
const caseUrl = (club: BuiltClub, id: string) => `/clubs/${club.id}/privacy/cases/${id}`;
const mineUrl = (club: BuiltClub, id: string) => `/clubs/${club.id}/privacy/my-cases/${id}`;
async function listed(club: BuiltClub, person: { id: string }, state = "waiting") {
  const res = await api(person, "GET", `/clubs/${club.id}/privacy/cases?state=${state}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PrivacyCasePage>().items;
}
const idsOf = async (club: BuiltClub, person: { id: string }) =>
  (await listed(club, person)).map((c) => c.id);
async function events(caseId: string) {
  const { rows } = await t.query<{ type: string; payload: Record<string, unknown> }>(
    "admin",
    "SELECT type, payload FROM outbox.events WHERE payload->>'caseId' = $1 ORDER BY created_at, id",
    [caseId],
  );
  return rows;
}
async function auditOf(caseId: string) {
  const { rows } = await t.query<{ action: string; resource_type: string }>(
    "admin",
    "SELECT action, resource_type FROM audit.events WHERE resource_id::text = $1 ORDER BY created_at, id",
    [caseId],
  );
  return rows;
}

beforeAll(async () => {
  t = await createTestDatabase();
  retention = createDatabase({ url: t.url("retention"), max: 1 });
  const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
  s = createCoreServices(t.db, {
    encryption: new FieldEncryption(
      createKeyring({
        masterKeys: parseMasterKeys(keys.masterKeys),
        blindIndexKey: keys.blindIndexKey,
      }),
    ),
  });
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
    NOTIFICATION_TOKEN_KEY: TOKEN_KEY,
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await retention?.close();
  await t?.drop();
});

describe("asking and answering", () => {
  it("a member asks, the contact opens and answers, the member writes again and it is closed", async () => {
    const { club, contact, member } = await setup();
    const asked = await ask(club, member, { kind: "access" });
    expect(asked).toMatchObject({ state: "waiting", handledBy: "contact", subject: null });
    // A calendar month from when it came.
    const days = (Date.parse(asked.dueAt) - Date.parse(asked.askedAt)) / 86_400_000;
    expect(days).toBeGreaterThan(27.9);
    expect(days).toBeLessThan(31.1);

    const [row] = await listed(club, contact);
    expect(row).toMatchObject({ id: asked.id, opened: false, late: false });
    expect(row!.asker.person?.id).toBe(member.id);
    // Not read or answered before it is opened, which is recorded.
    const unread = await api(contact, "GET", `${caseUrl(club, asked.id)}/messages`);
    expect(detail(unread)).toBe("privacy_case_not_opened");
    const early = await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, { text: "x" });
    expect(detail(early)).toBe("privacy_case_not_opened");
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    const read = await api(contact, "GET", `${caseUrl(club, asked.id)}/messages`);
    expect(read.json<PrivacyMessagePage>().items).toMatchObject([
      { from: "asker", text: "What do you know about me?" },
    ]);
    // A question that waits ends with an answer, or because it is not needed.
    const close = `${caseUrl(club, asked.id)}/close`;
    expect(detail(await api(contact, "POST", close, { outcome: "done" }))).toBe(
      "privacy_case_not_answered",
    );
    await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, { text: "Your name." });
    // The role answers, not a name.
    const mine = await api(member, "GET", `${mineUrl(club, asked.id)}/messages`);
    expect(mine.json<PrivacyMessagePage>().items[0]).toMatchObject({
      from: "club",
      text: "Your name.",
      author: null,
    });
    await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, {
      text: "And your team.",
      showName: true,
      outcome: "done",
    });
    const named = await api(member, "GET", `${mineUrl(club, asked.id)}/messages?limit=1`);
    expect(named.json<PrivacyMessagePage>().items[0]!.author?.id).toBe(contact.id);
    expect(named.json<PrivacyMessagePage>().nextCursor).not.toBeNull();
    expect(detail(await api(contact, "POST", close, { outcome: "done" }))).toBe(
      "privacy_case_closed",
    );
    // Writing again opens it, with a new last day.
    await t.query(
      "admin",
      "UPDATE public.privacy_cases SET due_at = now() - interval '1 day' WHERE id = $1",
      [asked.id],
    );
    await api(member, "POST", `${mineUrl(club, asked.id)}/messages`, { text: "One more thing" });
    const again = await api(member, "GET", mineUrl(club, asked.id));
    expect(again.json<MyPrivacyCase>()).toMatchObject({ state: "waiting", outcome: null });
    expect(Date.parse(again.json<MyPrivacyCase>().dueAt)).toBeGreaterThan(Date.now());
    expect(again.json<MyPrivacyCase>().openedAt).not.toBeNull();
    expect((await auditOf(asked.id)).map((e) => e.action)).toEqual([
      "privacy_case.asked",
      "privacy_case.opened",
      "privacy_case.answered",
      "privacy_case.answered",
      "privacy_case.closed",
      "privacy_case.asked_again",
    ]);
  });

  it("nothing of what is written reaches the database, events, the history or the logs in clear", async () => {
    const { club, contact, member } = await setup();
    const secret = "Zebra-7719";
    const asked = await ask(club, member, { text: secret });
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, { text: `${secret} noted` });
    const { rows } = await t.query<{ found: string }>(
      "admin",
      `SELECT 'messages' AS found FROM public.privacy_case_messages m WHERE m::text LIKE $1
       UNION ALL SELECT 'events' FROM outbox.events e WHERE e.payload::text LIKE $1
       UNION ALL SELECT 'audit' FROM audit.events a WHERE a::text LIKE $1
       UNION ALL SELECT 'history' FROM history.record_changes h WHERE h::text LIKE $1`,
      [`%${secret}%`],
    );
    expect(rows).toEqual([]);
    expect(app.rawLogs()).not.toContain(secret);
    const { rows: history } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM history.record_changes h
       JOIN public.privacy_case_messages m ON m.id::text = h.record_id::text
       WHERE m.case_id = $1 AND h::text LIKE '%' || m.body_sealed || '%'`,
      [asked.id],
    );
    expect(history[0]!.n).toBe(0);
    for (const e of await events(asked.id)) {
      expect(Object.keys(e.payload).toSorted().join()).toMatch(/^caseId,clubId(,messageId)?$/);
    }
  });

  it("asks at most five times a day, and shows only one's own", async () => {
    const { club, member } = await setup();
    const other = await join(club);
    for (let i = 0; i < 5; i += 1) await ask(club, member);
    const res = await api(member, "POST", `/clubs/${club.id}/privacy/my-cases`, {
      kind: "question",
      text: "Again",
    });
    expect(detail(res)).toBe("privacy_case_limit");
    const own = (await api(member, "GET", "/me/privacy-cases?limit=2")).json<MyPrivacyCasePage>();
    expect(own.items).toHaveLength(2);
    const next = await api(member, "GET", `/me/privacy-cases?limit=5&cursor=${own.nextCursor}`);
    expect(next.json<MyPrivacyCasePage>().items).toHaveLength(3);
    const others = await api(other, "GET", "/me/privacy-cases");
    expect(others.json<MyPrivacyCasePage>().items).toEqual([]);
    expect((await api(other, "GET", mineUrl(club, own.items[0]!.id))).statusCode).toBe(404);
  });
});

describe("who gets a case", () => {
  it("nobody appointed: the club managers; appointed: only the contact", async () => {
    const club = await buildClub(s);
    const member = await join(club);
    const asked = await ask(club, member);
    expect(await idsOf(club, club.manager)).toEqual([asked.id]);
    const contact = await join(club);
    await s.roles.assignRole(club.ctx, contact.id, "data_protection_contact");
    expect(await idsOf(club, contact)).toEqual([asked.id]);
    expect(await idsOf(club, club.manager)).toEqual([]);
    expect((await api(club.manager, "GET", caseUrl(club, asked.id))).statusCode).toBe(404);
  });

  it("needs a second factor", async () => {
    const { club, contact } = await setup();
    const url = `/clubs/${club.id}/privacy/cases`;
    expect((await api(contact, "GET", url, undefined, { mfa: false })).statusCode).toBe(403);
  });

  it("a case about the contact goes to the managers, and the contact finds no trace of it", async () => {
    const { club, contact, member } = await setup();
    const told = await ask(club, member, { aboutContact: true });
    const own = await ask(club, contact);
    expect([told.handledBy, own.handledBy]).toEqual(["managers", "managers"]);
    expect((await idsOf(club, club.manager)).toSorted()).toEqual([told.id, own.id].toSorted());
    expect(await listed(club, contact)).toEqual([]);
    expect((await api(contact, "GET", caseUrl(club, told.id))).statusCode).toBe(404);
    expect((await api(contact, "POST", `${caseUrl(club, own.id)}/open`, {})).statusCode).toBe(404);
    const overview = async (p: { id: string }) =>
      (await api(p, "GET", `/clubs/${club.id}/privacy/overview`)).json<PrivacyOverview>();
    await t.query(
      "admin",
      "UPDATE public.privacy_cases SET due_at = now() - interval '1 day' WHERE id = $1",
      [told.id],
    );
    expect(await overview(contact)).toMatchObject({ waiting: 0, late: 0, clubLate: null });
    expect(await overview(club.manager)).toMatchObject({ waiting: 2, late: 1, clubLate: 1 });
    const log = async (p: { id: string }) =>
      (await api(p, "GET", `/clubs/${club.id}/audit-events?limit=50`)).body;
    expect(await log(contact)).not.toContain(told.id);
    expect(await log(contact)).not.toContain("privacy_case");
    expect(await log(club.manager)).toContain("privacy_case.asked");
  });

  it("the contact passes one on that turned out to be about them", async () => {
    const { club, contact, member } = await setup();
    const asked = await ask(club, member);
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    const seen = (await api(contact, "GET", caseUrl(club, asked.id))).json<PrivacyCaseDetail>();
    expect(seen.canSendToManagers).toBe(true);
    expect(
      (await api(contact, "POST", `${caseUrl(club, asked.id)}/to-managers`, {})).statusCode,
    ).toBe(201);
    expect((await api(contact, "GET", caseUrl(club, asked.id))).statusCode).toBe(404);
    expect(await idsOf(club, club.manager)).toEqual([asked.id]);
  });

  it("refuses a question that would reach nobody but the asker", async () => {
    const club = await buildClub(s);
    const res = await api(club.manager, "POST", `/clubs/${club.id}/privacy/my-cases`, {
      kind: "question",
      text: "Hello",
    });
    expect(detail(res)).toBe("privacy_case_nobody");
  });

  it("clubs are kept apart, for the managers of another club and for one contact of two clubs", async () => {
    const a = await setup();
    const b = await setup();
    const asked = await ask(a.club, a.member);
    for (const p of [b.club.manager, b.contact]) {
      expect((await api(p, "GET", caseUrl(a.club, asked.id))).statusCode).toBe(404);
      expect((await api(p, "GET", caseUrl(b.club, asked.id))).statusCode).toBe(404);
      expect((await api(p, "POST", `${caseUrl(b.club, asked.id)}/open`, {})).statusCode).toBe(404);
    }
    // The same person has the role in both; each list has its own club's.
    await s.memberships.addMember(b.club.ctx, a.contact.id);
    await s.roles.assignRole(b.club.ctx, a.contact.id, "data_protection_contact");
    expect(await idsOf(a.club, a.contact)).toEqual([asked.id]);
    expect(await idsOf(b.club, a.contact)).toEqual([]);
    expect((await api(a.contact, "GET", caseUrl(b.club, asked.id))).statusCode).toBe(404);
    // Another club's member cannot ask here, nor follow the case through their own club.
    const ask2 = await api(b.member, "POST", `/clubs/${a.club.id}/privacy/my-cases`, {
      kind: "question",
      text: "Hello",
    });
    expect(ask2.statusCode).toBe(404);
    expect((await api(a.member, "GET", mineUrl(b.club, asked.id))).statusCode).toBe(404);
  });

  it("the role gives no way to members' details", async () => {
    const { club, contact, member } = await setup();
    await ask(club, member);
    expect((await api(contact, "GET", `/clubs/${club.id}/members`)).statusCode).toBe(403);
    const { body } = await api(contact, "GET", `/people/${member.id}`);
    expect(body).not.toContain(member.email!);
    expect(body).not.toContain('birthDate":"');
    expect((await api(contact, "GET", `/people/${member.id}/history`)).statusCode).toBeGreaterThan(
      400,
    );
  });
});

describe("protected identity", () => {
  it("is 'a member' until the contact opens the case; the person is told", async () => {
    const { club, contact } = await setup();
    const hidden = await join(club, { protectedIdentity: true });
    const asked = await ask(club, hidden);
    const second = await ask(club, hidden);
    const before = await api(contact, "GET", caseUrl(club, asked.id));
    expect(before.json<PrivacyCaseDetail>().asker).toEqual({ kind: "hidden", person: null });
    expect(before.body).not.toContain(hidden.id);
    const log = await api(contact, "GET", `/clubs/${club.id}/audit-events?limit=50`);
    expect(log.body).not.toContain(hidden.familyName);

    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    const after = await api(contact, "GET", caseUrl(club, asked.id));
    expect(after.json<PrivacyCaseDetail>().asker.person).toMatchObject({
      id: hidden.id,
      protected: true,
    });
    expect((await events(asked.id)).map((e) => e.type)).toContain("privacy_case.opened");
    // The other question, which is not opened, still names nobody.
    const rows = await listed(club, contact);
    expect(rows.find((c) => c.id === second.id)!.asker).toEqual({ kind: "hidden", person: null });
  });

  it("nobody else is told that a case was opened", async () => {
    const { club, contact, member } = await setup();
    const asked = await ask(club, member);
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    expect((await events(asked.id)).map((e) => e.type)).toEqual(["privacy_case.received"]);
  });
});

describe("families", () => {
  it("a guardian asks for a child, and loses the case with the right", async () => {
    const { club, contact } = await setup();
    const family = await buildFamily(s, { club, childBirthDate: "2016-03-01" });
    const { guardian, coGuardian, child } = family;
    const asked = await ask(club, guardian, { subjectPersonId: child.id, kind: "correction" });
    expect(asked.subject?.id).toBe(child.id);
    // The other guardian did not ask it, and follows nothing.
    expect((await api(coGuardian, "GET", mineUrl(club, asked.id))).statusCode).toBe(404);
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    const seen = async () =>
      (await api(contact, "GET", caseUrl(club, asked.id))).json<PrivacyCaseDetail>();
    expect(await seen()).toMatchObject({ guardianMayAct: true, askedByChild: false });

    await t.query(
      "admin",
      `UPDATE public.guardianships SET status = 'ended', valid_to = now()
       WHERE guardian_person_id = $1 AND ward_person_id = $2`,
      [guardian.id, child.id],
    );
    expect((await seen()).guardianMayAct).toBe(false);
    // An answer sent after that does not reach them.
    await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, { text: "About the child" });
    expect((await api(guardian, "GET", mineUrl(club, asked.id))).statusCode).toBe(404);
    expect((await api(guardian, "GET", `${mineUrl(club, asked.id)}/messages`)).statusCode).toBe(
      404,
    );
    const write = await api(guardian, "POST", `${mineUrl(club, asked.id)}/messages`, {
      text: "Hi",
    });
    expect(write.statusCode).toBe(404);
    const mine = (await api(guardian, "GET", "/me/privacy-cases")).json<MyPrivacyCasePage>();
    expect(mine.items).toEqual([]);
  });

  it("nobody asks about somebody else's child", async () => {
    const { club, member } = await setup();
    const { child } = await buildFamily(s, { club, childBirthDate: "2016-03-01" });
    const res = await api(member, "POST", `/clubs/${club.id}/privacy/my-cases`, {
      kind: "access",
      subjectPersonId: child.id,
      text: "Hello",
    });
    expect(res.statusCode).toBe(404);
  });

  it("a child of 13 asks alone: the guardians see nothing of it", async () => {
    const { club, contact } = await setup();
    const { guardian, child } = await buildFamily(s, { club, childBirthDate: "2012-01-01" });
    const asked = await ask(club, child);
    expect((await api(guardian, "GET", mineUrl(club, asked.id))).statusCode).toBe(404);
    const acting = await api(guardian, "GET", mineUrl(club, asked.id), undefined, {
      headers: { "x-on-behalf-of": child.id },
    });
    expect(acting.statusCode).toBeGreaterThanOrEqual(400);
    const mine = await api(guardian, "GET", "/me/privacy-cases", undefined, {
      headers: { "x-on-behalf-of": child.id },
    });
    expect(mine.body).not.toContain(asked.id);
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    const seen = await api(contact, "GET", caseUrl(club, asked.id));
    expect(seen.json<PrivacyCaseDetail>().askedByChild).toBe(true);
  });

  it("the contact's own child is answered by the managers, whoever of the family asks", async () => {
    const club = await buildClub(s);
    const { guardian, coGuardian, child } = await buildFamily(s, {
      club,
      childBirthDate: "2012-01-01",
    });
    await s.memberships.addMember(club.ctx, guardian.id);
    await s.roles.assignRole(club.ctx, guardian.id, "data_protection_contact");
    const cases = [
      await ask(club, child),
      await ask(club, coGuardian, { subjectPersonId: child.id }),
      await ask(club, guardian, { subjectPersonId: child.id }),
    ];
    expect(cases.map((c) => c.handledBy)).toEqual(["managers", "managers", "managers"]);
    expect(await listed(club, guardian)).toEqual([]);
    expect(await idsOf(club, club.manager)).toHaveLength(3);
    // Not in the audit log either.
    const log = await api(guardian, "GET", `/clubs/${club.id}/audit-events?limit=50`);
    expect(log.body).not.toContain("privacy_case");
  });
});

describe("the public form", () => {
  let club: BuiltClub;
  let contact: BuiltPerson;
  let member: BuiltPerson;
  const url = () => `/public/clubs/${club.slug}/privacy`;
  const body = (email: string, text = "Do you have anything about me?") => ({
    kind: "access",
    email,
    text,
  });

  beforeAll(async () => {
    ({ club, contact, member } = await setup());
    await subscribeToFeatures(t, [club.id], ["public_pages"]);
  });
  const open = () =>
    t.query(
      "admin",
      `INSERT INTO public.club_public_sites (club_id, turned_on_at, blocks, group_items)
       VALUES ($1, now(), '[{"key":"news","shown":true}]', '{}')
       ON CONFLICT (club_id) DO UPDATE SET turned_on_at = now()`,
      [club.id],
    );

  it("is there only while the club's page is open", async () => {
    expect((await api(null, "GET", url())).statusCode).toBe(404);
    expect((await api(null, "POST", url(), body("a@example.test"))).statusCode).toBe(404);
    await open();
    const form = await api(null, "GET", url());
    expect(form.statusCode, form.body).toBe(200);
    expect(form.json()).toMatchObject({ club: club.name, authority: { answerMonths: 1 } });
  });

  it("answers the same for a member's address and an unknown one, and mails neither", async () => {
    const known = await api(null, "POST", url(), body(member.email!));
    const unknown = await api(null, "POST", url(), body("nobody@example.test"));
    expect([known.statusCode, unknown.statusCode]).toEqual([201, 201]);
    const shape = (res: typeof known) => Object.keys(res.json<PrivacyQuestionReceipt>()).toSorted();
    expect(shape(known)).toEqual(shape(unknown));
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM public.privacy_case_messages WHERE email_sealed IS NOT NULL",
    );
    expect(rows[0]!.n).toBe(0);
    // Nor does the contact learn from it that the address is a member's.
    const items = (await listed(club, contact)).filter((c) => c.asker.kind === "outsider");
    expect(items).toHaveLength(2);
    expect(items.every((c) => c.asker.person === null)).toBe(true);
  });

  it("shows the address when opened, seals the answer for the mail, and names nobody", async () => {
    const [row] = (await listed(club, contact)).filter((c) => c.asker.kind === "outsider");
    const before = await api(contact, "GET", caseUrl(club, row!.id));
    expect(before.json<PrivacyCaseDetail>().email).toBeNull();
    await api(contact, "POST", `${caseUrl(club, row!.id)}/open`, {});
    const after = await api(contact, "GET", caseUrl(club, row!.id));
    const { email } = after.json<PrivacyCaseDetail>();
    expect(email).toBe(member.email);
    const answered = await api(contact, "POST", `${caseUrl(club, row!.id)}/messages`, {
      text: "Nothing",
      showName: true,
    });
    expect(answered.statusCode, answered.body).toBe(201);
    const { rows } = await t.query<{ id: string; email_sealed: string; shows_name: boolean }>(
      "admin",
      `SELECT id, email_sealed, shows_name FROM public.privacy_case_messages
       WHERE case_id = $1 AND from_club AND kind = 'message'`,
      [row!.id],
    );
    expect(rows[0]!.shows_name).toBe(false);
    expect(rows[0]!.email_sealed).not.toContain(member.email!);
    expect(openOutgoingEmail(TOKEN_KEY, rows[0]!.id, rows[0]!.email_sealed)).toEqual({
      to: email,
      text: "Nothing",
    });
    expect((await events(row!.id)).at(-1)!.type).toBe("privacy_case.answer_emailed");
  });

  it("refuses addresses that could carry headers or several receivers, and keeps text plain", async () => {
    for (const email of [
      "a@example.test\r\nBcc: b@example.test",
      "a@example.test\nSubject: hi",
      "a@example.test, b@example.test",
      '"A" <a@example.test>',
      "a@example.test%0ABcc:b@example.test",
    ]) {
      const res = await api(null, "POST", url(), body(email));
      expect(res.statusCode, email).toBe(400);
      expect(res.body).not.toContain("Bcc");
    }
    const text = "<a href='https://evil.test'>x</a>\u202E\u0000\u200B";
    const res = await api(null, "POST", url(), body("html@example.test", text));
    expect(res.statusCode).toBe(201);
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM public.privacy_cases WHERE club_id = $1 ORDER BY id DESC LIMIT 1",
      [club.id],
    );
    await api(contact, "POST", `${caseUrl(club, rows[0]!.id)}/open`, {});
    const read = await api(contact, "GET", `${caseUrl(club, rows[0]!.id)}/messages`);
    expect(read.json<PrivacyMessagePage>().items[0]!.text).toBe(
      "<a href='https://evil.test'>x</a>",
    );
    const hidden = await api(null, "POST", url(), body("a@example.test", "\u200B\u202E"));
    expect(hidden.statusCode).toBe(400);
  });

  it("takes 30 a day from outside, and members can still ask", async () => {
    await t.query(
      "admin",
      `INSERT INTO public.privacy_cases (club_id, kind, asker_kind, address_sealed, locale, due_at)
       SELECT $1, 'question', 'outsider', 'x', 'sv', now() + interval '1 month'
       FROM generate_series(1, 30)`,
      [club.id],
    );
    const res = await api(null, "POST", url(), body("late@example.test"));
    expect(detail(res)).toBe("privacy_case_limit");
    await ask(club, member);
  });

  it("limits each address", async () => {
    const statuses = [];
    for (let i = 0; i < 7; i += 1) {
      const res = await app.app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: "POST",
          url: `/api/v1${url()}`,
          remoteAddress: "198.51.100.7",
          payload: { kind: "question", email: "bad", text: "x" },
        });
      statuses.push(res.statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("the appointed officer", () => {
  it("is chosen by the managers, with a warning about other tasks, and ends with the role", async () => {
    const { club, contact } = await setup();
    await s.roles.assignRole(club.ctx, contact.id, "treasurer");
    const url = `/clubs/${club.id}/privacy/contacts`;
    const overview = async (p: { id: string }) =>
      (await api(p, "GET", `/clubs/${club.id}/privacy/overview`)).json<PrivacyOverview>();
    // Not by the contact, and only for somebody with the role.
    expect((await api(contact, "PUT", `${url}/${contact.id}`, { officer: true })).statusCode).toBe(
      403,
    );
    expect(
      (await api(club.manager, "PUT", `${url}/${club.manager.id}`, { officer: true })).statusCode,
    ).toBe(404);
    const res = await api(club.manager, "PUT", `${url}/${contact.id}`, { officer: true });
    expect(res.statusCode, res.body).toBe(200);
    expect((await overview(club.manager)).contacts).toMatchObject([
      { person: { id: contact.id }, officer: true, conflicts: ["treasurer"] },
    ]);
    await t.query(
      "admin",
      `UPDATE public.club_role_assignments SET valid_to = now()
       WHERE club_id = $1 AND person_id = $2 AND role = 'data_protection_contact'`,
      [club.id, contact.id],
    );
    expect((await overview(club.manager)).contacts).toEqual([]);
  });
});

describe("export, erasure and duplicates", () => {
  it("one's own file has the conversation; a guardian's file does not have what the child asked", async () => {
    const { club, contact } = await setup();
    const { guardian, child } = await buildFamily(s, { club, childBirthDate: "2012-01-01" });
    const asked = await ask(club, child, { text: "Mine alone" });
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    await api(contact, "POST", `${caseUrl(club, asked.id)}/messages`, { text: "Here it is" });
    const read = (person: string, own: boolean) =>
      t.db.withTenant({ ...club.ctx }, (tx) =>
        s.privacyCases.forExportInTx(tx, club.id, person, own),
      );
    expect(await read(child.id, true)).toMatchObject([
      {
        messages: [
          { from: "you", text: "Mine alone" },
          { from: "club", text: "Here it is" },
        ],
      },
    ]);
    expect(JSON.stringify(await read(child.id, true))).not.toContain(contact.id);
    expect(await read(child.id, false)).toEqual([]);
    expect(await read(guardian.id, true)).toEqual([]);
  });

  it("erasure takes what was written and closes the case", async () => {
    const { club, contact, member } = await setup();
    const asked = await ask(club, member);
    await api(contact, "POST", `${caseUrl(club, asked.id)}/open`, {});
    await retention.withSystem("test:erasure", {}, (tx) =>
      tx.execute(sql`SELECT privacy.erase_person_privacy_cases(${member.id}::uuid)`),
    );
    const { rows } = await t.query<{ state: string; messages: number }>(
      "admin",
      `SELECT c.state, (SELECT count(*)::int FROM public.privacy_case_messages m
         WHERE m.case_id = c.id AND m.kind = 'message') AS messages
       FROM public.privacy_cases c WHERE c.id = $1`,
      [asked.id],
    );
    expect(rows).toEqual([{ state: "closed", messages: 0 }]);
  });
});

describe("plainText", () => {
  it("keeps what people write and takes out what hides or turns it", () => {
    expect(plainText("  Hej!\r\nÅäö 👋\tok  ")).toBe("Hej!\nÅäö 👋\tok");
    expect(plainText("a\u202Etxt.exe\u2066b\u0007c")).toBe("atxt.exebc");
    expect(plainText("a\n\n\n\n\n\nb")).toBe("a\n\n\nb");
  });
});
