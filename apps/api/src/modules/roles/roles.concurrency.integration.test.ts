// SPDX-License-Identifier: AGPL-3.0-only
// A role changed while its holder works (P3.16 decision 9, #8), with the
// authorization caches in Valkey and no worker: the holder's requests in
// flight either finish whole (audited) or are refused, never fail; once the
// change has answered, the holder's next request is refused, because the API
// bumps the cache versions right after its commit.

import { describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { useConcurrencyTest } from "../../testing/concurrency.ts";

const c = useConcurrencyTest({ VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379" });

interface Role {
  id: string;
  version: number;
  permissions: string[];
}

async function setUp() {
  const club = await buildClub(c.s);
  const holder = await buildPerson(c.s);
  await c.s.memberships.addMember(club.ctx, holder.id);
  const created = await c.api(club.manager.id, "POST", `/clubs/${club.id}/roles`, {
    body: {
      scope: "club",
      names: { sv: "Lagbyggare", en: "Team builder" },
      permissions: ["club.groups.create"],
    },
    mfa: true,
  });
  expect(created.statusCode, created.body).toBe(201);
  const role = created.json<Role>();
  const assigned = await c.api(club.manager.id, "POST", `/clubs/${club.id}/role-assignments`, {
    body: { personId: holder.id, roleId: role.id },
    mfa: true,
  });
  expect(assigned.statusCode, assigned.body).toBe(201);
  const createGroup = (n: number) =>
    c.api(holder.id, "POST", `/clubs/${club.id}/groups`, {
      body: { name: `Lag ${n}`, kind: "team" },
    });
  // The holder's set is cached (Valkey) with the role.
  expect((await createGroup(0)).statusCode).toBe(201);
  return { club, holder, role, assignmentId: assigned.json<{ id: string }>().id, createGroup };
}

/** Groups the holder created, and their audit events: every success is whole. */
async function created(clubId: string, holderId: string) {
  const { rows } = await c.t.query<{ groups: number; audited: number }>(
    "admin",
    `SELECT
       (SELECT count(*)::int FROM audit.events
         WHERE club_id = $1 AND actor_person_id = $2 AND action = 'group.created') AS audited,
       (SELECT count(*)::int FROM groups WHERE club_id = $1 AND name LIKE 'Lag %') AS groups`,
    [clubId, holderId],
  );
  return rows[0]!;
}

describe("a role changed while its holder works", () => {
  it("its permission taken away: requests in flight finish or are refused, the next is refused", async () => {
    const x = await setUp();
    const work = Array.from({ length: 20 }, (_, i) => x.createGroup(i + 1));
    const change = c.api(x.club.manager.id, "PATCH", `/clubs/${x.club.id}/roles/${x.role.id}`, {
      body: { version: x.role.version, permissions: [] },
      mfa: true,
    });
    const [changed, ...results] = await Promise.all([change, ...work]);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(results.filter((r) => ![201, 403].includes(r.statusCode))).toEqual([]);
    const done = await created(x.club.id, x.holder.id);
    expect(done.groups).toBe(1 + results.filter((r) => r.statusCode === 201).length);
    expect(done.audited).toBe(done.groups);
    // The change has answered: refused at once, without the worker.
    expect((await x.createGroup(100)).statusCode).toBe(403);
  });

  it("the role ended: requests in flight finish or are refused, the next is refused", async () => {
    const x = await setUp();
    const work = Array.from({ length: 20 }, (_, i) => x.createGroup(i + 1));
    const end = c.api(
      x.club.manager.id,
      "DELETE",
      `/clubs/${x.club.id}/role-assignments/${x.assignmentId}`,
      { mfa: true },
    );
    const [ended, ...results] = await Promise.all([end, ...work]);
    expect(ended.statusCode, ended.body).toBe(200);
    expect(results.filter((r) => ![201, 403].includes(r.statusCode))).toEqual([]);
    const done = await created(x.club.id, x.holder.id);
    expect(done.groups).toBe(1 + results.filter((r) => r.statusCode === 201).length);
    expect(done.audited).toBe(done.groups);
    expect((await x.createGroup(100)).statusCode).toBe(403);
  });
});
