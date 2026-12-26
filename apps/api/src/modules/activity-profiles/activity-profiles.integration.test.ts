// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles (P3.23, ADR 0073) through the HTTP API: which profile
// applies to a group and where it comes from, a club's own, kinds and
// details of activities, what a tool that is off does to a match, and the
// parts of a group.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Activity,
  type ActivityDetail,
  type ActivityProfile,
  type ActivityProfileList,
  type Attendance,
  type GroupDetail,
  type GroupMemberList,
  type GroupParts,
  type GroupProfile,
  type MatchDocumentation,
  type OwnProfileContent,
  type ResponseSummary,
  type SchedulePage,
  type Series,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { actor, buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const HOUR = 3_600_000;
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
  expect(res.json<{ detail?: string }>().detail).toContain(detail);
}

/** A section with a team in it. The club speaks Swedish. */
async function setting() {
  const club = await buildClub(s);
  const manager = await buildPerson(s);
  await s.memberships.addMember(club.ctx, manager.id);
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  const section = await s.groups.createGroup(club.ctx, { name: "Ungdom", kind: "section" });
  const team = await s.groups.createGroup(club.ctx, {
    name: "P2015",
    kind: "team",
    parentGroupId: section.id,
  });
  const join = async (
    fn: "member" | "head_coach",
    overrides = {},
  ): Promise<BuiltPerson & { membershipId: string }> => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(club.ctx, person.id);
    const { id } = await s.memberships.addToGroup(club.ctx, team.id, person.id, fn);
    return { ...person, membershipId: id };
  };
  const coach = await join("head_coach");
  const [anna, bo] = [await join("member"), await join("member")];
  const profile = () => ok<GroupProfile>(coach, "GET", `/groups/${team.id}/profile`);
  const choose = (groupId: string, reference: unknown) =>
    ok<GroupProfile>(manager, "PUT", `/groups/${groupId}/profile`, { profile: reference });
  const tool = (key: string, reference: unknown, enabled: boolean | null) =>
    ok<null>(manager, "PUT", `/clubs/${club.id}/tools/${key}`, { profile: reference, enabled });
  const from = new Date(Date.now() + HOUR).toISOString();
  const to = new Date(Date.now() + 2 * HOUR).toISOString();
  const activity = (body: Record<string, unknown>) =>
    ok<Activity>(coach, "POST", `/groups/${team.id}/activities`, {
      kind: "training",
      title: "Kväll",
      startsAt: from,
      endsAt: to,
      ...body,
    });
  return { club, manager, section, team, coach, anna, bo, join, profile, choose, tool, activity };
}

const BOULE: OwnProfileContent = {
  family: "sport",
  name: "Boule",
  sport: "Boule",
  words: { member: { key: null, one: "Kastare", many: "Kastare" }, leader: null, part: null },
  kinds: [{ key: "own_grillkvall", name: "Grillkväll", base: "other" }],
  fields: [
    { key: "own_bana", name: "Bana", on: "activity", type: "text", choices: [], readers: "group" },
    {
      key: "own_handikapp",
      name: "Handikapp",
      on: "member",
      type: "number",
      choices: [],
      readers: "leaders",
    },
    {
      key: "own_hand",
      name: "Kasthand",
      on: "member",
      type: "choice",
      choices: [
        { key: "own_h", name: "Höger" },
        { key: "own_v", name: "Vänster" },
      ],
      readers: "group",
    },
    { key: "own_plan", name: "Plan", on: "group", type: "text", choices: [], readers: "group" },
  ],
  tools: [],
};

describe("which profile applies", () => {
  it("a group's own, else that of the nearest group above it, else the club's, else the general one", async () => {
    const x = await setting();
    expect(await x.profile()).toMatchObject({ key: "general", source: "none", from: null });

    await ok(x.manager, "PUT", `/clubs/${x.club.id}/activity-profiles/default`, {
      profile: { key: "sport" },
    });
    expect(await x.profile()).toMatchObject({ key: "sport", source: "club", from: null });

    expect(await x.choose(x.section.id, { key: "floorball" })).toMatchObject({ source: "group" });
    expect(await x.profile()).toMatchObject({
      key: "floorball",
      source: "above",
      from: { id: x.section.id, name: "Ungdom" },
    });

    await x.choose(x.team.id, { key: "football" });
    expect(await x.profile()).toMatchObject({ key: "football", source: "group", from: null });
    // The name of the sport, in the club's language, is what grants and searches read.
    const detail = await ok<GroupDetail>(x.coach, "GET", `/groups/${x.team.id}`);
    expect(detail.sport).toBe("Fotboll");
    expect(detail.profile?.words.member?.key).toBe("player");

    // The free text of older apps is accepted and changes nothing.
    const typed = await ok<{ sport: string }>(x.manager, "PATCH", `/groups/${x.team.id}`, {
      sport: "Curling",
    });
    expect(typed.sport).toBe("Fotboll");

    expect(await x.choose(x.team.id, null)).toMatchObject({ key: "floorball", source: "above" });
    const list = await ok<ActivityProfileList>(
      x.coach,
      "GET",
      `/clubs/${x.club.id}/activity-profiles`,
    );
    expect(list).toMatchObject({ canManage: false, defaultProfile: { key: "sport" } });
  });

  it("a club's own profile: only of that club, once by name, and archived it stays with its groups", async () => {
    const x = await setting();
    const base = `/clubs/${x.club.id}/activity-profiles`;
    const boule = await ok<ActivityProfile>(x.manager, "POST", base, { content: BOULE });
    await refused(409, "activity_profile_name_taken", x.manager, "POST", base, {
      content: { ...BOULE, name: "boule " },
    });
    // A key that could be taken for a shipped one's.
    expect(
      (
        await call(x.manager, "POST", base, {
          content: { ...BOULE, name: "Annat", kinds: [{ key: "cup", name: "Cup", base: "other" }] },
        })
      ).statusCode,
    ).toBe(400);
    expect((await call(x.coach, "POST", base, { content: BOULE })).statusCode).toBe(403);

    const other = await setting();
    await refused(
      400,
      "activity_profile_unknown",
      other.manager,
      "PUT",
      `/groups/${other.team.id}/profile`,
      { profile: { id: boule.id } },
    );

    await x.choose(x.team.id, { id: boule.id });
    await ok(x.manager, "PATCH", `${base}/${boule.id}`, { archived: true });
    expect(await x.profile()).toMatchObject({ id: boule.id, name: "Boule" });
    await refused(
      400,
      "activity_profile_unknown",
      x.manager,
      "PUT",
      `/groups/${x.section.id}/profile`,
      { profile: { id: boule.id } },
    );
  });
});

describe("kinds and details of an activity", () => {
  it("a kind has its base and its name, also where a client does not know profiles, and keeps it afterwards", async () => {
    const x = await setting();
    await x.choose(x.team.id, { key: "football" });
    const match = await x.activity({ kind: "training", profileKind: "friendly_match" });
    expect(match).toMatchObject({
      kind: "match",
      kindLabel: "Träningsmatch",
      profileKind: "friendly_match",
    });
    const page = await ok<SchedulePage>(
      x.anna,
      "GET",
      `/me/schedule?from=${new Date().toISOString()}&to=${new Date(Date.now() + 24 * HOUR).toISOString()}`,
    );
    expect(page.items[0]).toMatchObject({
      kindLabel: "Träningsmatch",
      profileKind: "friendly_match",
    });
    const url = `/activities/${match.id}`;
    // An older app sends back what it got.
    expect(
      await ok<Activity>(x.coach, "PATCH", url, { kind: "match", title: "Borta" }),
    ).toMatchObject({ profileKind: "friendly_match", kindLabel: "Träningsmatch" });
    // The group is something else now; the past is as it was.
    await x.choose(x.team.id, { key: "general" });
    expect(await ok<ActivityDetail>(x.coach, "GET", url)).toMatchObject({
      kindLabel: "Träningsmatch",
    });
    await refused(400, "profile_kind_unknown", x.coach, "PATCH", url, { profileKind: "cup" });
    expect(await ok<Activity>(x.coach, "PATCH", url, { kind: "training" })).toMatchObject({
      kind: "training",
      kindLabel: null,
      profileKind: null,
    });
  });

  it("a series gives its kind to every session", async () => {
    const x = await setting();
    await x.choose(x.team.id, { key: "football" });
    const day = (n: number) => new Date(Date.now() + n * 24 * HOUR).toISOString().slice(0, 10);
    const { series } = await ok<{ series: Series }>(
      x.coach,
      "POST",
      `/groups/${x.team.id}/activity-series`,
      {
        kind: "training",
        profileKind: "cup",
        title: "Cuphelg",
        startsOn: day(1),
        endsOn: day(15),
        slots: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          startTime: "18:00",
          durationMinutes: 60,
        })),
      },
    );
    expect(series).toMatchObject({ kind: "other", kindLabel: "Cup", profileKind: "cup" });
    const kinds = async () =>
      (
        await t.query<{ k: string }>(
          "admin",
          `SELECT DISTINCT concat_ws('/', a.kind, a.kind_label, a.profile_kind, e.profile_kind) AS k
           FROM activities a JOIN schedule_entries e ON e.activity_id = a.id WHERE a.series_id = $1`,
          [series.id],
        )
      ).rows.map((r) => r.k);
    expect(await kinds()).toEqual(["other/Cup/cup/cup"]);
    await ok(x.coach, "PATCH", `/activity-series/${series.id}`, {
      profileKind: "training_camp",
      from: day(1),
    });
    expect(await kinds()).toEqual(["other/Träningsläger/training_camp/training_camp"]);
  });

  it("details about the activity, the group and a member: checked, and for those who may read them", async () => {
    const x = await setting();
    const boule = await ok<ActivityProfile>(
      x.manager,
      "POST",
      `/clubs/${x.club.id}/activity-profiles`,
      { content: BOULE },
    );
    await x.choose(x.team.id, { id: boule.id });

    const evening = await x.activity({ profileKind: "own_grillkvall", fields: { own_bana: "3" } });
    expect(evening).toMatchObject({ kind: "other", kindLabel: "Grillkväll" });
    const detail = await ok<ActivityDetail>(x.anna, "GET", `/activities/${evening.id}`);
    expect(detail.fields).toEqual([{ field: BOULE.fields[0], value: "3" }]);
    await refused(400, "profile_field_invalid", x.coach, "PATCH", `/activities/${evening.id}`, {
      fields: { own_bana: 3 },
    });

    await ok(x.manager, "PATCH", `/groups/${x.team.id}`, { fields: { own_plan: "Västra" } });
    expect((await ok<GroupDetail>(x.anna, "GET", `/groups/${x.team.id}`)).fieldValues).toEqual({
      own_plan: "Västra",
    });

    const fields = `/groups/${x.team.id}/memberships/${x.anna.membershipId}/fields`;
    await ok(x.manager, "PUT", fields, { fields: { own_handikapp: 12, own_hand: "own_v" } });
    await refused(400, "profile_field_invalid", x.manager, "PUT", fields, {
      fields: { own_hand: "own_x" },
    });
    expect((await call(x.anna, "PUT", fields, { fields: {} })).statusCode).toBe(403);
    const valuesFor = async (reader: { id: string }) =>
      (await ok<GroupMemberList>(reader, "GET", `/groups/${x.team.id}/members`)).items.find(
        (m) => m.person.id === x.anna.id,
      )?.fieldValues;
    expect(await valuesFor(x.coach)).toEqual({ own_handikapp: 12, own_hand: "own_v" });
    expect(await valuesFor(x.bo)).toEqual({ own_hand: "own_v" });

    // Erasing the person takes the details with them, from the history too.
    await t.query("admin", "SELECT privacy.erase_person($1, 'test')", [x.anna.id]);
    const left = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name = 'public.group_memberships' AND record_id = $1
         AND (old_values::text LIKE '%own_v%' OR new_values::text LIKE '%own_v%')`,
      [x.anna.membershipId],
    );
    expect(left.rows[0]!.n).toBe(0);
  });
});

describe("tools", () => {
  it("off for one profile and on for another; the club's settings say the same as the rule for all", async () => {
    const x = await setting();
    await x.choose(x.team.id, { key: "football" });
    const match = await x.activity({ kind: "match" });
    const tools = async () =>
      (await ok<MatchDocumentation>(x.coach, "GET", `/activities/${match.id}/match`)).tools;
    expect(await tools()).toContain("playing_time");

    await x.tool("playing_time", { key: "football" }, false);
    expect(await tools()).not.toContain("playing_time");
    expect((await x.profile()).tools).toEqual(["score", "notes", "training_plans"]);
    expect((await call(x.coach, "GET", `/groups/${x.team.id}/playing-time`)).statusCode).toBe(403);
    await x.choose(x.team.id, { key: "floorball" });
    expect(await tools()).toContain("playing_time");

    // For every profile: the settings page's switch and this are one thing.
    const clubSays = async () =>
      (
        await t.query<{ match_notes: boolean }>(
          "admin",
          "SELECT match_notes FROM clubs WHERE id = $1",
          [x.club.id],
        )
      ).rows[0]!.match_notes;
    await x.tool("notes", null, false);
    expect(await clubSays()).toBe(false);
    expect(await tools()).not.toContain("notes");
    await s.clubs.updateSettings(x.club.ctx, { matchNotes: true });
    expect(await tools()).toContain("notes");
    await x.tool("notes", null, false);
    await x.tool("notes", null, null);
    expect(await clubSays()).toBe(true);
    // The profile decides over the rule for all.
    await x.tool("score", null, false);
    await x.tool("score", { key: "floorball" }, true);
    expect(await tools()).toContain("score");
  });
});

describe("parts of a group", () => {
  it("divides the members; answers and attendance follow, and those one may not see are only counted", async () => {
    const x = await setting();
    const hidden = await x.join("member", { protectedIdentity: true });
    const url = `/groups/${x.team.id}/parts`;
    await s.groupParts.put(x.club.ctx, x.team.id, {
      parts: [{ name: "Röda", membershipIds: [x.anna.membershipId, hidden.membershipId] }],
    });
    const seen = await ok<GroupParts>(x.bo, "GET", url);
    expect(seen.parts[0]).toMatchObject({ name: "Röda", count: 2 });
    expect(seen.parts[0]!.members.map((m) => m.person.id)).toEqual([x.anna.id]);
    expect(seen.others.map((m) => m.person.id).sort()).toEqual([x.bo.id, x.coach.id].sort());
    expect(seen.canManage).toBe(false);

    const red = seen.parts[0]!.id;
    // Bo is put in a new part, first. Those not mentioned stay where they are.
    const divided = await ok<GroupParts>(x.manager, "PUT", url, {
      parts: [
        { name: "Blå", membershipIds: [x.bo.membershipId] },
        { id: red, name: "Röda laget", membershipIds: [] },
      ],
    });
    expect(divided.parts.map((p) => [p.name, p.count])).toEqual([
      ["Blå", 1],
      ["Röda laget", 2],
    ]);
    const other = await setting();
    await refused(400, "group_part_unknown", x.manager, "PUT", url, {
      parts: [{ id: red, name: "Röda", membershipIds: [other.anna.membershipId] }],
    });
    expect((await call(x.anna, "PUT", url, { parts: [] })).statusCode).toBe(403);

    const training = await x.activity({ responseMode: "optional" });
    await s.attendance.respond({ ...x.club.ctx, ...actor(x.bo.id) }, training.id, x.bo.id, {
      status: "attending",
    });
    const summary = await ok<ResponseSummary>(
      x.coach,
      "GET",
      `/activities/${training.id}/responses/summary`,
    );
    expect(summary.parts?.map((p) => [p.name, p.attending, p.notAnswered])).toEqual([
      ["Blå", 1, 0],
      ["Röda laget", 0, 2],
    ]);
    const list = await ok<Attendance>(x.coach, "GET", `/activities/${training.id}/attendance`);
    expect(list.parts?.map((p) => p.name)).toEqual(["Blå", "Röda laget"]);
    expect(list.participants.find((p) => p.person.id === x.anna.id)?.partId).toBe(red);

    // Out of the group, out of the part.
    await s.memberships.endMembershipInGroup(x.club.ctx, x.team.id, x.anna.membershipId);
    expect((await ok<GroupParts>(x.manager, "GET", url)).parts[1]!.count).toBe(1);
  });
});
