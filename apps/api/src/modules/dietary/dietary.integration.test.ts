// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4, ADR 0062) through the HTTP API: a
// parent sets and withdraws a child's needs with the consent; a guardian
// with see_medical reads but cannot write, a relative with view_schedule
// sees nothing; from the consent age the person decides, not the parent.
// The team's leaders see the list and the counts (protected members
// counted, not named), a player does not; an event's organisers only when
// it serves food; the exports need MFA and are audited. The value is sealed
// at rest and redacted in the history; erasure deletes it.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import type { DietaryList, DietaryNeeds, MyDietary } from "@laganda/shared";
import type { InjectOptions } from "fastify";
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

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  // One set of keys for the app and the services (both read the sealed needs).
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
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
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

async function api(
  personId: string,
  method: "GET" | "PUT" | "DELETE" | "PATCH",
  url: string,
  body?: unknown,
  options: { mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
        "accept-language": "sv",
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

interface Team {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  member: BuiltPerson;
  hidden: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  teen: { id: string };
  grandmother: BuiltPerson;
  nurse: BuiltPerson;
}

async function team(): Promise<Team> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn: "member" | "head_coach", overrides = {}) => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return person;
  };
  const coach = await join("head_coach");
  const member = await join("member", { birthDate: "2008-02-01" });
  const hidden = await join("member", { protectedIdentity: true, birthDate: "2009-03-01" });
  const parent = await buildPerson(s);
  const addChild = async (givenName: string, birthDate: string) => {
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName,
      familyName: parent.familyName,
      birthDate,
    });
    await s.memberships.addMember(club.ctx, child.id);
    await s.memberships.addToGroup(club.ctx, group.id, child.id);
    return child;
  };
  const child = await addChild("Oskar", "2017-05-01");
  const teen = await addChild("Ida", "2010-01-15");
  const grandmother = await buildPerson(s);
  await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: grandmother.id,
    wardPersonId: child.id,
    kind: "relative",
  });
  const nurse = await buildPerson(s);
  await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: nurse.id,
    wardPersonId: child.id,
    kind: "relative",
    rights: ["view_schedule", "see_medical"],
  });
  return {
    club,
    groupId: group.id,
    coach,
    member,
    hidden,
    parent,
    child,
    teen,
    grandmother,
    nurse,
  };
}

const OSKAR = {
  choices: ["vegetarian", "nut_allergy"],
  severe: ["nut_allergy"],
  note: "Adrenalinpenna i väskan",
  consent: true,
};

describe("a person's dietary needs", () => {
  it("are set with the consent and withdrawn by a guardian who acts for the child", async () => {
    const x = await team();
    // Without the consent: refused.
    const refused = await api(x.parent.id, "PUT", `/me/dietary/${x.child.id}`, {
      ...OSKAR,
      consent: false,
    });
    expect(refused.statusCode).toBe(400);
    expect(detail(refused)).toBe("dietary_consent_required");

    const set = await api(x.parent.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR);
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json<DietaryNeeds>()).toMatchObject({
      choices: ["vegetarian", "nut_allergy"],
      severe: ["nut_allergy"],
      note: "Adrenalinpenna i väskan",
    });
    const mine = (await api(x.parent.id, "GET", "/me/dietary")).json<MyDietary>();
    const oskar = mine.items.find((i) => i.person.id === x.child.id)!;
    expect(oskar).toMatchObject({ canEdit: true, needs: { severe: ["nut_allergy"] } });

    // Sealed at rest; the history keeps no value.
    const { rows } = await t.query<{ sealed: string }>(
      "admin",
      "SELECT sealed FROM person_dietary_needs WHERE person_id = $1",
      [x.child.id],
    );
    // The whole word: the sealed text is random letters, and three of them come by chance.
    expect(rows[0]!.sealed).not.toContain("nut_allergy");
    const history = await t.query<{ values: string }>(
      "admin",
      `SELECT coalesce(new_values::text, '') AS values FROM history.record_changes
       WHERE table_name = 'public.person_dietary_needs'`,
    );
    expect(history.rows.length).toBeGreaterThan(0);
    for (const h of history.rows) expect(h.values).not.toContain(rows[0]!.sealed.slice(0, 20));

    // A guardian with see_medical reads but cannot write; view_schedule sees nothing.
    const nurse = (await api(x.nurse.id, "GET", "/me/dietary")).json<MyDietary>();
    expect(nurse.items.find((i) => i.person.id === x.child.id)).toMatchObject({
      canEdit: false,
      needs: { choices: ["vegetarian", "nut_allergy"] },
    });
    expect((await api(x.nurse.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR)).statusCode).toBe(403);
    const grandmother = (await api(x.grandmother.id, "GET", "/me/dietary")).json<MyDietary>();
    expect(grandmother.items.map((i) => i.person.id)).toEqual([x.grandmother.id]);
    expect(
      (await api(x.grandmother.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR)).statusCode,
    ).toBe(404);
    expect((await api(x.grandmother.id, "DELETE", `/me/dietary/${x.child.id}`)).statusCode).toBe(
      404,
    );

    // Withdrawing deletes the row.
    expect((await api(x.parent.id, "DELETE", `/me/dietary/${x.child.id}`)).statusCode).toBe(204);
    const after = (await api(x.parent.id, "GET", "/me/dietary")).json<MyDietary>();
    expect(after.items.find((i) => i.person.id === x.child.id)!.needs).toBeNull();
    const audit = await t.query<{ action: string; changed_fields: string[] | null }>(
      "admin",
      `SELECT action, changed_fields FROM audit.events
       WHERE resource_id = $1 AND action LIKE 'person.dietary.%' ORDER BY created_at, id`,
      [x.child.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      "person.dietary.changed",
      "person.dietary.withdrawn",
    ]);
  });

  it("are the person's own from the consent age: the parent may no longer set them", async () => {
    const x = await team();
    const parent = await api(x.parent.id, "PUT", `/me/dietary/${x.teen.id}`, OSKAR);
    expect(parent.statusCode).toBe(403);
    expect(detail(parent)).toBe("dietary_consent_age");
    const mine = (await api(x.parent.id, "GET", "/me/dietary")).json<MyDietary>();
    expect(mine.items.find((i) => i.person.id === x.teen.id)).toMatchObject({
      canEdit: false,
      canWithdraw: true,
    });
    // An adult member sets their own.
    const own = await api(x.member.id, "PUT", `/me/dietary/${x.member.id}`, {
      choices: ["vegan"],
      consent: true,
    });
    expect(own.statusCode, own.body).toBe(200);
  });
});

describe("the team's list", () => {
  it("shows the needs and counts to the leaders, protected members counted, not named", async () => {
    const x = await team();
    await api(x.parent.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR);
    await api(x.member.id, "PUT", `/me/dietary/${x.member.id}`, {
      choices: ["vegetarian"],
      consent: true,
    });
    await api(x.hidden.id, "PUT", `/me/dietary/${x.hidden.id}`, {
      choices: ["halal"],
      consent: true,
    });

    const list = await api(x.coach.id, "GET", `/groups/${x.groupId}/dietary`);
    expect(list.statusCode, list.body).toBe(200);
    const body = list.json<DietaryList>();
    expect(body.participants).toBe(4);
    expect(body.withNeeds).toBe(3);
    expect(body.counts).toEqual([
      { choice: "vegetarian", count: 2, severe: 0 },
      { choice: "halal", count: 1, severe: 0 },
      { choice: "nut_allergy", count: 1, severe: 1 },
    ]);
    expect(body.items.find((i) => i.person.id === x.child.id)).toMatchObject({
      needs: { severe: ["nut_allergy"], note: "Adrenalinpenna i väskan" },
    });
    expect(body.items.length + body.hiddenCount).toBe(3);

    // A player and the club manager (no club-wide list) see nothing.
    expect((await api(x.member.id, "GET", `/groups/${x.groupId}/dietary`)).statusCode).toBe(403);
    expect((await api(x.club.manager.id, "GET", `/groups/${x.groupId}/dietary`)).statusCode).toBe(
      403,
    );
  });

  it("is exported with MFA only, audited, in the caller's language", async () => {
    const x = await team();
    await api(x.parent.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR);
    const noMfa = await api(x.coach.id, "GET", `/groups/${x.groupId}/dietary/export`);
    expect(noMfa.statusCode).toBe(403);
    const csv = await api(x.coach.id, "GET", `/groups/${x.groupId}/dietary/export`, undefined, {
      mfa: true,
    });
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const lines = csv.body.trim().split("\r\n");
    expect(lines).toContain("Namn,Kost,Svår allergi,Anteckning");
    expect(
      lines.some(
        (l) =>
          l.includes("Oskar") &&
          l.includes("Vegetarian; Nötallergi") &&
          l.includes("Adrenalinpenna i väskan"),
      ),
    ).toBe(true);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM audit.events
       WHERE club_id = $1 AND action = 'dietary.exported' AND resource_id = $2`,
      [x.club.id, x.groupId],
    );
    expect(rows[0]!.n).toBe(1);
  });
});

describe("an event's list", () => {
  it("is for its organisers, only when it serves food", async () => {
    const x = await team();
    await api(x.parent.id, "PUT", `/me/dietary/${x.child.id}`, OSKAR);
    const event = await s.events.createEvent(actor(x.coach.id, x.club.id), {
      title: "Sommarläger",
      audience: "groups",
      groupIds: [x.groupId],
      startsAt: "2030-07-01T08:00:00Z",
      endsAt: "2030-07-03T15:00:00Z",
      registrationClosesAt: "2030-06-20T20:00:00Z",
      publish: true,
    });
    await s.events.register(actor(x.parent.id, x.club.id), event.event.id, x.child.id, {
      answers: {},
    });

    const off = await api(x.coach.id, "GET", `/events/${event.event.id}/dietary`);
    expect(off.statusCode).toBe(409);
    expect(detail(off)).toBe("event_serves_no_food");

    const on = await api(x.coach.id, "PATCH", `/events/${event.event.id}`, { servesFood: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json<{ servesFood: boolean }>().servesFood).toBe(true);
    const list = await api(x.coach.id, "GET", `/events/${event.event.id}/dietary`);
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<DietaryList>()).toMatchObject({
      participants: 1,
      withNeeds: 1,
      counts: [
        { choice: "vegetarian", count: 1, severe: 0 },
        { choice: "nut_allergy", count: 1, severe: 1 },
      ],
    });
    // A participant is no organiser.
    expect((await api(x.member.id, "GET", `/events/${event.event.id}/dietary`)).statusCode).toBe(
      403,
    );
    const csv = await api(
      x.coach.id,
      "GET",
      `/events/${event.event.id}/dietary/export`,
      undefined,
      {
        mfa: true,
      },
    );
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.body).toContain("Oskar");
  });
});

describe("erasure", () => {
  it("deletes the needs", async () => {
    const x = await team();
    await api(x.member.id, "PUT", `/me/dietary/${x.member.id}`, {
      choices: ["vegan"],
      consent: true,
    });
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.member.id]);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM person_dietary_needs WHERE person_id = $1",
      [x.member.id],
    );
    expect(rows).toHaveLength(0);
  });
});
