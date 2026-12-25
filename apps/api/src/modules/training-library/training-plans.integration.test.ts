// SPDX-License-Identifier: AGPL-3.0-only
// Training plans (P3.13 part B) through the HTTP API: an activity's own plan
// or its series', no change until a leader says so, "this and following" and
// who sees them.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Activity,
  type ActivityDetail,
  type ActivityTrainingPlans,
  type GroupCalendar,
  localDate,
  type SeriesChangeResult,
  type SeriesTrainingPlans,
  type TrainingItem,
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

type Person = { id: string };
async function call(
  person: Person,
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
const day = (offset: number) =>
  localDate(new Date(Date.now() + offset * 86_400_000), "Europe/Stockholm");
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;

/** A team with two leaders and a player, a weekly series from tomorrow and a library. */
async function setting() {
  const club = await buildClub(s);
  const manager = await buildPerson(s);
  await s.memberships.addMember(club.ctx, manager.id);
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  const team = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (groupId: string, fn: "member" | "head_coach" | "assistant_coach") => {
    const p = await buildPerson(s);
    await s.memberships.addMember(club.ctx, p.id);
    await s.memberships.addToGroup(club.ctx, groupId, p.id, fn);
    return p;
  };
  const [coach, colleague, player] = [
    await join(team.id, "head_coach"),
    await join(team.id, "assistant_coach"),
    await join(team.id, "member"),
  ];
  const { series } = await ok<SeriesChangeResult>(
    coach,
    "POST",
    `/groups/${team.id}/activity-series`,
    {
      kind: "training",
      title: "Träning",
      startsOn: day(1),
      endsOn: day(60),
      slots: [{ weekday: weekday(day(1)), startTime: "17:00", durationMinutes: 90 }],
    },
  );
  const sessions = async () => {
    const { items } = await ok<GroupCalendar>(
      coach,
      "GET",
      `/groups/${team.id}/activities?from=${day(0)}T00:00:00Z&to=${day(70)}T00:00:00Z`,
    );
    return items.filter((a) => a.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  };
  const items = `/clubs/${club.id}/training-items`;
  const write = (title: string, more: object = {}, by: Person = coach) =>
    ok<TrainingItem>(by, "POST", items, {
      kind: "exercise",
      language: "sv",
      minutes: 15,
      title,
      ...more,
    });
  const save = (item: TrainingItem, title: string) =>
    ok<TrainingItem>(coach, "PUT", `${items}/${item.id}`, {
      ...item.version.content,
      title,
      pictures: [],
      blocks: item.version.blocks.map((b) => ({
        minutes: b.minutes,
        text: b.text,
        exerciseVersionId: b.exercise?.versionId ?? null,
      })),
      ifVersion: item.versionId,
    });
  const plan = (activityId: string, by: Person = coach) =>
    ok<ActivityTrainingPlans>(by, "GET", `/activities/${activityId}/training-plans`);
  const setSeries = (fromDate: string, chosen: { versionId: string; note?: string }[] | null) =>
    ok<SeriesTrainingPlans>(coach, "PUT", `/activity-series/${series.id}/training-plans`, {
      fromDate,
      items: chosen,
    });
  const titles = async (activityId: string) =>
    (await plan(activityId)).items.map((i) => i.version.content.title);
  return {
    club,
    manager,
    team,
    coach,
    colleague,
    player,
    join,
    series,
    sessions,
    items,
    write,
    save,
    plan,
    setSeries,
    titles,
  };
}

describe("a series' plan", () => {
  it("is read by every session from its date until the next, and changes only when a leader says so", async () => {
    const x = await setting();
    const exercise = await x.write("Fingerslag");
    const session = await x.write("Tisdag", {
      kind: "session",
      minutes: 90,
      blocks: [{ minutes: 15, exerciseVersionId: exercise.versionId }],
    });
    const list = await x.sessions();
    await x.setSeries(day(1), [{ versionId: session.versionId, note: "Ta med västar" }]);
    // The author's drafts are shown: the team's other leaders read them here.
    const read = await ok<TrainingItem>(x.colleague, "GET", `${x.items}/${exercise.id}`);
    expect(read.status).toBe("club");
    const first = await x.plan(list[0]!.id, x.colleague);
    expect(first).toMatchObject({
      source: "series",
      seriesHasPlan: true,
      items: [
        {
          note: "Ta med västar",
          newerVersionId: null,
          version: {
            content: { title: "Tisdag" },
            blocks: [{ exercise: { itemId: exercise.id } }],
          },
        },
      ],
    });

    // A saved item changes no plan; the newer version is offered.
    const saved = await x.save(session, "Tisdag 2");
    const kept = await x.plan(list[0]!.id);
    expect(kept.items[0]).toMatchObject({
      newerVersionId: saved.versionId,
      version: { content: { title: "Tisdag" } },
    });
    // From the third session on another plan; nothing from the fifth.
    const third = localDate(new Date(list[2]!.startsAt), "Europe/Stockholm");
    const fifth = localDate(new Date(list[4]!.startsAt), "Europe/Stockholm");
    await x.setSeries(third, [{ versionId: saved.versionId }, { versionId: exercise.versionId }]);
    const { periods } = await x.setSeries(fifth, []);
    expect(periods.map((p) => [p.fromDate, p.items.map((i) => i.title)])).toEqual([
      [day(1), ["Tisdag"]],
      [third, ["Tisdag 2", "Fingerslag"]],
      [fifth, []],
    ]);
    expect(await x.titles(list[1]!.id)).toEqual(["Tisdag"]);
    expect(await x.titles(list[3]!.id)).toEqual(["Tisdag 2", "Fingerslag"]);
    expect(await x.plan(list[4]!.id)).toEqual({ source: null, seriesHasPlan: false, items: [] });
    // The change is taken back.
    await x.setSeries(third, null);
    expect(await x.titles(list[3]!.id)).toEqual(["Tisdag"]);
    await refused(
      409,
      "series_change_in_past",
      x.coach,
      "PUT",
      `/activity-series/${x.series.id}/training-plans`,
      { fromDate: day(-1), items: [] },
    );
  });

  it("stays on both series after this and following", async () => {
    const x = await setting();
    const [a, b, c] = [await x.write("A"), await x.write("B"), await x.write("C")];
    const list = await x.sessions();
    const on = (i: number) => localDate(new Date(list[i]!.startsAt), "Europe/Stockholm");
    await x.setSeries(on(0), [{ versionId: a.versionId, note: "x" }, { versionId: b.versionId }]);
    await x.setSeries(on(5), [{ versionId: c.versionId }]);
    const split = await ok<SeriesChangeResult>(
      x.coach,
      "POST",
      `/activity-series/${x.series.id}/split`,
      { activityId: list[3]!.id, title: "Träning, ny tid" },
    );
    expect(split.series.id).not.toBe(x.series.id);
    const plansOf = async (id: string) =>
      (
        await ok<SeriesTrainingPlans>(x.coach, "GET", `/activity-series/${id}/training-plans`)
      ).periods.map((p) => [p.fromDate, p.items.map((i) => i.title)]);
    expect(await plansOf(x.series.id)).toEqual([[on(0), ["A", "B"]]]);
    expect(await plansOf(split.series.id)).toEqual([
      [on(3), ["A", "B"]],
      [on(5), ["C"]],
    ]);
    const after = await x.sessions();
    expect(await Promise.all(after.slice(0, 6).map((sn) => x.titles(sn.id)))).toEqual([
      ["A", "B"],
      ["A", "B"],
      ["A", "B"],
      ["A", "B"],
      ["A", "B"],
      ["C"],
    ]);
    // Each goes its own way from here.
    await ok(x.coach, "PUT", `/activity-series/${split.series.id}/training-plans`, {
      fromDate: on(3),
      items: [{ versionId: c.versionId }],
    });
    expect(await x.titles(after[2]!.id)).toEqual(["A", "B"]);
    expect(await x.titles(after[3]!.id)).toEqual(["C"]);
  });
});

describe("an activity's own plan", () => {
  it("replaces its series', also with none this time, until the series' is used again", async () => {
    const x = await setting();
    const [a, b] = [await x.write("A"), await x.write("B")];
    const list = await x.sessions();
    const url = `/activities/${list[0]!.id}/training-plans`;
    await x.setSeries(day(1), [{ versionId: a.versionId }]);
    const own = await ok<ActivityTrainingPlans>(x.coach, "PUT", url, {
      items: [{ versionId: b.versionId, note: "Bara i dag" }, { versionId: a.versionId }],
    });
    expect(own).toMatchObject({ source: "activity", seriesHasPlan: true });
    expect(own.items.map((i) => i.version.content.title)).toEqual(["B", "A"]);
    expect(await x.titles(list[1]!.id)).toEqual(["A"]);
    expect(await ok(x.coach, "PUT", url, { items: [] })).toEqual({
      source: "activity",
      seriesHasPlan: true,
      items: [],
    });
    expect(await ok(x.coach, "PUT", url, { items: null })).toMatchObject({ source: "series" });

    // Archived: what has it keeps it, and may still be ordered; nothing new gets it.
    await ok(x.coach, "PUT", url, { items: [{ versionId: b.versionId }] });
    await ok(x.coach, "DELETE", `${x.items}/${b.id}`);
    await ok(x.coach, "PUT", url, { items: [{ versionId: b.versionId, note: "Kvar" }] });
    await refused(
      400,
      "training_plan_unknown",
      x.coach,
      "PUT",
      `/activities/${list[1]!.id}/training-plans`,
      { items: [{ versionId: b.versionId }] },
    );
    // Deleted with the activity.
    await ok(x.coach, "DELETE", `/activities/${list[0]!.id}`);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM activity_training_plans WHERE activity_id = $1",
      [list[0]!.id],
    );
    expect(rows).toEqual([]);
    // Who changed it is in the log, without the titles.
    const log = await t.query<{ n: string }>(
      "admin",
      `SELECT count(*) AS n FROM audit.events WHERE action = 'activity.training_plans.changed' AND resource_id = $1`,
      [list[0]!.id],
    );
    expect(Number(log.rows[0]!.n)).toBe(5);
  });

  it("is for the leaders of its groups: nobody else sees a word of it", async () => {
    const x = await setting();
    const mine = await x.write("Hemlig övning");
    const other = await x.write("Kollegans", {}, x.colleague);
    const [activity] = await x.sessions();
    const url = `/activities/${activity!.id}/training-plans`;
    // Another's draft cannot be chosen, nor another club's item.
    await refused(400, "training_plan_unknown", x.coach, "PUT", url, {
      items: [{ versionId: other.versionId }],
    });
    const elsewhere = await setting();
    const theirs = await elsewhere.write("Deras");
    await refused(400, "training_plan_unknown", x.coach, "PUT", url, {
      items: [{ versionId: theirs.versionId }],
    });
    await x.setSeries(day(1), [{ versionId: mine.versionId }]);

    expect((await call(x.player, "GET", url)).statusCode).toBe(403);
    expect(
      (await call(x.player, "GET", `/activity-series/${x.series.id}/training-plans`)).statusCode,
    ).toBe(403);
    expect((await call(elsewhere.coach, "GET", url)).statusCode).toBe(404);
    const seen = await ok<ActivityDetail>(x.player, "GET", `/activities/${activity!.id}`);
    expect(seen.canPlan).toBe(false);
    expect(
      (await ok<ActivityDetail>(x.colleague, "GET", `/activities/${activity!.id}`)).canPlan,
    ).toBe(true);
    const range = `from=${day(0)}T00:00:00Z&to=${day(30)}T00:00:00Z`;
    for (const place of [
      `/activities/${activity!.id}`,
      `/activity-series/${x.series.id}`,
      `/me/schedule?${range}`,
      `/groups/${x.team.id}/activities?${range}`,
    ]) {
      expect((await call(x.player, "GET", place)).body).not.toContain("Hemlig");
    }
    // Nothing in what notices and calendar feeds are made from either.
    const { rows } = await t.query<{ payload: string }>(
      "admin",
      "SELECT payload::text AS payload FROM outbox.events WHERE club_id = $1",
      [x.club.id],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((r) => r.payload).join()).not.toContain("Hemlig");
  });

  it("of a joint activity is read and chosen by the leaders of each group", async () => {
    const x = await setting();
    const second = await s.groups.createGroup(x.club.ctx, { name: "F2016", kind: "team" });
    const guest = await x.join(second.id, "head_coach");
    const joint = await ok<Activity>(x.manager, "POST", `/groups/${x.team.id}/activities`, {
      kind: "training",
      title: "Gemensam",
      groupIds: [second.id],
      startsAt: `${day(3)}T17:00:00Z`,
      endsAt: `${day(3)}T18:00:00Z`,
    });
    const own = await x.write("Gästens", {}, guest);
    const url = `/activities/${joint.id}/training-plans`;
    expect(await ok<ActivityDetail>(guest, "GET", `/activities/${joint.id}`)).toMatchObject({
      canManage: false,
      canPlan: true,
    });
    await ok(guest, "PUT", url, { items: [{ versionId: own.versionId }] });
    expect(await x.titles(joint.id)).toEqual(["Gästens"]);
  });

  it("needs the tool, but what was chosen can be read and taken away without it", async () => {
    const x = await setting();
    const item = await x.write("A");
    const [activity] = await x.sessions();
    const url = `/activities/${activity!.id}/training-plans`;
    await ok(x.coach, "PUT", url, { items: [{ versionId: item.versionId }] });
    await ok(x.manager, "PUT", `/clubs/${x.club.id}/tools/training_plans`, {
      profile: null,
      enabled: false,
    });
    expect(await x.titles(activity!.id)).toEqual(["A"]);
    await refused(409, "training_plans_off", x.coach, "PUT", url, {
      items: [{ versionId: item.versionId }],
    });
    expect(
      await ok(x.coach, "GET", `/activity-series/${x.series.id}/training-plans`),
    ).toMatchObject({ offered: false });
    await ok(x.coach, "PUT", url, { items: [] });
    expect(await x.titles(activity!.id)).toEqual([]);
  });
});
