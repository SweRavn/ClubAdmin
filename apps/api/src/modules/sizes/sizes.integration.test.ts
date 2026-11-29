// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes and jersey numbers (P2.11, ADR 0058) through the HTTP API:
// a parent sets and confirms a child's sizes, a relative without
// act_on_behalf cannot; the team's leaders see the sizes and give jersey
// numbers (unique in the team); the club's list and the CSV export for
// those holding club.sizes.read; protected members are counted, not named.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

async function api(
  personId: string,
  method: "GET" | "PUT" | "POST" | "PATCH",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

interface Team {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  member: BuiltPerson;
  memberMembershipId: string;
  hidden: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  childMembershipId: string;
  grandmother: BuiltPerson;
}

async function team(): Promise<Team> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn: "member" | "head_coach", overrides = {}) => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(club.ctx, person.id);
    const membership = await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return { person, membershipId: membership.id };
  };
  const coach = (await join("head_coach")).person;
  const member = await join("member", { birthDate: "2010-02-01" });
  const hidden = (await join("member", { protectedIdentity: true, birthDate: "2011-03-01" }))
    .person;
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Alva",
    familyName: parent.familyName,
    birthDate: "2017-05-01",
  });
  await s.memberships.addMember(club.ctx, child.id);
  const childMembership = await s.memberships.addToGroup(club.ctx, group.id, child.id);
  const grandmother = await buildPerson(s);
  await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: grandmother.id,
    wardPersonId: child.id,
    kind: "relative",
  });
  return {
    club,
    groupId: group.id,
    coach,
    member: member.person,
    memberMembershipId: member.membershipId,
    hidden,
    parent,
    child,
    childMembershipId: childMembership.id,
    grandmother,
  };
}

type MySizes = {
  items: {
    person: { id: string };
    sizes: {
      top: string | null;
      bottom: string | null;
      shoe: string | null;
      confirmedAt: string | null;
    };
    canEdit: boolean;
  }[];
};
type SizesList = {
  items: {
    person: { id: string };
    sizes: { top: string | null };
    jerseyNumber?: number | null;
    membershipId?: string;
  }[];
  hiddenCount: number;
};

describe("a person's sizes", () => {
  it("are set and confirmed by the person or a guardian who acts for them", async () => {
    const x = await team();
    const set = await api(x.parent.id, "PUT", `/me/sizes/${x.child.id}`, {
      top: "134",
      bottom: "134",
      shoe: "32",
    });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toMatchObject({ top: "134", bottom: "134", shoe: "32" });
    const mine = (await api(x.parent.id, "GET", "/me/sizes")).json<MySizes>();
    expect(mine.items.map((i) => i.person.id).sort()).toEqual([x.parent.id, x.child.id].sort());
    const child = mine.items.find((i) => i.person.id === x.child.id)!;
    expect(child.sizes).toMatchObject({ top: "134", shoe: "32" });
    expect(child.sizes.confirmedAt).not.toBeNull();

    // A size outside the catalogue is refused.
    expect(
      (await api(x.parent.id, "PUT", `/me/sizes/${x.child.id}`, { top: "XXXXL" })).statusCode,
    ).toBe(400);
    // The grandmother (view_schedule only) and a stranger cannot.
    expect(
      (await api(x.grandmother.id, "PUT", `/me/sizes/${x.child.id}`, { top: "140" })).statusCode,
    ).toBe(404);
    const stranger = await buildPerson(s);
    expect((await api(stranger.id, "POST", `/me/sizes/${x.child.id}/confirm`)).statusCode).toBe(
      404,
    );

    // "Stämmer" keeps the sizes.
    const confirmed = await api(x.parent.id, "POST", `/me/sizes/${x.child.id}/confirm`);
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json()).toMatchObject({ top: "134" });
    const { rows } = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE resource_id = $1 AND action LIKE 'person.sizes.%' ORDER BY created_at, id",
      [x.child.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["person.sizes.changed", "person.sizes.confirmed"]);
  });
});

describe("the team's list", () => {
  it("shows sizes and jersey numbers to the leaders; numbers are unique in the team", async () => {
    const x = await team();
    await api(x.parent.id, "PUT", `/me/sizes/${x.child.id}`, { top: "134" });
    const seven = await api(
      x.coach.id,
      "PATCH",
      `/groups/${x.groupId}/memberships/${x.childMembershipId}`,
      {
        jerseyNumber: 7,
      },
    );
    expect(seven.statusCode, seven.body).toBe(200);
    const taken = await api(
      x.coach.id,
      "PATCH",
      `/groups/${x.groupId}/memberships/${x.memberMembershipId}`,
      {
        jerseyNumber: 7,
      },
    );
    expect(taken.statusCode).toBe(409);
    expect(detail(taken)).toBe("jersey_number_taken");

    const list = await api(x.coach.id, "GET", `/groups/${x.groupId}/sizes`);
    expect(list.statusCode, list.body).toBe(200);
    const body = list.json<SizesList>();
    expect(body.items.find((i) => i.person.id === x.child.id)).toMatchObject({
      sizes: { top: "134" },
      jerseyNumber: 7,
      membershipId: x.childMembershipId,
    });
    // The coach takes no part: not listed; the three players are listed or counted
    // (protected members as the person presenter shows them to this viewer).
    expect(body.items.map((i) => i.person.id)).not.toContain(x.coach.id);
    expect(body.items.length + body.hiddenCount).toBe(3);

    // A player sees no sizes.
    expect((await api(x.member.id, "GET", `/groups/${x.groupId}/sizes`)).statusCode).toBe(403);
  });

  it("is exported as CSV for the club's kit manager, audited", async () => {
    const x = await team();
    await api(x.parent.id, "PUT", `/me/sizes/${x.child.id}`, { top: "134", shoe: "32" });
    const csv = await api(
      x.club.manager.id,
      "GET",
      `/clubs/${x.club.id}/sizes/export?groupId=${x.groupId}`,
    );
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const lines = csv.body.trim().split("\r\n");
    expect(lines[0]).toBe("name,jersey_number,top,bottom,shoe,confirmed");
    expect(lines.some((l) => l.includes("Alva") && l.includes(",134,") && l.includes(",32,"))).toBe(
      true,
    );
    const club = await api(x.club.manager.id, "GET", `/clubs/${x.club.id}/sizes`);
    expect(club.json<SizesList>().items.some((i) => i.person.id === x.child.id)).toBe(true);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM audit.events WHERE club_id = $1 AND action = 'sizes.exported'",
      [x.club.id],
    );
    expect(rows[0]!.n).toBe(1);
  });
});
