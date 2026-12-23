// SPDX-License-Identifier: AGPL-3.0-only
// Badges (P3.23 part C) through the HTTP API: several scouts at once, taken
// back with an audit event, a parent sees the child's and nobody else's, and
// what stays when a badge or the tool is no longer used.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Badge,
  type BadgeList,
  type GroupBadges,
  type PersonBadges,
  uuidv7,
} from "@laganda/shared";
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

async function call(
  person: { id: string },
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}
async function refused(status: number, detail: string, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBe(status);
  expect(res.body).toContain(detail);
}

/** A scout troop with a leader, two scouts and one scout's parent. */
async function setting() {
  const club = await buildClub(s);
  const manager = await buildPerson(s);
  await s.memberships.addMember(club.ctx, manager.id);
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  const troop = await s.groups.createGroup(club.ctx, { name: "Spejarna", kind: "other" });
  const join = async (groupId: string, fn: "member" | "head_coach", person?: { id: string }) => {
    const p = person ?? (await buildPerson(s));
    await s.memberships.addMember(club.ctx, p.id);
    await s.memberships.addToGroup(club.ctx, groupId, p.id, fn);
    return p;
  };
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(
    { actorKind: "person", personId: parent.id },
    { givenName: "Sofie", familyName: "Scout", birthDate: "2014-05-01" },
  );
  const leader = await join(troop.id, "head_coach");
  const scout = await join(troop.id, "member");
  await join(troop.id, "member", child);
  await ok(manager, "PUT", `/groups/${troop.id}/profile`, { profile: { key: "scout_troop" } });
  const badge = await ok<Badge>(manager, "POST", `/clubs/${club.id}/badges`, {
    name: "Knopar",
    description: "Råbandsknop och pålstek",
  });
  const give = (badgeId: string, personIds: string[], awardedOn = "2026-05-01") =>
    [
      leader,
      "POST",
      `/groups/${troop.id}/badge-awards`,
      { badgeId, personIds, awardedOn },
    ] as const;
  return { club, manager, troop, join, parent, child, leader, scout, badge, give };
}
const audited = async (action: string, resourceId: string) => {
  const { rows } = await t.query<{ n: number }>(
    "admin",
    "SELECT count(*)::int AS n FROM audit.events WHERE action = $1 AND resource_id = $2",
    [action, resourceId],
  );
  return rows[0]!.n;
};

describe("badges", () => {
  it("are given to several at once and taken back, each with an audit event", async () => {
    const { troop, leader, scout, child, badge, give } = await setting();
    const after = await ok<GroupBadges>(...give(badge.id, [scout.id, child.id]));
    expect(after).toMatchObject({ offered: true, hidden: 0, badges: [{ name: "Knopar" }] });
    expect(after.people).toHaveLength(3);
    const award = (view: GroupBadges, id: string) =>
      view.people.find((p) => p.person.id === id)!.awards;
    expect(award(after, scout.id)).toMatchObject([{ badgeId: badge.id, awardedOn: "2026-05-01" }]);
    expect(award(after, leader.id)).toEqual([]);
    // Given again: the first date stays, and nothing new is recorded.
    const again = await ok<GroupBadges>(...give(badge.id, [scout.id], "2026-06-01"));
    expect(award(again, scout.id)).toEqual(award(after, scout.id));
    expect(await audited("person.badge.given", scout.id)).toBe(1);
    expect(await audited("person.badge.given", child.id)).toBe(1);

    await ok(leader, "DELETE", `/groups/${troop.id}/badge-awards/${award(after, scout.id)[0]!.id}`);
    const left = await ok<GroupBadges>(leader, "GET", `/groups/${troop.id}/badge-awards`);
    expect(award(left, scout.id)).toEqual([]);
    expect(award(left, child.id)).toHaveLength(1);
    expect(await audited("person.badge.taken_back", scout.id)).toBe(1);
  });

  it("a parent sees the child's and nobody else's", async () => {
    const { club, troop, parent, child, leader, scout, badge, give } = await setting();
    await ok(...give(badge.id, [scout.id, child.id]));
    const of = (id: string) => `/people/${id}/badges?clubId=${club.id}`;
    const mine = await ok<PersonBadges>(parent, "GET", of(child.id));
    expect(mine.items).toMatchObject([
      {
        badge: { name: "Knopar", description: "Råbandsknop och pålstek" },
        awardedOn: "2026-05-01",
      },
    ]);
    expect((await call(parent, "GET", of(scout.id))).statusCode).toBe(404);
    expect((await call(parent, "GET", `/groups/${troop.id}/badge-awards`)).statusCode).toBe(403);
    // A scout sees their own; the leader everyone's.
    expect((await ok<PersonBadges>(scout, "GET", of(scout.id))).items).toHaveLength(1);
    expect((await call(scout, "GET", of(child.id))).statusCode).toBe(404);
    expect((await ok<PersonBadges>(leader, "GET", of(child.id))).items).toHaveLength(1);
  });

  it("follow the person when duplicates are merged, and go when they are erased", async () => {
    const { club, manager, troop, parent, child, badge, give } = await setting();
    const other = await ok<Badge>(manager, "POST", `/clubs/${club.id}/badges`, { name: "Elden" });
    const { child: twin } = await s.guardianships.addChild(
      { actorKind: "person", personId: parent.id },
      { givenName: "Sofie", familyName: "Scout", birthDate: "2014-05-01" },
    );
    await s.memberships.addMember(club.ctx, twin.id);
    await s.memberships.addToGroup(club.ctx, troop.id, twin.id, "member");
    // Both have Knopar, only the duplicate has Elden.
    await ok(...give(badge.id, [child.id, twin.id]));
    await ok(...give(other.id, [twin.id]));
    await s.merge.merge({ actorKind: "person", personId: parent.id }, child.id, twin.id);
    const mine = await ok<PersonBadges>(
      parent,
      "GET",
      `/people/${child.id}/badges?clubId=${club.id}`,
    );
    expect(mine.items.map((i) => i.badge.name).sort()).toEqual(["Elden", "Knopar"]);

    await t.query("admin", "SELECT privacy.erase_person($1, 'test')", [child.id]);
    const left = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM badge_awards WHERE person_id = $1",
      [child.id],
    );
    expect(left.rows[0]!.n).toBe(0);
  });

  it("only in one's own group, to its members, not in the future", async () => {
    const { club, manager, join, scout, badge, give } = await setting();
    const other = await s.groups.createGroup(club.ctx, { name: "Upptäckarna", kind: "other" });
    await ok(manager, "PUT", `/groups/${other.id}/profile`, { profile: { key: "scout_troop" } });
    const [otherLeader, otherScout] = [
      await join(other.id, "head_coach"),
      await join(other.id, "member"),
    ];
    const [, , url, body] = give(badge.id, [scout.id]);
    expect((await call(otherLeader, "POST", url, body)).statusCode).toBe(403);
    expect(
      (await call(otherLeader, "POST", `/groups/${other.id}/badge-awards`, body)).statusCode,
    ).toBe(404);
    // One who is not in the group: nobody gets it.
    expect((await call(...give(badge.id, [scout.id, otherScout.id]))).statusCode).toBe(404);
    expect(await audited("person.badge.given", scout.id)).toBe(0);
    await refused(400, "badge_date_future", ...give(badge.id, [scout.id], "2199-01-01"));
    // Another club's badge does not exist here.
    const elsewhere = await setting();
    expect((await call(...give(elsewhere.badge.id, [scout.id]))).statusCode).toBe(404);
  });

  it("what was given stays when the badge or the tool is no longer used", async () => {
    const { club, manager, troop, leader, scout, badge, give } = await setting();
    const list = `/clubs/${club.id}/badges`;
    await refused(409, "badge_name_taken", manager, "POST", list, { name: " knopar " });
    await ok(...give(badge.id, [scout.id]));
    await ok(manager, "PATCH", `${list}/${badge.id}`, { archived: true });
    await refused(409, "badge_archived", ...give(badge.id, [scout.id]));
    expect((await ok<BadgeList>(leader, "GET", list)).items).toEqual([]);
    expect((await ok<BadgeList>(manager, "GET", list)).items).toMatchObject([{ archived: true }]);
    const view = await ok<GroupBadges>(leader, "GET", `/groups/${troop.id}/badge-awards`);
    expect(view.badges).toMatchObject([{ id: badge.id, archived: true }]);
    // The name is free again, and then the old one cannot come back with it.
    const next = await ok<Badge>(manager, "POST", list, { name: "Knopar" });
    await refused(409, "badge_name_taken", manager, "PATCH", `${list}/${badge.id}`, {
      archived: false,
    });

    await ok(manager, "PUT", `/clubs/${club.id}/tools/badges`, {
      profile: null,
      enabled: false,
    });
    await refused(409, "badges_off", ...give(next.id, [scout.id]));
    const off = await ok<GroupBadges>(leader, "GET", `/groups/${troop.id}/badge-awards`);
    expect(off.offered).toBe(false);
    const award = off.people.find((p) => p.person.id === scout.id)!.awards[0]!;
    await ok(leader, "DELETE", `/groups/${troop.id}/badge-awards/${award.id}`);
    expect(
      (await call(leader, "DELETE", `/groups/${troop.id}/badge-awards/${uuidv7()}`)).statusCode,
    ).toBe(404);
  });
});
