// SPDX-License-Identifier: AGPL-3.0-only
// Short forms (P3.33 part D): "Done" in attendance tells the parents of the
// children who were expected and did not come, once; how many a cancellation
// is told to; the kind a new activity starts with. Needs the local services.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { ActivityCancellation, Attendance, AttendanceDone } from "@laganda/shared";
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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

async function api<T>(
  personId: string,
  method: "GET" | "POST" | "PUT",
  url: string,
  body?: unknown,
): Promise<{ status: number; detail?: string | undefined; body: T }> {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId)}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
  const json = res.json<T & { detail?: string }>();
  return { status: res.statusCode, detail: json?.detail, body: json };
}

interface Team {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
}

/** A club that tells parents, with a team: a coach, and a child with a parent. */
async function team(on = true): Promise<Team> {
  const club = await buildClub(s);
  if (on) await s.clubs.updateSettings(club.ctx, { absenceNotices: true });
  const group = await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" });
  const coach = await buildPerson(s);
  await s.memberships.addMember(club.ctx, coach.id);
  await s.memberships.addToGroup(club.ctx, group.id, coach.id, "head_coach");
  const x = { club, groupId: group.id, coach };
  return { ...x, ...(await childOf(x)) };
}

async function childOf(
  x: Pick<Team, "club" | "groupId">,
  parent?: BuiltPerson,
): Promise<{ parent: BuiltPerson; child: { id: string } }> {
  const guardian = parent ?? (await buildPerson(s));
  const { child } = await s.guardianships.addChild(actor(guardian.id), {
    givenName: "Liv",
    familyName: guardian.familyName,
    birthDate: "2016-05-01",
  });
  await join(x, child.id);
  return { parent: guardian, child };
}

async function join(x: Pick<Team, "club" | "groupId">, personId: string): Promise<void> {
  await s.memberships.addMember(x.club.ctx, personId);
  await s.memberships.addToGroup(x.club.ctx, x.groupId, personId);
}

/** By default going on now, and asking for answers; everyone was in the group before it. */
async function activity(x: Team, body: Record<string, unknown> = {}): Promise<string> {
  await t.query(
    "admin",
    "UPDATE group_memberships SET valid_from = now() - interval '120 days' WHERE group_id = $1",
    [x.groupId],
  );
  const res = await api<{ id: string }>(x.coach.id, "POST", `/groups/${x.groupId}/activities`, {
    kind: "match",
    title: "Match",
    startsAt: at(-HOUR / 2),
    endsAt: at(HOUR),
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body.id;
}

const mark = async (x: Team, id: string, marks: Record<string, string>) => {
  const res = await api(x.coach.id, "PUT", `/activities/${id}/attendance`, {
    marks: Object.entries(marks).map(([personId, status]) => ({ personId, status })),
  });
  expect(res.status, res.detail).toBe(200);
};
const answer = async (by: string, id: string, personId: string, status: string) => {
  const res = await api(by, "PUT", `/activities/${id}/responses/${personId}`, { status });
  expect(res.status, res.detail).toBe(200);
};
const sheet = async (x: Team, id: string) =>
  (await api<Attendance>(x.coach.id, "GET", `/activities/${id}/attendance`)).body.absenceNotices;
const done = (x: Team, id: string, by = x.coach.id) =>
  api<AttendanceDone>(by, "POST", `/activities/${id}/attendance/done`);
/** What was published, in order. */
async function told(id: string): Promise<{ absent: string[]; arrived: string[] }[]> {
  const { rows } = await t.query<{ payload: { absent: string[]; arrived: string[] } }>(
    "admin",
    "SELECT payload FROM outbox.events WHERE type = 'attendance.done' AND payload->>'activityId' = $1 ORDER BY id",
    [id],
  );
  return rows.map(({ payload }) => ({ absent: payload.absent, arrived: payload.arrived }));
}

describe("Done in attendance", () => {
  it("tells the parents of a child who did not come, only then and only once", async () => {
    const x = await team();
    const id = await activity(x);
    await mark(x, id, { [x.child.id]: "absent" });
    expect(await told(id)).toEqual([]);
    expect(await sheet(x, id)).toEqual({
      open: true,
      toTell: 1,
      toCorrect: 0,
      told: 0,
      notReached: [],
    });

    const first = await done(x, id);
    expect(first.status, first.detail).toBe(200);
    expect(first.body).toMatchObject({ told: 1, arrived: 0 });
    expect(first.body.attendance.absenceNotices).toMatchObject({ toTell: 0, told: 1 });
    expect((await done(x, id)).body).toMatchObject({ told: 0, arrived: 0 });
    expect(await told(id)).toEqual([{ absent: [x.child.id], arrived: [] }]);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM audit.events WHERE action = 'attendance.guardians_told' AND resource_id = $1",
      [id],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("tells that the child came after all when the mark is corrected, and again if not", async () => {
    const x = await team();
    const id = await activity(x);
    await mark(x, id, { [x.child.id]: "absent" });
    await done(x, id);
    await mark(x, id, { [x.child.id]: "present" });
    expect(await sheet(x, id)).toMatchObject({ toTell: 0, toCorrect: 1, told: 0 });
    expect((await done(x, id)).body).toMatchObject({ told: 0, arrived: 1 });
    expect((await done(x, id)).body).toMatchObject({ told: 0, arrived: 0 });
    // Excused after having been told: nothing more to say.
    await mark(x, id, { [x.child.id]: "absent" });
    await done(x, id);
    await mark(x, id, { [x.child.id]: "excused" });
    expect((await done(x, id)).body).toMatchObject({ told: 0, arrived: 0 });
    expect(await told(id)).toEqual([
      { absent: [x.child.id], arrived: [] },
      { absent: [], arrived: [x.child.id] },
      { absent: [x.child.id], arrived: [] },
    ]);
  });

  it("only about those expected: yes, or asked and not no; never excused or unmarked", async () => {
    const x = await team();
    const [no, excused, unmarked] = [await childOf(x), await childOf(x), await childOf(x)];
    const id = await activity(x);
    await answer(no.parent.id, id, no.child.id, "not_attending");
    await mark(x, id, {
      [x.child.id]: "absent",
      [no.child.id]: "absent",
      [excused.child.id]: "excused",
    });
    await done(x, id);
    expect(await told(id)).toEqual([{ absent: [x.child.id], arrived: [] }]);
    expect(unmarked.child.id).toBeTruthy();

    // Nobody was asked: only who answered yes.
    const training = await activity(x, { kind: "training", title: "Training" });
    await answer(excused.parent.id, training, excused.child.id, "attending");
    await mark(x, training, { [x.child.id]: "absent", [excused.child.id]: "absent" });
    await done(x, training);
    expect(await told(training)).toEqual([{ absent: [excused.child.id], arrived: [] }]);
  });

  it("never about someone of age, a guest, or when only the presser would hear", async () => {
    const x = await team();
    const adult = await buildPerson(s, { birthDate: "1999-01-01" });
    await join(x, adult.id);
    const own = await childOf(x, x.coach);
    // A child whose guardian may not read messages, and one without any: the leader calls.
    const alone = await buildPerson(s, { birthDate: "2012-05-01" });
    await join(x, alone.id);
    const silent = await childOf(x);
    await t.query(
      "admin",
      "UPDATE guardianships SET rights = '{act_on_behalf,view_schedule}' WHERE ward_person_id = $1",
      [silent.child.id],
    );
    const id = await activity(x);
    const guest = await buildPerson(s, { birthDate: "2014-05-01" });
    await s.memberships.addMember(x.club.ctx, guest.id);
    await mark(
      x,
      id,
      Object.fromEntries(
        [adult.id, own.child.id, alone.id, silent.child.id, guest.id].map((p) => [p, "absent"]),
      ),
    );
    const before = await sheet(x, id);
    expect(before).toMatchObject({ toTell: 0 });
    expect([...before!.notReached].sort()).toEqual([alone.id, silent.child.id].sort());
    expect((await done(x, id)).body).toMatchObject({ told: 0 });
    expect(await told(id)).toEqual([]);
  });

  it("is refused where the club has not turned it on, and says nothing on the sheet", async () => {
    const x = await team(false);
    const id = await activity(x);
    await mark(x, id, { [x.child.id]: "absent" });
    expect(await sheet(x, id)).toBeUndefined();
    expect(await done(x, id)).toMatchObject({ status: 409, detail: "absence_notices_off" });
  });

  it("is open from the start until a day after the end", async () => {
    const x = await team();
    const soon = await activity(x, { startsAt: at(HOUR / 2), endsAt: at(HOUR) });
    await mark(x, soon, { [x.child.id]: "absent" });
    expect(await sheet(x, soon)).toMatchObject({ open: false, toTell: 0 });
    expect(await done(x, soon)).toMatchObject({ status: 409, detail: "absence_notices_closed" });
    const old = await activity(x, { startsAt: at(-2 * DAY), endsAt: at(-DAY - HOUR) });
    await mark(x, old, { [x.child.id]: "absent" });
    expect(await done(x, old)).toMatchObject({ detail: "absence_notices_closed" });
    expect(await done(x, old, x.parent.id)).toMatchObject({ status: 403 });
  });
});

describe("cancelling", () => {
  it("says how many people are told, each once", async () => {
    const x = await team();
    // A second child of the same parent; an adult with an account of their own.
    await childOf(x, x.parent);
    const adult = await buildPerson(s, { birthDate: "1999-01-01" });
    await join(x, adult.id);
    const read = async (id: string) =>
      (await api<ActivityCancellation>(x.coach.id, "GET", `/activities/${id}/cancellation`)).body;
    const next = await activity(x, { startsAt: at(DAY), endsAt: at(DAY + HOUR) });
    expect(await read(next)).toEqual({ recipients: 2, untold: null });
    const started = await activity(x);
    expect(await read(started)).toEqual({ recipients: 0, untold: "started" });
    const far = await activity(x, { startsAt: at(20 * DAY), endsAt: at(20 * DAY + HOUR) });
    expect(await read(far)).toEqual({ recipients: 0, untold: "far_ahead" });
  });
});

describe("a new activity", () => {
  it("starts with the kind the group added last by itself, else practice", async () => {
    const x = await team();
    const read = async () =>
      (await api(x.coach.id, "GET", `/groups/${x.groupId}/activity-defaults`)).body;
    expect(await read()).toEqual({ kind: "training", profileKind: null });
    await activity(x, { kind: "meeting", title: "Meeting" });
    expect(await read()).toEqual({ kind: "meeting", profileKind: null });
    // A series does not count.
    const series = await api(x.coach.id, "POST", `/groups/${x.groupId}/activity-series`, {
      title: "Training",
      slots: [{ weekday: 2, startTime: "18:00", durationMinutes: 60 }],
      startsOn: at(DAY).slice(0, 10),
      endsOn: at(30 * DAY).slice(0, 10),
    });
    expect(series.status, series.detail).toBe(201);
    expect(await read()).toEqual({ kind: "meeting", profileKind: null });
  });
});
