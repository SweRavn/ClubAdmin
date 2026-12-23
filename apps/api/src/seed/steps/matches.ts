// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation (P3.22, ADR 0072; docs/seed-data.md): IK Norrbacka's
// P2012 has two finished matches that Ahmed documented, seven a side with
// substitutions (one a correction, one a player sent off), and one today
// with nothing documented yet, so "Samma som sist" is offered. He has two
// notes at the latest, one shared with the team's coaches. Göran has
// added the sport "Futsal" with a formation for every team in the club.
// SVK's teams have chosen the forms of volleyball they play (P3.24):
// Minivolley level 2, F2017 levels 5 and 4 with a match today, Herr senior
// six a side and beach. Anna has added the club's words on level 5's card.
// F2017 also has a finished level 5 match in two sets, where the serving
// order and the score say who was on the court (P3.24 part B).
// The events go through the matches service, as the app sends them.

import type { TenantContext } from "@laganda/db";
import { type RecordMatchEventsInput, uuidv7 } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

const MIN = 60_000;
const DAY = 86_400_000;

/** Fixed IDs the request budgets and the e2e tests find. */
export const DEMO_MATCH_IDS = {
  lastWeek: "0199a000-0000-7000-8022-000000000001",
  thisWeek: "0199a000-0000-7000-8022-000000000002",
  today: "0199a000-0000-7000-8022-000000000003",
  volleyballToday: "0199a000-0000-7000-8022-000000000004",
  volleyballPlayed: "0199a000-0000-7000-8022-000000000005",
} as const;

export const matchesDemoStep: DemoStep = {
  name: "matches",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`matches seed: unknown key ${key}`);
      return found;
    };
    const s = env.services;
    const teamId = id("ikn-p2012");
    const as = (persona: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id("ikn"),
      requestId: "seed:matches",
    });
    const now = env.clock.now.getTime();
    const ahmed = as("ahmed");
    const match = async (matchId: string, title: string, opponent: string, start: number) => {
      await s.activities.createActivity(
        ahmed,
        teamId,
        {
          kind: "match",
          title,
          opponent,
          homeAway: "home",
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(start + 90 * MIN).toISOString(),
        },
        { id: matchId },
      );
    };

    const futsal = await s.matches.createFormat(as("goran"), {
      name: "Futsal",
      sport: "Futsal",
      periodKind: "time",
      periodCount: 2,
      periodSeconds: 1200,
      clockStops: true,
      playersOnPitch: 5,
      pitch: "handball",
    });
    await s.matches.createFormation(as("goran"), null, {
      format: { id: futsal.format.id! },
      name: "1-2-1",
      positions: [
        { id: "gk", label: "MV", name: "Målvakt", x: 0.5, y: 0.93, goalkeeper: true },
        { id: "fixo", label: "F", name: "Fixo", x: 0.5, y: 0.7, goalkeeper: false },
        { id: "ala_l", label: "VA", name: "Vänster ala", x: 0.18, y: 0.45, goalkeeper: false },
        { id: "ala_r", label: "HA", name: "Höger ala", x: 0.82, y: 0.45, goalkeeper: false },
        { id: "pivot", label: "P", name: "Pivot", x: 0.5, y: 0.2, goalkeeper: false },
      ],
    });

    const players = [id("oskar"), id("liam"), ...(core.generated.get("ikn-p2012") ?? [])];
    const tools = new Map([[teamId, ["clock", "playing_time", "score", "notes"] as const]]);
    const deviceId = uuidv7(now - 30 * DAY);
    const document = async (
      matchId: string,
      start: number,
      bench: number,
      more: (e: Recorder) => void,
    ) => {
      await s.attendance.recordAttendance(
        ahmed,
        matchId,
        { marks: players.map((personId) => ({ personId, status: "present" })) },
        { leads: true, corrects: false },
      );
      await s.matches.setMatch(ahmed, matchId, tools, {
        format: { key: "football_7" },
        formation: { key: "football_7-2-3-1" },
      });
      const events: RecordMatchEventsInput["events"] = [];
      const add: Recorder = (minute, tool, type, payload = {}, correction) => {
        const occurredAt = start + minute * MIN;
        // Corrected later than it happened: the event's ID says when.
        const made = correction ? start + correction.madeAt * MIN : occurredAt;
        const eventId = uuidv7(made + events.length);
        events.push({
          id: eventId,
          tool,
          type,
          payload,
          replacesEventId: correction?.replaces ?? null,
          occurredAt: new Date(occurredAt).toISOString(),
        });
        return eventId;
      };
      const positions = ["gk", "lb", "rb", "lm", "cm", "rm", "st"];
      const first = players.filter((_, i) => i !== bench);
      add(-10, "clock", "keeper_claimed", { takeover: false });
      add(-10, "playing_time", "keeper_claimed", { takeover: false });
      add(-10, "score", "keeper_claimed", { takeover: false });
      add(-5, "playing_time", "lineup_changed", {
        changes: positions.map((positionId, i) => ({ positionId, personId: first[i] ?? null })),
      });
      add(0, "clock", "period_started", { period: 1 });
      add(20, "clock", "period_ended");
      add(25, "clock", "period_started", { period: 2 });
      add(45, "clock", "period_ended");
      add(50, "clock", "period_started", { period: 3 });
      add(70, "clock", "match_finished");
      more(add);
      await s.matches.recordEvents(ahmed, matchId, tools, {
        deviceId,
        sentAt: new Date().toISOString(),
        events,
      });
    };

    const lastWeek = now - 9 * DAY;
    await match(DEMO_MATCH_IDS.lastWeek, "Hemmamatch mot Åbro BK", "Åbro BK", lastWeek);
    await document(DEMO_MATCH_IDS.lastWeek, lastWeek, 1, (add) => {
      add(12, "score", "scored", { side: "own", points: 1 });
      add(38, "score", "scored", { side: "opponent", points: 1 });
      add(9, "playing_time", "lineup_changed", {
        changes: [{ positionId: "st", personId: players[1]! }],
      });
      add(25, "playing_time", "lineup_changed", {
        changes: [{ positionId: "lb", personId: players.at(-1)! }],
      });
    });

    const thisWeek = now - 2 * DAY;
    await match(DEMO_MATCH_IDS.thisWeek, "Hemmamatch mot Lindby IF", "Lindby IF", thisWeek);
    await document(DEMO_MATCH_IDS.thisWeek, thisWeek, 7, (add) => {
      add(8, "score", "scored", { side: "own", points: 1 });
      add(29, "score", "scored", { side: "opponent", points: 1 });
      add(58, "score", "scored", { side: "own", points: 1 });
      const change = { changes: [{ positionId: "cm", personId: players[7]! }] };
      const tooLate = add(33, "playing_time", "lineup_changed", change);
      add(30, "playing_time", "lineup_changed", change, { madeAt: 47, replaces: tooLate });
      add(61, "playing_time", "person_off", { personId: players[3]!, sentOff: true });
    });

    // Two written notes, one of them for the team's other coaches.
    for (const [minute, shared, text] of [
      [18, true, "Vi vinner bollen högt upp när mittfältet kliver samtidigt. Behåll det."],
      [52, false, "Prova en trea bak nästa match."],
    ] as const) {
      const at = thisWeek + minute * MIN;
      await s.matchNotes.put(ahmed, DEMO_MATCH_IDS.thisWeek, tools, uuidv7(at), {
        text,
        shared,
        occurredAt: new Date(at).toISOString(),
        sentAt: new Date().toISOString(),
      });
    }

    await match(
      DEMO_MATCH_IDS.today,
      "Hemmamatch mot Västerskogs IK",
      "Västerskogs IK",
      now + 60 * MIN,
    );

    const svk = (persona: string): TenantContext => ({
      ...as(persona),
      clubId: id("svk"),
    });
    const erik = svk("erik");
    for (const [context, team, forms] of [
      [svk("sara"), "svk-minivolley", ["kidsvolley_2"]],
      [erik, "svk-f2017", ["volleyball_4v4_5", "volleyball_4v4_4"]],
      [svk("johan"), "svk-herr", ["volleyball", "beach_volleyball"]],
    ] as const) {
      await s.matches.setGroupFormats(context, id(team), {
        formats: forms.map((key) => ({ key })),
      });
    }
    await s.matches.setRuleNote(svk("anna"), "volleyball_4v4_5", {
      note: "Hos oss räknar lagen själva poängen. Är ni oense spelas bollen om.",
    });
    // No answers asked for: they are there for the documentation.
    const played = now - 4 * DAY;
    for (const [matchId, opponent, start] of [
      [DEMO_MATCH_IDS.volleyballToday, "Norrby VK", now + 90 * MIN],
      [DEMO_MATCH_IDS.volleyballPlayed, "Kustens VK", played],
    ] as const) {
      await s.activities.createActivity(
        erik,
        id("svk-f2017"),
        {
          kind: "match",
          title: `Hemmamatch mot ${opponent}`,
          opponent,
          homeAway: "home",
          responseMode: "none",
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(start + 60 * MIN).toISOString(),
        },
        { id: matchId },
      );
    }
    const volleyTools = new Map([
      [id("svk-f2017"), ["clock", "playing_time", "score", "notes"] as const],
    ]);
    await s.matches.setMatch(erik, DEMO_MATCH_IDS.volleyballPlayed, volleyTools, {
      format: { key: "volleyball_4v4_5" },
      formation: { key: "volleyball_4v4_5-basic" },
      way: "two_sets",
    });
    const six = [
      id("elsa"),
      id("maja"),
      id("alva"),
      ...(core.generated.get("svk-f2017") ?? []),
    ].slice(0, 6);
    const events: RecordMatchEventsInput["events"] = [];
    const add = (seconds: number, tool: string, type: string, payload = {}) => {
      const at = played + seconds * 1000;
      events.push({
        id: uuidv7(at + events.length),
        tool,
        type,
        payload,
        replacesEventId: null,
        occurredAt: new Date(at).toISOString(),
      });
    };
    for (const tool of ["clock", "playing_time", "score"]) {
      add(-300, tool, "keeper_claimed", { takeover: false });
    }
    // Won 25–17 and lost 21–25: a rally every 20 seconds ("o" is ours).
    const sets = [
      { from: 0, serves: "own", rallies: "ooxoxxooooxo".repeat(3) + "xxxxxo" },
      { from: 1200, serves: "opponent", rallies: "xoxxoooxxoxx".repeat(3) + "oooxooxoxx" },
    ];
    sets.forEach(({ from, serves, rallies }, i) => {
      add(from - 60, "playing_time", "serving_order_set", {
        period: i + 1,
        serves,
        personIds: six,
        positionIds: [],
      });
      add(from, "clock", "period_started", { period: i + 1 });
      [...rallies].forEach((rally, n) =>
        add(from + 20 * (n + 1), "score", "scored", {
          side: rally === "o" ? "own" : "opponent",
          points: 1,
        }),
      );
      const end = from + 20 * rallies.length + 5;
      add(end, "clock", i === 0 ? "period_ended" : "match_finished");
    });
    await s.matches.recordEvents(erik, DEMO_MATCH_IDS.volleyballPlayed, volleyTools, {
      deviceId: uuidv7(played - DAY),
      sentAt: new Date().toISOString(),
      events,
    });
  },
};

type Recorder = (
  minute: number,
  tool: string,
  type: string,
  payload?: Record<string, unknown>,
  correction?: { madeAt: number; replaces: string },
) => string;
