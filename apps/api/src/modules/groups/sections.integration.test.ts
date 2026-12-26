// SPDX-License-Identifier: AGPL-3.0-only
// Sections and collections (P3.20, ADR 0069): the tree's depth and cycles,
// moving a subtree (ancestors, reach, leadership and cost centres in one
// transaction), who a section and a collection reach (audiences and the
// default channel, each person once), the roster against the reached
// members, collections by picks or a rule (with a preview), and the money
// summary as the sum of its groups.

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  CollectionResponse,
  GroupTree,
  IncomeStatement,
  MoneySummary,
  ReachedMemberList,
} from "@laganda/shared";
import { localDate } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isDomainError } from "../../platform/domain/domain-error.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, buildPerson, type BuiltClub } from "../../testing/builders.ts";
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

type Method = "GET" | "PUT" | "POST" | "PATCH";

async function api(
  personId: string,
  method: Method,
  url: string,
  options: { body?: unknown; mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
      },
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const problem = (res: { statusCode: number; json: <T>() => T }) => [
  res.statusCode,
  res.json<{ detail?: string }>().detail,
];

async function member(club: BuiltClub) {
  const person = await buildPerson(s);
  await s.memberships.addMember(club.ctx, person.id);
  return person;
}

/** Group ids in the closure, nearest first. */
async function ancestorsOf(club: BuiltClub, groupId: string): Promise<string[]> {
  return t.db.withTenant(club.ctx, async (tx) => {
    const { rows } = await tx.execute<{ ancestor_id: string }>(sql`
      SELECT ancestor_id FROM public.group_ancestors WHERE group_id = ${groupId}::uuid
      ORDER BY depth`);
    return rows.map((r) => r.ancestor_id);
  });
}

async function reachedGroups(club: BuiltClub, groupId: string): Promise<string[]> {
  return t.db.withTenant(club.ctx, async (tx) => {
    const { rows } = await tx.execute<{ group_id: string }>(
      sql`SELECT group_id FROM app.reached_groups(${groupId}::uuid) ORDER BY group_id`,
    );
    return rows.map((r) => r.group_id);
  });
}

/** The people an audience entry reaches (the composer's function), as a list with repeats kept. */
async function audience(club: BuiltClub, entries: unknown[]): Promise<string[]> {
  return t.db.withTenant(club.ctx, async (tx) => {
    const { rows } = await tx.execute<{ person_id: string }>(sql`
      SELECT person_id FROM app.entries_people(${club.id}::uuid, ${JSON.stringify(entries)}::jsonb)`);
    return rows.map((r) => r.person_id);
  });
}

describe("the tree's shape", () => {
  it("allows five levels below the club and refuses a sixth, on insert and on a move", async () => {
    const club = await buildClub(s);
    let parent: string | undefined;
    const chain: string[] = [];
    for (let level = 1; level <= 5; level++) {
      const g = await s.groups.createGroup(club.ctx, {
        name: `Level ${level}`,
        kind: level === 1 ? "section" : "team",
        ...(parent ? { parentGroupId: parent } : {}),
      });
      chain.push(g.id);
      parent = g.id;
    }
    expect(await ancestorsOf(club, chain[4]!)).toEqual([...chain].reverse());
    await expect(
      s.groups.createGroup(club.ctx, { name: "Level 6", kind: "team", parentGroupId: chain[4]! }),
    ).rejects.toSatisfy((e) => isDomainError(e, "group_too_deep"));

    // A subtree two levels high fits under level 3, not under level 4.
    const top = await s.groups.createGroup(club.ctx, { name: "Other", kind: "section" });
    await s.groups.createGroup(club.ctx, { name: "Below", kind: "team", parentGroupId: top.id });
    await expect(
      s.groups.moveGroup(club.ctx, top.id, { parentGroupId: chain[3]! }),
    ).rejects.toSatisfy((e) => isDomainError(e, "group_too_deep"));
    const moved = await s.groups.moveGroup(club.ctx, top.id, { parentGroupId: chain[2]! });
    expect(moved.parentGroupId).toBe(chain[2]);
  });

  it("refuses a cycle, and keeps collections out of the tree (409 not_for_group_kind)", async () => {
    const club = await buildClub(s);
    const section = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const team = await s.groups.createGroup(club.ctx, {
      name: "P2012",
      kind: "team",
      parentGroupId: section.id,
    });
    await expect(
      s.groups.moveGroup(club.ctx, section.id, { parentGroupId: team.id }),
    ).rejects.toSatisfy((e) => isDomainError(e, "group_cycle"));
    const collection = await s.groups.createGroup(club.ctx, { name: "Alla P", kind: "collection" });
    await expect(
      s.groups.createGroup(club.ctx, {
        name: "Inside",
        kind: "team",
        parentGroupId: collection.id,
      }),
    ).rejects.toSatisfy((e) => isDomainError(e, "not_for_group_kind"));
    await expect(
      s.groups.createGroup(club.ctx, {
        name: "Nested",
        kind: "collection",
        parentGroupId: section.id,
      }),
    ).rejects.toSatisfy((e) => isDomainError(e, "not_for_group_kind"));
    await expect(s.groups.updateGroup(club.ctx, team.id, { kind: "collection" })).rejects.toSatisfy(
      (e) => isDomainError(e, "not_for_group_kind"),
    );

    const res = await api(club.manager.id, "POST", `/groups/${collection.id}/move`, {
      body: { parentGroupId: section.id },
    });
    expect(problem(res)).toEqual([409, "not_for_group_kind"]);
    // Activities belong to the groups, not to the section.
    const activity = await api(club.manager.id, "POST", `/groups/${section.id}/activities`, {
      body: {
        kind: "meeting",
        title: "Möte",
        startsAt: "2030-01-01T17:00:00Z",
        endsAt: "2030-01-01T18:00:00Z",
      },
    });
    expect(problem(activity)).toEqual([409, "not_for_group_kind"]);
  });
});

describe("moving a subtree", () => {
  it("moves ancestors, reach, leadership and the cost centre in one transaction", async () => {
    const club = await buildClub(s);
    const a = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const b = await s.groups.createGroup(club.ctx, { name: "Innebandy", kind: "section" });
    const team = await s.groups.createGroup(club.ctx, {
      name: "P2012",
      kind: "team",
      parentGroupId: a.id,
    });
    const squad = await s.groups.createGroup(club.ctx, {
      name: "P2012 Blå",
      kind: "team",
      parentGroupId: team.id,
    });
    const player = await member(club);
    await s.memberships.addToGroup(club.ctx, squad.id, player.id);
    const leaderA = await member(club);
    await s.memberships.addToGroup(club.ctx, a.id, leaderA.id, "head_coach");
    const leaderB = await member(club);
    await s.memberships.addToGroup(club.ctx, b.id, leaderB.id, "head_coach");
    const collection = await s.groups.createGroup(club.ctx, {
      name: "Fotboll och mer",
      kind: "collection",
    });
    await s.groups.putCollection(club.ctx, collection.id, { groupIds: [a.id] });

    // Leaders of section A lead the squad below it.
    const before = await api(leaderA.id, "GET", `/groups/${squad.id}/members`);
    expect(before.statusCode, before.body).toBe(200);
    expect((await api(leaderB.id, "GET", `/groups/${squad.id}/members`)).statusCode).toBe(403);
    expect(await reachedGroups(club, collection.id)).toContain(squad.id);

    const res = await api(club.manager.id, "POST", `/groups/${team.id}/move`, {
      body: { parentGroupId: b.id },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await ancestorsOf(club, squad.id)).toEqual([squad.id, team.id, b.id]);
    expect(await reachedGroups(club, a.id)).toEqual([a.id]);
    expect(await reachedGroups(club, b.id)).toEqual([b.id, team.id, squad.id].sort());
    expect(await reachedGroups(club, collection.id)).toEqual([a.id]);
    expect(await audience(club, [{ kind: "group_tree", groupId: b.id }])).toContain(player.id);
    expect(await audience(club, [{ kind: "group_tree", groupId: a.id }])).not.toContain(player.id);
    expect((await api(leaderB.id, "GET", `/groups/${squad.id}/members`)).statusCode).toBe(200);
    expect((await api(leaderA.id, "GET", `/groups/${squad.id}/members`)).statusCode).toBe(403);

    // Audited, and the channels of both sections and the collection follow.
    const { rows: audits } = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE resource_id = $1 ORDER BY created_at, id",
      [team.id],
    );
    expect(audits.map((r) => r.action)).toContain("group.moved");
    const { rows: events } = await t.query<{ payload: { groupIds: string[] } }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'group.reach.changed' AND payload ->> 'clubId' = $1",
      [club.id],
    );
    const affected = events.flatMap((e) => e.payload.groupIds);
    expect(affected).toEqual(expect.arrayContaining([a.id, b.id, collection.id]));

    // Someone who owns only the old parent may not move it under a group they do not own.
    const ownerA = await member(club);
    await s.groups.addOwner(club.ctx, a.id, ownerA.id, "club_manager");
    const back = await api(ownerA.id, "POST", `/groups/${squad.id}/move`, {
      body: { parentGroupId: a.id },
    });
    expect(back.statusCode).not.toBe(200);
  });

  it("re-parents the group's cost centre and totals a centre with those below it", async () => {
    const club = await buildClub(s);
    await subscribeToFeatures(t, [club.id], ["finance", "accounting"]);
    const treasurer = await member(club);
    await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
    const year = new Date().getUTCFullYear();
    const enabled = await api(treasurer.id, "POST", `/clubs/${club.id}/accounting/enable`, {
      body: {
        template: "se.sports_club",
        fiscalYear: {
          startsOn: `${year}-01-01`,
          endsOn: `${year}-12-31`,
          currency: "SEK",
          method: "accrual",
        },
      },
      mfa: true,
    });
    expect(enabled.statusCode, enabled.body).toBe(201);
    const a = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const b = await s.groups.createGroup(club.ctx, { name: "Innebandy", kind: "section" });
    const team = await s.groups.createGroup(club.ctx, {
      name: "P2012",
      kind: "team",
      parentGroupId: a.id,
    });
    const centres = await t.db.withTenant(club.ctx, async (tx) => ({
      team: await s.accounting.costCentreForGroupInTx(tx, team.id),
      b: await s.accounting.costCentreForGroupInTx(tx, b.id),
    }));
    const parentOf = async (id: string | null) => {
      const { rows } = await t.query<{ parent_id: string | null; group_id: string }>(
        "admin",
        "SELECT o.parent_id, p.group_id FROM accounting_objects o LEFT JOIN accounting_objects p ON p.id = o.parent_id WHERE o.id = $1",
        [id],
      );
      return rows[0]?.group_id ?? null;
    };
    // The section's centre was created with the team's, as its parent.
    expect(await parentOf(centres.team)).toBe(a.id);
    await s.groups.moveGroup(club.ctx, team.id, { parentGroupId: b.id });
    expect(await parentOf(centres.team)).toBe(b.id);
    // The treasurer's list of cost centres carries the tree (the reports show it so).
    const objects = await api(treasurer.id, "GET", `/clubs/${club.id}/accounting/objects`);
    expect(objects.statusCode, objects.body).toBe(200);
    const listed = objects.json<{ items: { id: string; parentId: string | null }[] }>().items;
    expect(listed.find((o) => o.id === centres.team)?.parentId).toBe(centres.b);
    expect(listed.find((o) => o.id === centres.b)?.parentId).toBeNull();
  });
});

describe("who a section and a collection reach", () => {
  it("reaches the members below once, in audiences and the default channel", async () => {
    const club = await buildClub(s);
    const section = await s.groups.createGroup(club.ctx, {
      name: "Fotboll",
      kind: "section",
      profile: { key: "football" },
    });
    const t1 = await s.groups.createGroup(club.ctx, {
      name: "P2012",
      kind: "team",
      parentGroupId: section.id,
      birthYearFrom: 2012,
      birthYearTo: 2012,
    });
    const t2 = await s.groups.createGroup(club.ctx, {
      name: "P2014",
      kind: "team",
      parentGroupId: section.id,
      birthYearFrom: 2014,
      birthYearTo: 2014,
    });
    const outside = await s.groups.createGroup(club.ctx, { name: "Styrelse", kind: "board" });
    const both = await member(club);
    await s.memberships.addToGroup(club.ctx, t1.id, both.id);
    await s.memberships.addToGroup(club.ctx, t2.id, both.id, "assistant_coach");
    const one = await member(club);
    await s.memberships.addToGroup(club.ctx, t2.id, one.id);
    const board = await member(club);
    await s.memberships.addToGroup(club.ctx, outside.id, board.id);

    const sectionReach = await audience(club, [{ kind: "group_tree", groupId: section.id }]);
    expect(sectionReach.filter((id) => id === both.id)).toHaveLength(1);
    expect(sectionReach).toContain(one.id);
    expect(sectionReach).not.toContain(board.id);

    // A collection by rule: the football teams born 2013 or later ; the sport is the
    // section's, whatever spelling or language the rule has.
    const collection = await s.groups.createGroup(club.ctx, { name: "Unga", kind: "collection" });
    const put = await api(club.manager.id, "PUT", `/groups/${collection.id}/collection`, {
      body: { rule: { kinds: ["team"], sport: "Football", birthYearFrom: 2013 } },
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<CollectionResponse>().groups.map((g) => g.id)).toEqual([t2.id]);
    const collectionReach = await audience(club, [
      { kind: "collection", groupId: collection.id },
      { kind: "group_tree", groupId: section.id },
    ]);
    expect(collectionReach.filter((id) => id === both.id)).toHaveLength(1);

    // The default channels: everyone reached, each once.
    const channel = await t.db.withTenant(club.ctx, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`SELECT app.chat_sync_group(${section.id}::uuid) AS id`,
      );
      const { rows: members } = await tx.execute<{ person_id: string; reason: string }>(sql`
        SELECT person_id, reason FROM public.chat_members
        WHERE chat_id = ${rows[0]!.id}::uuid AND status = 'active'`);
      return members;
    });
    expect(channel.filter((m) => m.person_id === both.id)).toEqual([
      { person_id: both.id, reason: "group_tree" },
    ]);
    expect(channel.map((m) => m.person_id)).not.toContain(board.id);
  });

  it("lists the reached members to leaders only; the reached never see the list or roster", async () => {
    const club = await buildClub(s);
    const section = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const team = await s.groups.createGroup(club.ctx, {
      name: "P2012",
      kind: "team",
      parentGroupId: section.id,
    });
    const other = await s.groups.createGroup(club.ctx, {
      name: "P2013",
      kind: "team",
      parentGroupId: section.id,
    });
    const player = await member(club);
    await s.memberships.addToGroup(club.ctx, team.id, player.id);
    const otherPlayer = await member(club);
    await s.memberships.addToGroup(club.ctx, other.id, otherPlayer.id);
    const coach = await member(club);
    await s.memberships.addToGroup(club.ctx, team.id, coach.id, "head_coach");
    const leader = await member(club);
    await s.memberships.addToGroup(club.ctx, section.id, leader.id, "head_coach");

    const list = await api(leader.id, "GET", `/groups/${section.id}/reached-members?limit=2`);
    expect(list.statusCode, list.body).toBe(200);
    const first = list.json<ReachedMemberList>();
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const rest = await api(
      leader.id,
      "GET",
      `/groups/${section.id}/reached-members?limit=50&cursor=${first.nextCursor}`,
    );
    const all = [...first.items, ...rest.json<ReachedMemberList>().items];
    expect(all.map((i) => `${i.group.id}:${i.person.id}`).sort()).toEqual(
      [
        `${section.id}:${leader.id}`,
        `${team.id}:${player.id}`,
        `${team.id}:${coach.id}`,
        `${other.id}:${otherPlayer.id}`,
      ].sort(),
    );

    // The reached (a player, a coach of one team below) see neither the list nor the section's roster.
    for (const person of [player, coach]) {
      expect(
        (await api(person.id, "GET", `/groups/${section.id}/reached-members`)).statusCode,
      ).toBe(403);
      expect((await api(person.id, "GET", `/groups/${section.id}/members`)).statusCode).toBe(403);
    }
    // The coach leads only their own team; the section leader leads both.
    expect((await api(coach.id, "GET", `/groups/${other.id}/members`)).statusCode).toBe(403);
    expect((await api(leader.id, "GET", `/groups/${other.id}/members`)).statusCode).toBe(200);
    // Not for a team.
    expect(
      problem(await api(club.manager.id, "GET", `/groups/${team.id}/reached-members`)),
    ).toEqual([409, "not_for_group_kind"]);
  });
});

describe("collections", () => {
  it("has picks or a rule, previews without storing, and refuses invalid picks", async () => {
    const club = await buildClub(s);
    const a = await s.groups.createGroup(club.ctx, { name: "A", kind: "team" });
    const b = await s.groups.createGroup(club.ctx, { name: "B", kind: "team" });
    const collection = await s.groups.createGroup(club.ctx, { name: "C", kind: "collection" });
    const url = `/groups/${collection.id}/collection`;
    const preview = await api(club.manager.id, "PUT", url, {
      body: { groupIds: [a.id, b.id], preview: true },
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<CollectionResponse>()).toMatchObject({ saved: false });
    expect(preview.json<CollectionResponse>().groups.map((g) => g.name)).toEqual(["A", "B"]);
    const stored = await api(club.manager.id, "GET", url);
    expect(stored.json<CollectionResponse>()).toMatchObject({
      groupIds: [],
      rule: null,
      groups: [],
    });

    const saved = await api(club.manager.id, "PUT", url, { body: { groupIds: [a.id] } });
    expect(saved.json<CollectionResponse>()).toMatchObject({ saved: true, groupIds: [a.id] });
    // A rule replaces the picks.
    const rule = await api(club.manager.id, "PUT", url, { body: { rule: { kinds: ["team"] } } });
    expect(rule.json<CollectionResponse>()).toMatchObject({
      groupIds: null,
      rule: { kinds: ["team"] },
    });
    expect(rule.json<CollectionResponse>().groups.map((g) => g.name)).toEqual(["A", "B"]);

    const both = await api(club.manager.id, "PUT", url, {
      body: { groupIds: [a.id], rule: { kinds: ["team"] } },
    });
    expect(both.statusCode).toBe(400);
    const nested = await api(club.manager.id, "PUT", url, { body: { groupIds: [collection.id] } });
    expect(problem(nested)).toEqual([400, "collection_group_invalid"]);
    const other = await buildClub(s);
    const foreign = await s.groups.createGroup(other.ctx, { name: "X", kind: "team" });
    const cross = await api(club.manager.id, "PUT", url, { body: { groupIds: [foreign.id] } });
    expect(problem(cross)).toEqual([400, "collection_group_invalid"]);
    // Not a collection; another club's manager does not see it.
    expect(problem(await api(club.manager.id, "GET", `/groups/${a.id}/collection`))).toEqual([
      409,
      "not_for_group_kind",
    ]);
    expect((await api(other.manager.id, "GET", url)).statusCode).toBe(404);
  });

  it("lists a section's tree by level and name", async () => {
    const club = await buildClub(s);
    const section = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const team = await s.groups.createGroup(club.ctx, {
      name: "B-lag",
      kind: "team",
      parentGroupId: section.id,
    });
    await s.groups.createGroup(club.ctx, {
      name: "A-lag",
      kind: "team",
      parentGroupId: section.id,
    });
    await s.groups.createGroup(club.ctx, { name: "Blå", kind: "team", parentGroupId: team.id });
    const player = await member(club);
    await s.memberships.addToGroup(club.ctx, team.id, player.id);
    const page = await api(club.manager.id, "GET", `/groups/${section.id}/tree?limit=2`);
    expect(page.statusCode, page.body).toBe(200);
    const first = page.json<GroupTree>();
    expect(first.items.map((i) => [i.name, i.depth, i.memberCount])).toEqual([
      ["A-lag", 1, 0],
      ["B-lag", 1, 1],
    ]);
    const next = await api(
      club.manager.id,
      "GET",
      `/groups/${section.id}/tree?limit=2&cursor=${first.nextCursor}`,
    );
    expect(next.json<GroupTree>()).toMatchObject({
      items: [{ name: "Blå", depth: 2, parentGroupId: team.id }],
      nextCursor: null,
    });
  });
});

describe("the money summary", () => {
  it("is the sum of its groups' desks and cost centres", async () => {
    const club = await buildClub(s);
    await subscribeToFeatures(t, [club.id], ["finance", "payments", "accounting"]);
    const treasurer = await member(club);
    await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
    const year = new Date().getUTCFullYear();
    const enabled = await api(treasurer.id, "POST", `/clubs/${club.id}/accounting/enable`, {
      body: {
        template: "se.sports_club",
        fiscalYear: {
          startsOn: `${year}-01-01`,
          endsOn: `${year}-12-31`,
          currency: "SEK",
          method: "accrual",
        },
      },
      mfa: true,
    });
    expect(enabled.statusCode, enabled.body).toBe(201);
    const section = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    const teams = [];
    for (const name of ["P2012", "P2013"]) {
      teams.push(
        await s.groups.createGroup(club.ctx, { name, kind: "team", parentGroupId: section.id }),
      );
    }
    const today = localDate(new Date(), "Europe/Stockholm");
    const deskIds: string[] = [];
    for (const [i, team] of teams.entries()) {
      const desk = await api(treasurer.id, "POST", `/clubs/${club.id}/cash-desks`, {
        body: { groupId: team.id, holding: "own_account", openingBalanceMinor: 10_000 * (i + 1) },
        mfa: true,
      });
      expect(desk.statusCode, desk.body).toBe(201);
      deskIds.push(desk.json<{ id: string }>().id);
    }
    const categories = await api(treasurer.id, "GET", `/clubs/${club.id}/cash-desk-categories`);
    const items = categories.json<{ items: { id: string; packKey: string }[] }>().items;
    const kiosk = items.find((c) => c.packKey === "income.sales")!.id;
    const cups = items.find((c) => c.packKey === "cost.cups")!.id;
    for (const [i, deskId] of deskIds.entries()) {
      for (const body of [
        { kind: "deposit", amountMinor: 5_000 + i, categoryId: kiosk },
        { kind: "cost", amountMinor: 2_000 + i, categoryId: cups, text: "Cup" },
      ]) {
        const entry = await api(
          treasurer.id,
          "POST",
          `/clubs/${club.id}/cash-desks/${deskId}/entries`,
          {
            body: { date: today, text: "Kiosk", ...body },
            mfa: true,
          },
        );
        expect(entry.statusCode, entry.body).toBe(201);
      }
    }

    const res = await api(treasurer.id, "GET", `/groups/${section.id}/money-summary`);
    expect(res.statusCode, res.body).toBe(200);
    const summary = res.json<MoneySummary>();
    expect(summary.groups.map((g) => g.group.name)).toEqual(["Fotboll", "P2012", "P2013"]);
    const desks = summary.groups.flatMap((g) => (g.cashDesk ? [g.cashDesk] : []));
    expect(summary.totals.cashDesks).toEqual([
      { currency: "SEK", balanceMinor: desks.reduce((n, d) => n + d.balanceMinor, 0) },
    ]);
    expect(summary.totals.cashDesks[0]!.balanceMinor).toBe(10_000 + 20_000 + 5_001 + 5_000 - 4_001);
    const books = summary.groups.flatMap((g) => (g.books ? [g.books] : []));
    expect(summary.totals.books).toEqual({
      currency: "SEK",
      incomeMinor: books.reduce((n, b) => n + b.incomeMinor, 0),
      costMinor: books.reduce((n, b) => n + b.costMinor, 0),
    });
    expect(summary.totals.books).toMatchObject({ incomeMinor: 10_001, costMinor: 4_001 });

    // The section's cost centre totals the teams' lines (the report's filter takes the subtree).
    const sectionCentre = summary.groups.find((g) => g.group.id === section.id)?.books;
    expect(sectionCentre).toMatchObject({ incomeMinor: 0, costMinor: 0 });
    const report = await api(
      treasurer.id,
      "GET",
      `/clubs/${club.id}/accounting/reports/income-statement?fiscalYearId=${summary.fiscalYear!.id}&costCentreId=${sectionCentre!.costCentreId}`,
    );
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json<IncomeStatement>().resultMinor).toBe(10_001 - 4_001);

    // Not for a team; a coach of one team does not read the section's money.
    expect(
      problem(await api(treasurer.id, "GET", `/groups/${teams[0]!.id}/money-summary`)),
    ).toEqual([409, "not_for_group_kind"]);
    const coach = await member(club);
    await s.memberships.addToGroup(club.ctx, teams[0]!.id, coach.id, "head_coach");
    expect((await api(coach.id, "GET", `/groups/${section.id}/money-summary`)).statusCode).toBe(
      403,
    );
  });
});

describe("what I may do per group (GET /me/group-permissions)", () => {
  it("counts ownership and sections above, page by page, and never for an outsider", async () => {
    const club = await buildClub(s);
    const section = await s.groups.createGroup(club.ctx, { name: "Sektion", kind: "section" });
    const below = await s.groups.createGroup(club.ctx, {
      name: "Lag under",
      kind: "team",
      parentGroupId: section.id,
    });
    const other = await s.groups.createGroup(club.ctx, { name: "Annat lag", kind: "team" });
    const owner = await member(club);
    const plain = await member(club);
    await s.groups.addOwner(club.ctx, section.id, owner.id, "club_manager");
    const read = async (personId: string, query = "") => {
      const res = await api(personId, "GET", `/me/group-permissions?clubId=${club.id}${query}`);
      expect(res.statusCode).toBe(200);
      return res.json<{
        items: { groupId: string; name: string; permissions: string[] }[];
        nextCursor: string | null;
      }>();
    };
    const may = async (personId: string) =>
      Object.fromEntries(
        (await read(personId)).items.map((g) => [
          g.groupId,
          g.permissions.includes("group.activities.manage"),
        ]),
      );
    expect(await may(owner.id)).toMatchObject({
      [section.id]: true,
      [below.id]: true,
      [other.id]: false,
    });
    expect(await may(plain.id)).toMatchObject({ [section.id]: false, [below.id]: false });

    const first = await read(owner.id, "&limit=1");
    expect(first.items.map((g) => g.name)).toEqual(["Annat lag"]);
    const second = await read(owner.id, `&limit=1&cursor=${first.nextCursor}`);
    expect(second.items.map((g) => g.name)).toEqual(["Lag under"]);

    const outsider = await buildPerson(s);
    expect(
      (await api(outsider.id, "GET", `/me/group-permissions?clubId=${club.id}`)).statusCode,
    ).toBe(404);
  });
});
