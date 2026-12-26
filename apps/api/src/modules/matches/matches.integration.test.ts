// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation (P3.22, ADR 0072) through the HTTP API: a coach picks
// a format and formation, sends events from a phone that was offline and
// whose clock is wrong, and gets the minutes to the second; the same batch
// twice is stored once; two phones have one clock and the other's events are
// shown as conflicts. Club managers, guardians and players get nothing, and
// who only keeps the score gets no line-up and no person (part C). A match keeps its copy when the club changes its formation.
// Merging and erasing people follow into the log without changing it. Notes are
// their author's until shared; a season's minutes have the least played first (part B).

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type GroupMatchFormats,
  matchClock,
  type MatchDocumentation,
  type MatchFormat,
  type MatchFormation,
  type MatchFormatList,
  type MatchNoteAudio,
  type MatchNoteList,
  matchScore,
  parseMatchEventBody,
  playingTime,
  type PlayingTimeSummary,
  type PutMatchNoteResult,
  type RecordMatchEventsResult,
  shippedMatchFormat,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { actor, buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const MIN = 60_000;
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
    // Links are signed offline; nothing is fetched from storage.
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "GKtest",
    S3_SECRET_ACCESS_KEY: "test-secret",
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function api(
  personId: string,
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
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

async function team() {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "P2015", kind: "team" });
  const join = async (
    fn: "member" | "head_coach" | "assistant_coach" | "team_manager",
    overrides = {},
  ): Promise<BuiltPerson> => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return person;
  };
  const coach = await join("head_coach");
  const assistant = await join("assistant_coach");
  const teamManager = await join("team_manager");
  const [anna, bo, cia] = [await join("member"), await join("member"), await join("member")];
  const hidden = await join("member", { protectedIdentity: true });
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Oskar",
    familyName: parent.familyName,
    birthDate: "2015-05-01",
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group.id, child.id);
  // The match began half an hour ago; they were in the team by then.
  await t.query(
    "admin",
    "UPDATE group_memberships SET valid_from = valid_from - interval '2 days' WHERE group_id = $1",
    [group.id],
  );
  const start = Date.now() - 30 * MIN;
  const create = async (kind: "match" | "training" = "match") =>
    (
      await s.activities.createActivity(club.ctx, group.id, {
        kind,
        title: "Hemma mot Gästerna",
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 90 * MIN).toISOString(),
      })
    ).activity.id;
  return {
    club,
    groupId: group.id,
    coach,
    assistant,
    teamManager,
    anna,
    bo,
    cia,
    hidden,
    parent,
    child,
    start,
    create,
    matchId: await create(),
  };
}
type Team = Awaited<ReturnType<typeof team>>;

const FIVE = { format: { key: "football_5" }, formation: { key: "football_5-2-2" } };

/** A phone with its own clock; events in minutes from the match's start. */
function phone(x: Team, person: { id: string }, clockWrongBy = 0) {
  const deviceId = uuidv7();
  const event = (
    minutes: number,
    tool: string,
    type: string,
    payload: Record<string, unknown> = {},
    replacesEventId: string | null = null,
    madeMinutes = minutes,
  ) => ({
    id: uuidv7(x.start + madeMinutes * MIN + clockWrongBy),
    tool,
    type,
    payload,
    replacesEventId,
    occurredAt: new Date(x.start + minutes * MIN + clockWrongBy).toISOString(),
  });
  const lineup = (minutes: number, who: Record<string, string | null>) =>
    event(minutes, "playing_time", "lineup_changed", {
      changes: Object.entries(who).map(([positionId, personId]) => ({ positionId, personId })),
    });
  const send = async (
    events: ReturnType<typeof event>[],
    matchId = x.matchId,
  ): Promise<RecordMatchEventsResult> => {
    const res = await api(person.id, "POST", `/activities/${matchId}/match/events`, {
      deviceId,
      sentAt: new Date(Date.now() + clockWrongBy).toISOString(),
      events,
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  return { deviceId, event, lineup, send };
}

const read = async (x: Team, person: { id: string }, matchId = x.matchId) => {
  const res = await api(person.id, "GET", `/activities/${matchId}/match`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MatchDocumentation>();
};
const minutesOf = async (matchId: string) =>
  new Map(
    (
      await t.query<{ person_id: string; seconds: number }>(
        "admin",
        `SELECT p.person_id, p.seconds FROM match_playing_times p
         JOIN match_records r ON r.id = p.match_record_id WHERE r.activity_id = $1`,
        [matchId],
      )
    ).rows.map((r) => [r.person_id, r.seconds]),
  );
/** What an app computes from the answer: the same functions as the API's. */
const compute = (doc: MatchDocumentation, now: number) =>
  playingTime(
    doc.events.map((e) => ({
      ...parseMatchEventBody(e.tool, e.type, e.payload)!,
      id: e.id,
      at: Date.parse(e.occurredAt),
      madeAt: Date.parse(e.madeAt),
      deviceId: e.deviceId,
      replacesEventId: e.replacesEventId,
    })),
    { format: doc.record!.format, formation: doc.record!.formation, squad: [] },
    now,
  );

describe("a match's documentation", () => {
  it("starts with a format and formation, and gives minutes to the second", async () => {
    const x = await team();
    const empty = await read(x, x.coach);
    expect(empty).toMatchObject({
      record: null,
      tools: ["clock", "playing_time", "score", "notes"],
      previous: null,
    });
    expect(empty.players).toHaveLength(5);
    // Nobody has answered: everyone is expected; a protected player is there.
    expect(empty.players.every((p) => p.expected)).toBe(true);
    expect(empty.players.map((p) => p.personId)).toContain(x.hidden.id);

    const set = await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json<MatchDocumentation>().record).toMatchObject({
      format: { key: "football_5", playersOnPitch: 5 },
      formation: { key: "football_5-2-2" },
      status: "not_started",
    });

    const p = phone(x, x.coach);
    const batch = [
      p.event(-5, "clock", "keeper_claimed", { takeover: false }),
      p.event(-5, "playing_time", "keeper_claimed", { takeover: false }),
      p.lineup(-4, { lb: x.anna.id, rb: x.bo.id }),
      p.event(0, "clock", "period_started", { period: 1 }),
      p.lineup(7.25, { lb: x.cia.id }),
      p.event(15, "clock", "period_ended"),
      p.event(20, "clock", "period_started", { period: 2 }),
      p.event(25, "clock", "match_finished"),
    ];
    const first = await p.send(batch);
    expect(first.clockOffsetMs).toBe(0);
    expect(first.results.every((r) => r.status === "stored")).toBe(true);
    // Sent again, as an app that got no answer does: nothing twice.
    const again = await p.send(batch);
    expect(again.results.every((r) => r.status === "known")).toBe(true);

    const doc = await read(x, x.assistant);
    expect(doc.events).toHaveLength(batch.length);
    expect(doc.record).toMatchObject({ status: "finished" });
    const stored = await minutesOf(x.matchId);
    expect(stored.get(x.anna.id)).toBe(7.25 * 60);
    expect(stored.get(x.bo.id)).toBe(20 * 60);
    expect(stored.get(x.cia.id)).toBe(12.75 * 60);
    expect(compute(doc, Date.now()).players.get(x.cia.id)?.ms).toBe(12.75 * MIN);

    // The log names nobody: its people are in a table of their own.
    const { rows } = await t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM match_events WHERE type = 'lineup_changed'",
    );
    expect(JSON.stringify(rows)).not.toContain(x.anna.id);
  });

  it("corrects a phone whose clock is ten minutes wrong", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const p = phone(x, x.coach, 10 * MIN);
    const { clockOffsetMs } = await p.send([
      p.lineup(-1, { lb: x.anna.id }),
      p.event(0, "clock", "period_started", { period: 1 }),
      p.event(15, "clock", "period_ended"),
    ]);
    expect(Math.abs(clockOffsetMs + 10 * MIN)).toBeLessThan(5_000);
    const [, kickOff] = (await read(x, x.coach)).events;
    expect(Math.abs(Date.parse(kickOff!.occurredAt) - x.start)).toBeLessThan(5_000);
    // The next batch gets the same correction, however slow the network.
    const next = await p.send([p.event(20, "clock", "period_started", { period: 2 })]);
    expect(next.clockOffsetMs).toBe(clockOffsetMs);
    expect((await minutesOf(x.matchId)).get(x.anna.id)).toBeGreaterThanOrEqual(15 * 60);
  });

  it("has one clock when two phones recorded without a network", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const [a, b] = [phone(x, x.coach), phone(x, x.assistant)];
    // The assistant's phone gets its network back first.
    await b.send([
      b.event(1, "clock", "keeper_claimed", { takeover: false }),
      b.event(1, "clock", "period_started", { period: 1 }),
    ]);
    await a.send([
      a.event(0, "clock", "keeper_claimed", { takeover: false }),
      a.event(0, "clock", "period_started", { period: 1 }),
      a.event(15, "clock", "period_ended"),
    ]);
    const { clock } = compute(await read(x, x.coach), Date.now());
    expect(clock).toMatchObject({ keeper: a.deviceId, startedAt: x.start, status: "break" });
    expect(clock.conflicts).toHaveLength(1);
    // The assistant takes over: audited, and the clock is theirs from now on.
    await b.send([
      b.event(16, "clock", "keeper_claimed", { takeover: true }),
      b.event(20, "clock", "period_started", { period: 2 }),
    ]);
    expect(compute(await read(x, x.coach), Date.now()).clock).toMatchObject({
      keeper: b.deviceId,
      period: 2,
    });
    const audits = await t.query(
      "admin",
      "SELECT 1 FROM audit.events WHERE action = 'match.taken_over' AND resource_id = $1",
      [x.matchId],
    );
    expect(audits.rows).toHaveLength(1);
  });

  it("is corrected from another device days after the match", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const p = phone(x, x.coach);
    const first = p.lineup(0, { gk: x.anna.id });
    await p.send([
      p.event(-1, "clock", "keeper_claimed", { takeover: false }),
      p.event(-1, "playing_time", "keeper_claimed", { takeover: false }),
      first,
      p.event(0, "clock", "period_started", { period: 1 }),
      p.event(20, "clock", "match_finished"),
    ]);
    // As if the match was three days ago.
    const DAYS = 3 * 24 * 60;
    await t.query(
      "admin",
      `UPDATE activities SET starts_at = starts_at - interval '3 days',
         ends_at = ends_at - interval '3 days' WHERE id = $1`,
      [x.matchId],
    );
    await t.query(
      "admin",
      `UPDATE match_events SET occurred_at = occurred_at - interval '3 days',
         device_occurred_at = device_occurred_at - interval '3 days'
       WHERE match_record_id = (SELECT id FROM match_records WHERE activity_id = $1)`,
      [x.matchId],
    );
    const web = phone(x, x.coach);
    const { results } = await web.send([
      web.event(29, "playing_time", "keeper_claimed", { takeover: true }),
      web.event(29, "playing_time", "voided", {}, first.id),
      web.event(29, "playing_time", "lineup_changed", { changes: [] }),
      {
        ...web.lineup(5 - DAYS, { gk: x.bo.id }),
        id: uuidv7(),
        replacesEventId: first.id,
      },
    ]);
    expect(results.map((r) => r.reason ?? r.status)).toEqual([
      "stored",
      "stored",
      "invalid",
      "stored",
    ]);
    // Something that happened in the match cannot have happened today.
    const late = await web.send([web.lineup(29, { gk: x.anna.id })]);
    expect(late.results[0]).toMatchObject({ reason: "out_of_range" });
    const minutes = await minutesOf(x.matchId);
    expect(minutes.get(x.anna.id) ?? 0).toBe(0);
    expect(minutes.get(x.bo.id)).toBe(15 * 60);
  });

  it("refuses what it cannot use and keeps the rest of the batch", async () => {
    const x = await team();
    const missing = await api(x.coach.id, "POST", `/activities/${x.matchId}/match/events`, {
      deviceId: uuidv7(),
      sentAt: new Date().toISOString(),
      events: [phone(x, x.coach).event(0, "clock", "match_finished")],
    });
    expect(missing.statusCode).toBe(404);
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const stranger = await buildPerson(s);
    const p = phone(x, x.coach);
    const { results } = await p.send([
      p.event(0, "clock", "period_started", { period: 1 }),
      p.event(0, "clock", "period_started", { period: "one" }),
      p.event(0, "chess", "moved"),
      p.lineup(1, { lb: stranger.id }),
      p.event(-3 * 24 * 60, "clock", "clock_stopped"),
    ]);
    expect(results.map((r) => r.reason ?? r.status)).toEqual([
      "stored",
      "invalid",
      "invalid",
      "person_unknown",
      "out_of_range",
    ]);
    // The format is chosen before the start; the same choice again is fine.
    const late = await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, {
      format: { key: "football_7" },
      formation: { key: "football_7-2-3-1" },
    });
    expect(late.statusCode).toBe(409);
    expect(detail(late)).toBe("match_started");
    expect((await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE)).statusCode).toBe(
      200,
    );
  });

  it("is only for matches, and offers the team's last format", async () => {
    const x = await team();
    const training = await x.create("training");
    const no = await api(x.coach.id, "GET", `/activities/${training}/match`);
    expect(detail(no)).toBe("match_not_a_match");
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    expect((await read(x, x.coach, await x.create())).previous).toEqual(FIVE);
  });
});

describe("who sees it", () => {
  it("nobody without a tool of the match, also when a request is made by hand", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    for (const [who, person] of Object.entries({
      "club manager": x.club.manager,
      guardian: x.parent,
      player: x.anna,
    })) {
      const res = await api(person.id, "GET", `/activities/${x.matchId}/match`);
      expect(res.statusCode, who).toBe(403);
      const post = await api(person.id, "POST", `/activities/${x.matchId}/match/events`, {
        deviceId: uuidv7(),
        sentAt: new Date().toISOString(),
        events: [phone(x, x.coach).event(0, "clock", "match_finished")],
      });
      expect(post.statusCode, who).toBe(403);
    }
    const other = await team();
    expect((await api(other.coach.id, "GET", `/activities/${x.matchId}/match`)).statusCode).toBe(
      404,
    );
  });

  it("not even the coaches when the club has turned playing time off", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    await s.clubs.updateSettings(x.club.ctx, { matchPlayingTime: false });
    const seen = await read(x, x.coach);
    expect(seen.tools).toEqual(["clock", "score", "notes"]);
    expect(seen.players).toEqual([]);
    const p = phone(x, x.coach);
    const { results } = await p.send([p.lineup(0, { gk: x.anna.id })]);
    expect(results[0]).toMatchObject({ status: "refused", reason: "not_allowed" });
  });
});

const KIN_BALL = {
  name: "Kin-ball",
  sport: "Kin-ball",
  periodKind: "time",
  periodCount: 3,
  periodSeconds: 900,
  clockStops: true,
  playersOnPitch: 2,
  pitch: "plain",
};

describe("a club's own formats", () => {
  const positions = (x = 0.3) => [
    { id: "p1", label: "V", name: "Vänster", x, y: 0.5, goalkeeper: false },
    { id: "p2", label: "H", name: "Höger", x: 0.7, y: 0.5, goalkeeper: false },
  ];

  it("can be chosen by every team, and a match keeps its copy when they change", async () => {
    const x = await team();
    const clubUrl = `/clubs/${x.club.id}`;
    const manager = x.club.manager.id;
    expect((await api(x.coach.id, "POST", `${clubUrl}/match-formats`, KIN_BALL)).statusCode).toBe(
      403,
    );
    const created = await api(manager, "POST", `${clubUrl}/match-formats`, KIN_BALL);
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json<MatchFormat>().format.id!;
    const wrong = await api(manager, "POST", `${clubUrl}/match-formations`, {
      format: { id },
      name: "En",
      positions: positions().slice(1),
    });
    expect(detail(wrong)).toBe("match_formation_size");
    const formation = (
      await api(manager, "POST", `${clubUrl}/match-formations`, {
        format: { id },
        name: "Bredd",
        positions: positions(),
      })
    ).json<MatchFormation>();
    // A coach's own formation is the team's.
    const own = await api(x.coach.id, "POST", `/groups/${x.groupId}/match-formations`, {
      format: { id },
      name: "Vår",
      positions: positions(0.1),
    });
    expect(own.statusCode, own.body).toBe(201);
    const listed = (
      await api(x.coach.id, "GET", `${clubUrl}/match-formats`)
    ).json<MatchFormatList>();
    expect(listed.items.at(-1)?.formations.map((f) => f.name)).toEqual(["Bredd", "Vår"]);
    expect(listed.items[0]?.format.key).toBe("football_5");

    const chosen = { format: { id }, formation: { id: formation.id } };
    expect(
      (await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, chosen)).statusCode,
    ).toBe(200);
    // The number on the pitch is fixed while formations use it.
    const inUse = await api(manager, "PATCH", `${clubUrl}/match-formats/${id}`, {
      format: { ...KIN_BALL, playersOnPitch: 3 },
    });
    expect(detail(inUse)).toBe("match_format_in_use");
    await api(manager, "PATCH", `${clubUrl}/match-formations/${formation.id}`, {
      positions: positions(0.2),
    });
    await api(manager, "PATCH", `${clubUrl}/match-formats/${id}`, { archived: true });
    const { record } = await read(x, x.coach);
    expect(record?.format.name).toBe("Kin-ball");
    expect(record?.formation.positions[0]?.x).toBe(0.3);
    // An archived one is not offered again.
    expect((await read(x, x.coach, await x.create())).previous).toBeNull();
    // The club's formation is not the team's to change.
    expect(
      (
        await api(x.coach.id, "PATCH", `/groups/${x.groupId}/match-formations/${formation.id}`, {
          name: "Min",
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe("the forms a team plays (P3.24)", () => {
  const LEVEL_5 = { key: "volleyball_4v4_5" };

  it("are chosen by the coaches, in order, and read by the group with the club's notes", async () => {
    const x = await team();
    const url = `/groups/${x.groupId}/match-formats`;
    const rules = `/clubs/${x.club.id}/match-formats/volleyball_4v4_5/rules`;
    expect((await api(x.anna.id, "GET", url)).json()).toEqual({
      items: [],
      canManage: false,
      source: "none",
      from: null,
    });

    const chosen = await api(x.coach.id, "PUT", url, {
      formats: [LEVEL_5, { key: "volleyball_4v4_4" }],
    });
    expect(chosen.statusCode, chosen.body).toBe(200);
    const note = await api(x.club.manager.id, "PUT", rules, { note: " Medtag egen boll. " });
    expect(note.json()).toEqual({ note: "Medtag egen boll.", canManage: true });

    const seen = (await api(x.anna.id, "GET", url)).json<GroupMatchFormats>();
    expect(seen.items.map((i) => [i.format.key, i.note])).toEqual([
      ["volleyball_4v4_5", "Medtag egen boll."],
      ["volleyball_4v4_4", null],
    ]);
    expect((await api(x.anna.id, "GET", rules)).json()).toEqual({
      note: "Medtag egen boll.",
      canManage: false,
    });
    // The match offers them first, until it has its form.
    expect((await read(x, x.coach)).teamFormats).toEqual([LEVEL_5, { key: "volleyball_4v4_4" }]);

    await api(x.club.manager.id, "PUT", rules, { note: null });
    expect((await api(x.anna.id, "GET", rules)).json()).toMatchObject({ note: null });
  });

  it("exist, once each; a note is for a form that exists", async () => {
    const x = await team();
    const other = await buildClub(s);
    const url = `/groups/${x.groupId}/match-formats`;
    const foreign = (
      await api(other.manager.id, "POST", `/clubs/${other.id}/match-formats`, KIN_BALL)
    ).json<MatchFormat>().format;
    for (const formats of [[LEVEL_5, LEVEL_5], [{ key: "curling" }], [{ id: foreign.id }]]) {
      const res = await api(x.coach.id, "PUT", url, { formats });
      expect([res.statusCode, detail(res)]).toEqual([400, "match_format_unknown"]);
    }
    for (const form of ["curling", foreign.id]) {
      const res = await api(
        x.club.manager.id,
        "PUT",
        `/clubs/${x.club.id}/match-formats/${form}/rules`,
        { note: "x" },
      );
      expect(res.statusCode).toBe(404);
    }
  });

  it("the club's own is left out when it is archived", async () => {
    const x = await team();
    const formats = `/clubs/${x.club.id}/match-formats`;
    const own = (await api(x.club.manager.id, "POST", formats, KIN_BALL)).json<MatchFormat>()
      .format;
    const url = `/groups/${x.groupId}/match-formats`;
    await api(x.coach.id, "PUT", url, { formats: [{ id: own.id }, LEVEL_5] });
    const items = async () =>
      (await api(x.anna.id, "GET", url)).json<GroupMatchFormats>().items.map((i) => i.format.id);
    expect(await items()).toEqual([own.id, null]);
    await api(x.club.manager.id, "PATCH", `${formats}/${own.id}`, { archived: true });
    expect(await items()).toEqual([null]);
  });
});

describe("the forms follow what the group does (ADR 0073)", () => {
  const setup = async () => {
    const x = await team();
    const manager = x.club.manager.id;
    const formats = `/groups/${x.groupId}/match-formats`;
    const profile = async (groupId: string, key: string | null) => {
      const res = await api(manager, "PUT", `/groups/${groupId}/profile`, {
        profile: key && { key },
      });
      expect(res.statusCode, res.body).toBe(200);
    };
    const forms = async (url = formats) => {
      const { items, source, from } = (await api(x.anna.id, "GET", url)).json<GroupMatchFormats>();
      return { keys: items.map((i) => i.format.key ?? i.format.name), source, from };
    };
    return { x, manager, formats, profile, forms };
  };
  const LEVEL_6 = { key: "volleyball_4v4_6" };

  it("who decides what the group does chooses, and another sport's forms are refused", async () => {
    const { x, manager, formats, profile } = await setup();
    await profile(x.groupId, "volleyball");
    const res = await api(manager, "PUT", formats, { formats: [LEVEL_6] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ canManage: true, source: "group", from: null });
    // The next match suggests it.
    expect((await read(x, x.coach)).teamFormats).toEqual([LEVEL_6]);
    const other = await api(manager, "PUT", formats, { formats: [{ key: "football_7" }] });
    expect([other.statusCode, detail(other)]).toEqual([400, "match_format_other_sport"]);
    expect((await api(x.anna.id, "PUT", formats, { formats: [LEVEL_6] })).statusCode).toBe(403);
  });

  it("another sport leaves none of the old one's; one with a single form needs no choice", async () => {
    const { x, formats, manager, profile, forms } = await setup();
    await profile(x.groupId, "volleyball");
    await api(manager, "PUT", formats, { formats: [LEVEL_6] });
    await profile(x.groupId, "football");
    expect(await forms()).toEqual({ keys: [], source: "none", from: null });
    expect((await read(x, x.coach)).teamFormats).toEqual([]);
    await profile(x.groupId, "floorball");
    expect(await forms()).toEqual({ keys: ["floorball"], source: "profile", from: null });
    expect((await read(x, x.coach)).teamFormats).toEqual([{ key: "floorball" }]);
  });

  it("come from the group above until the group chooses its own", async () => {
    const { x, manager, formats, profile, forms } = await setup();
    const section = (
      await api(manager, "POST", `/clubs/${x.club.id}/groups`, {
        name: "Volleybollen",
        kind: "section",
        profile: { key: "volleyball" },
      })
    ).json<{ id: string; sport: string | null }>();
    expect(section.sport).toBe("Volleyboll");
    await t.query("admin", "UPDATE groups SET parent_group_id = $1 WHERE id = $2", [
      section.id,
      x.groupId,
    ]);
    const above = `/groups/${section.id}/match-formats`;
    await api(manager, "PUT", above, { formats: [{ key: "kidsvolley_3" }, LEVEL_6] });
    const from = { id: section.id, name: "Volleybollen" };
    expect(await forms()).toEqual({
      keys: ["kidsvolley_3", "volleyball_4v4_6"],
      source: "above",
      from,
    });
    await api(x.coach.id, "PUT", formats, { formats: [LEVEL_6] });
    expect(await forms()).toMatchObject({ keys: ["volleyball_4v4_6"], source: "group" });
    // None of its own: those from above again.
    await api(x.coach.id, "PUT", formats, { formats: [] });
    expect(await forms()).toMatchObject({ source: "above" });
    // The section changes sport, and with it the team, its sport's name too.
    await profile(section.id, "football");
    expect(await forms()).toEqual({ keys: [], source: "none", from: null });
    const sport = async () =>
      (await api(manager, "GET", `/groups/${x.groupId}`)).json<{ sport: string | null }>().sport;
    expect(await sport()).toBe("Fotboll");
    await profile(x.groupId, "handball");
    expect(await sport()).toBe("Handboll");
    await profile(section.id, "volleyball");
    expect(await sport()).toBe("Handboll");
    await profile(x.groupId, null);
    expect(await sport()).toBe("Volleyboll");
    // A new group under it says the sport from the start.
    const below = await api(manager, "POST", `/clubs/${x.club.id}/groups`, {
      name: "P15",
      kind: "team",
      parentGroupId: section.id,
    });
    expect(below.json()).toMatchObject({ sport: "Volleyboll" });
  });
});

describe("a way to play (P3.24)", () => {
  const basic = {
    format: { key: "volleyball_4v4_5" },
    formation: { key: "volleyball_4v4_5-basic" },
  };

  it("is chosen with the form, decides the periods, and is suggested next time", async () => {
    const x = await team();
    const put = (body: unknown, id = x.matchId) =>
      api(x.coach.id, "PUT", `/activities/${id}/match`, body);
    const unknown = await put({ ...basic, way: "best_of_9" });
    expect([unknown.statusCode, detail(unknown)]).toEqual([400, "match_format_unknown"]);
    // An older app sends none: the first, as the format itself says.
    const first = (await put(basic)).json<MatchDocumentation>();
    expect(first.record?.format).toMatchObject({ periodKind: "set", periodCount: 3 });
    const timed = (await put({ ...basic, way: "timed_2x12" })).json<MatchDocumentation>();
    expect(timed.record?.format).toMatchObject({
      periodKind: "time",
      periodCount: 2,
      periodSeconds: 720,
      way: { key: "timed_2x12" },
    });
    expect(timed.record?.format).not.toHaveProperty("ways");
    expect(timed.teamFormats).toEqual([]);

    const p = phone(x, x.coach);
    await p.send([p.event(0, "clock", "period_started", { period: 1 })]);
    // Without a way it is the same choice again; another is too late.
    expect((await put(basic)).statusCode).toBe(200);
    expect(detail(await put({ ...basic, way: "two_sets" }))).toBe("match_started");

    const later = await x.create();
    await t.query(
      "admin",
      "UPDATE activities SET starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' WHERE id = $1",
      [later],
    );
    expect((await read(x, x.coach, later)).previous).toEqual({ ...basic, way: "timed_2x12" });
  });

  it("of the club's own stays when an older client changes the format", async () => {
    const x = await team();
    const url = `/clubs/${x.club.id}/match-formats`;
    const IN_SETS = {
      ...KIN_BALL,
      periodKind: "set",
      periodSeconds: null,
      clockStops: false,
    };
    const way = {
      key: "own",
      periodKind: "set",
      periodCount: 3,
      periodSeconds: null,
      points: 11,
      lastPoints: 7,
      lead: 2,
      setsToWin: 2,
    };
    const created = await api(x.club.manager.id, "POST", url, {
      ...IN_SETS,
      minOnPitch: 1,
      ways: [way],
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<MatchFormat>().format;
    const change = async (format: unknown) =>
      (await api(x.club.manager.id, "PATCH", `${url}/${id}`, { format })).json<MatchFormat>()
        .format;
    expect(await change({ ...IN_SETS, name: "Kin-ball B" })).toMatchObject({
      name: "Kin-ball B",
      minOnPitch: 1,
      ways: [way],
    });
    // Other periods than the way's: the way is not what is played any more.
    const other = await change({ ...IN_SETS, periodCount: 5 });
    expect(other.minOnPitch).toBe(1);
    expect(other.ways).toBeUndefined();
  });
});

describe("who serves (P3.24)", () => {
  it("gives the minutes of those who rotate in, from the score", async () => {
    const x = await team();
    const set = await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, {
      format: { key: "volleyball_4v4_5" },
      formation: { key: "volleyball_4v4_5-basic" },
      way: "two_sets",
    });
    expect(set.statusCode, set.body).toBe(200);
    const p = phone(x, x.coach);
    const order = [x.anna, x.bo, x.cia, x.hidden, x.child].map((y) => y.id);
    const won = (minutes: number, side: string) =>
      p.event(minutes, "score", "scored", { side, points: 1 });
    const { results } = await p.send([
      p.event(-1, "playing_time", "serving_order_set", {
        period: 1,
        serves: "own",
        personIds: order,
        positionIds: [],
      }),
      p.event(0, "clock", "period_started", { period: 1 }),
      won(2, "opponent"),
      won(5, "own"),
      p.event(10, "clock", "match_finished"),
      // Somebody who is not in the club cannot be in the order.
      p.event(6, "playing_time", "serving_order_set", {
        period: 1,
        serves: "own",
        personIds: [x.parent.id],
        positionIds: [],
      }),
    ]);
    expect(results.map((r) => r.status)).toEqual([...Array<string>(5).fill("stored"), "refused"]);
    // Bo rested first and came in to serve when the serve was won back; Cia went off.
    expect([...(await minutesOf(x.matchId))].filter(([, s]) => s > 0)).toHaveLength(5);
    const minutes = await minutesOf(x.matchId);
    expect(order.map((id) => minutes.get(id))).toEqual([600, 300, 300, 600, 600]);
    const doc = await read(x, x.coach);
    expect(compute(doc, Date.now()).rotation.now).toMatchObject({
      server: x.bo.id,
      next: x.cia.id,
      serving: "own",
    });

    // The order is a line-up: whoever only keeps the score does not get it.
    const kept = await read(x, x.teamManager);
    expect(kept.events.some((e) => e.tool === "playing_time")).toBe(false);
    expect(JSON.stringify(kept)).not.toContain(x.bo.id);
  });
});

describe("the people in the log", () => {
  it("are erased without a change to the log, and leave no minutes", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const p = phone(x, x.coach);
    await p.send([
      p.lineup(-1, { lb: x.anna.id, rb: x.bo.id }),
      p.event(0, "clock", "period_started", { period: 1 }),
      p.event(15, "clock", "match_finished"),
    ]);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.anna.id]);
    expect([...(await minutesOf(x.matchId)).keys()]).toEqual([x.bo.id]);
    const doc = await read(x, x.coach);
    expect(JSON.stringify(doc.events)).not.toContain(x.anna.id);
    // A later correction computes the others again, not the erased.
    await p.send([p.lineup(10, { rb: x.cia.id })]);
    const stored = await minutesOf(x.matchId);
    expect(stored.get(x.bo.id)).toBe(10 * 60);
    expect(stored.get(x.cia.id)).toBe(5 * 60);
    expect(stored.size).toBe(2);
  });

  it("cannot be changed or deleted by the app's role", async () => {
    await expect(t.query("app", "DELETE FROM match_events")).rejects.toThrow(/permission denied/);
    await expect(t.query("app", "UPDATE match_events SET payload = '{}'")).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe("notes at a match", () => {
  const url = (x: Team, noteId?: string, rest = "") =>
    `/activities/${x.matchId}/match/notes${noteId ? `/${noteId}${rest}` : ""}`;
  const body = (more: Record<string, unknown> = {}) => ({
    text: "Bra press",
    occurredAt: new Date().toISOString(),
    sentAt: new Date().toISOString(),
    ...more,
  });
  const put = async (x: Team, who: { id: string }, noteId: string, more = {}) => {
    const res = await api(who.id, "PUT", url(x, noteId), body(more));
    expect(res.statusCode, res.body).toBe(200);
    return res.json<PutMatchNoteResult>();
  };
  const list = async (x: Team, who: { id: string }) => {
    const res = await api(who.id, "GET", url(x));
    expect(res.statusCode, res.body).toBe(200);
    return res.json<MatchNoteList>().items;
  };

  it("are their author's own until shared with the team's coaches", async () => {
    const x = await team();
    const id = uuidv7();
    // No format chosen: notes need no record.
    expect((await put(x, x.coach, id)).upload).toBeNull();
    expect(await list(x, x.coach)).toMatchObject([
      { id, mine: true, author: null, shared: false, text: "Bra press", audio: null },
    ]);
    expect(await list(x, x.assistant)).toEqual([]);
    await put(x, x.coach, id, { shared: true, text: "Bra press hela halvleken" });
    expect(await list(x, x.assistant)).toMatchObject([
      { id, mine: false, author: { id: x.coach.id }, text: "Bra press hela halvleken" },
    ]);
    // Another coach reads it, but neither changes nor deletes it.
    expect((await api(x.assistant.id, "PUT", url(x, id), body())).statusCode).toBe(404);
    expect((await api(x.assistant.id, "DELETE", url(x, id))).statusCode).toBe(204);
    expect(await list(x, x.coach)).toHaveLength(1);
    const audits = await t.query(
      "admin",
      "SELECT 1 FROM audit.events WHERE action = 'match.note_shared' AND resource_id = $1",
      [x.matchId],
    );
    expect(audits.rows).toHaveLength(1);
    await put(x, x.coach, id, { shared: false });
    expect(await list(x, x.assistant)).toEqual([]);
    expect((await api(x.coach.id, "DELETE", url(x, id))).statusCode).toBe(204);
    expect((await api(x.coach.id, "DELETE", url(x, id))).statusCode).toBe(204);
    expect(await list(x, x.coach)).toEqual([]);
  });

  it("have a recording that is heard once it is scanned, by those who read the note", async () => {
    const x = await team();
    const id = uuidv7();
    const recording = { text: null, audio: { seconds: 12, size: 4000 } };
    const first = await put(x, x.coach, id, recording);
    expect(first.note.audio).toEqual({ status: "uploading", seconds: 12 });
    expect(first.upload?.url).toContain(`uploads/match-notes/${id}`);
    // Sent again before it arrived: a new link.
    expect((await put(x, x.coach, id, recording)).upload).not.toBeNull();
    for (let i = 0; i < 2; i++) {
      expect((await api(x.coach.id, "POST", url(x, id, "/uploaded"))).statusCode).toBe(204);
    }
    const events = await t.query(
      "admin",
      "SELECT 1 FROM outbox.events WHERE type = 'match.note.uploaded' AND payload->>'noteId' = $1",
      [id],
    );
    expect(events.rows).toHaveLength(1);
    expect(detail(await api(x.coach.id, "GET", url(x, id, "/audio")))).toBe("match_note_no_audio");
    await t.query("admin", "UPDATE match_notes SET audio_status = 'ready' WHERE id = $1", [id]);
    const heard = await api(x.coach.id, "GET", url(x, id, "/audio"));
    expect(heard.json<MatchNoteAudio>().url).toContain(`match-notes/${id}.m4a`);
    expect((await api(x.assistant.id, "GET", url(x, id, "/audio"))).statusCode).toBe(404);
    // Sharing it later keeps the recording.
    expect((await put(x, x.coach, id, { text: null, shared: true })).note.audio?.status).toBe(
      "ready",
    );
    expect((await api(x.assistant.id, "GET", url(x, id, "/audio"))).statusCode).toBe(200);
    // Deleted: the worker is told to delete the recording.
    await api(x.coach.id, "DELETE", url(x, id));
    const gone = await t.query(
      "admin",
      "SELECT 1 FROM outbox.events WHERE type = 'match.note.deleted' AND payload->>'noteId' = $1",
      [id],
    );
    expect(gone.rows).toHaveLength(1);
  });

  it("refuse what is empty, too long or too large", async () => {
    const x = await team();
    const empty = await api(x.coach.id, "PUT", url(x, uuidv7()), body({ text: null }));
    expect(detail(empty)).toBe("match_note_empty");
    for (const audio of [
      { seconds: 61, size: 4000 },
      { seconds: 10, size: 3_000_000 },
    ]) {
      const res = await api(x.coach.id, "PUT", url(x, uuidv7()), body({ audio }));
      expect(res.statusCode).toBe(400);
    }
  });

  it("are nobody else's, and stop when the club turns them off", async () => {
    const x = await team();
    const id = uuidv7();
    await put(x, x.coach, id, { shared: true });
    for (const person of [x.teamManager, x.club.manager, x.parent, x.anna]) {
      expect((await api(person.id, "GET", url(x))).statusCode).toBe(403);
      expect((await api(person.id, "PUT", url(x, uuidv7()), body())).statusCode).toBe(403);
    }
    const other = await team();
    expect((await api(other.coach.id, "GET", url(x))).statusCode).toBe(404);
    await s.clubs.updateSettings(x.club.ctx, { matchNotes: false });
    expect((await api(x.coach.id, "GET", url(x))).statusCode).toBe(403);
    expect((await read(x, x.coach)).tools).toEqual(["clock", "playing_time", "score"]);
  });

  it("go when their author is erased", async () => {
    const x = await team();
    await put(x, x.assistant, uuidv7(), { shared: true });
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.assistant.id]);
    expect(await list(x, x.coach)).toEqual([]);
  });
});

describe("the score", () => {
  it("is kept by the team manager, whose answer has no line-up and no person", async () => {
    const x = await team();
    const manager = phone(x, x.teamManager);
    // Whoever is first at the match chooses the sport.
    const put = await api(x.teamManager.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    expect(put.statusCode, put.body).toBeLessThan(300);
    await manager.send([
      manager.event(0, "clock", "keeper_claimed", { takeover: false }),
      manager.event(0, "clock", "period_started", { period: 1 }),
      manager.event(1, "score", "keeper_claimed", { takeover: false }),
      manager.event(5, "score", "scored", { side: "own", points: 1 }),
      manager.event(9, "score", "scored", { side: "opponent", points: 1 }),
    ]);
    // The coach places the team on another phone; that is another tool.
    const coach = phone(x, x.coach);
    const placed = await coach.send([
      coach.event(0, "playing_time", "keeper_claimed", { takeover: false }),
      coach.lineup(2, { gk: x.anna.id }),
    ]);
    expect(placed.results.map((r) => r.status)).toEqual(["stored", "stored"]);

    const seen = await read(x, x.teamManager);
    expect(seen.tools).toEqual(["clock", "score"]);
    expect(seen.players).toEqual([]);
    expect(new Set(seen.events.map((e) => e.tool))).toEqual(new Set(["clock", "score"]));
    const answer = JSON.stringify(seen);
    for (const person of [x.anna, x.bo, x.cia, x.hidden, x.child, x.coach, x.teamManager]) {
      expect(answer).not.toContain(person.id);
    }

    const all = await read(x, x.coach);
    expect(all.tools).toEqual(["clock", "playing_time", "score", "notes"]);
    const log = all.events.map((e) => ({
      ...parseMatchEventBody(e.tool, e.type, e.payload)!,
      id: e.id,
      deviceId: e.deviceId,
      replacesEventId: e.replacesEventId,
      at: Date.parse(e.occurredAt),
      madeAt: Date.parse(e.madeAt),
    }));
    const score = matchScore(log, matchClock(log));
    expect(score.total).toEqual({ own: 1, opponent: 1 });
    expect(score.conflicts).toEqual([]);
    // The clock the manager runs counts the coach's minutes.
    expect([...(await minutesOf(x.matchId)).keys()]).toEqual([x.anna.id]);
  });

  it("does not open the playing time, the notes or the season to who keeps it", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const manager = phone(x, x.teamManager);
    const { results } = await manager.send([
      manager.lineup(1, { gk: x.anna.id }),
      manager.event(2, "score", "scored", { side: "own", points: 0 }),
      manager.event(2, "score", "scored", { side: "own", points: 1, personId: x.anna.id }),
    ]);
    expect(results.map((r) => r.reason)).toEqual(["not_allowed", "invalid", "invalid"]);
    for (const url of [
      `/activities/${x.matchId}/match/notes`,
      `/groups/${x.groupId}/playing-time`,
    ]) {
      expect((await api(x.teamManager.id, "GET", url)).statusCode, url).toBe(403);
    }
    for (const person of [x.anna, x.parent]) {
      const res = await api(person.id, "GET", `/activities/${x.matchId}/match`);
      expect(res.statusCode).toBe(403);
    }
  });

  it("stops when the club turns it off, and the playing time goes on", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    await s.clubs.updateSettings(x.club.ctx, { matchScore: false });
    expect((await read(x, x.coach)).tools).toEqual(["clock", "playing_time", "notes"]);
    expect((await read(x, x.teamManager)).tools).toEqual([]);
    const manager = phone(x, x.teamManager);
    const { results } = await manager.send([
      manager.event(2, "score", "scored", { side: "own", points: 1 }),
    ]);
    expect(results[0]).toMatchObject({ status: "refused", reason: "not_allowed" });
  });
});

describe("a team's playing time over a period", () => {
  it("has the least played first, also those who have not played", async () => {
    const x = await team();
    await api(x.coach.id, "PUT", `/activities/${x.matchId}/match`, FIVE);
    const p = phone(x, x.coach);
    await p.send([
      p.lineup(-1, { lb: x.anna.id, rb: x.bo.id }),
      p.event(0, "clock", "period_started", { period: 1 }),
      p.lineup(5, { lb: x.hidden.id }),
      p.event(15, "clock", "match_finished"),
    ]);
    const path = `/groups/${x.groupId}/playing-time`;
    const get = async (query = "") => {
      const res = await api(x.coach.id, "GET", `${path}${query}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<PlayingTimeSummary>();
    };
    const all = await get();
    expect(all).toMatchObject({ matches: 1, unit: "time", nextCursor: null });
    expect(all.items.slice(-3)).toMatchObject([
      { personId: x.anna.id, seconds: 300, matches: 1, started: 1, periods: 1 },
      // Shown as protected to the coach, who knows them (ADR 0022).
      { personId: x.hidden.id, person: { protected: true }, seconds: 600, matches: 1, started: 0 },
      { personId: x.bo.id, seconds: 900, matches: 1, started: 1 },
    ]);
    expect(new Set(all.items.slice(0, -3).map((i) => i.personId))).toEqual(
      new Set([x.cia.id, x.child.id]),
    );
    expect(all.items[0]).toMatchObject({ seconds: 0, matches: 0 });
    // Page by page, the same order.
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: PlayingTimeSummary = await get(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.matches).toBe(1);
      paged.push(...page.items.map((i) => i.personId));
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(all.items.map((i) => i.personId));
    // Another period: the players, and nothing played.
    const before = await get("?from=2020-01-01&to=2020-12-31");
    expect(before).toMatchObject({ matches: 0, period: { from: "2020-01-01", to: "2020-12-31" } });
    expect(before.items.every((i) => i.seconds === 0)).toBe(true);

    for (const person of [x.teamManager, x.club.manager, x.parent, x.anna]) {
      expect((await api(person.id, "GET", path)).statusCode).toBe(403);
    }
    await s.clubs.updateSettings(x.club.ctx, { matchPlayingTime: false });
    expect((await api(x.coach.id, "GET", path)).statusCode).toBe(403);
  });
});

it("shipped formations exist for the tests' choices", () => {
  expect(shippedMatchFormat("football_5")?.formations.map((f) => f.key)).toContain(
    FIVE.formation.key,
  );
});
