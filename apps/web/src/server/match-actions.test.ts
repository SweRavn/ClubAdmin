// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { formatOf, formatReference, MATCH_ACTIONS, positionsOf } from "./match-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe("match actions", () => {
  it("reads a sport in time and one in sets", () => {
    const typed = { name: "Kin-ball", periodCount: "3", playersOnPitch: "4", pitch: "plain" };
    expect(formatOf(form({ ...typed, periodMinutes: "13", clockStops: "on" }))).toEqual({
      format: {
        name: "Kin-ball",
        sport: "Kin-ball",
        periodKind: "time",
        periodCount: 3,
        periodSeconds: 780,
        clockStops: true,
        playersOnPitch: 4,
        pitch: "plain",
        minOnPitch: 4,
      },
    });
    expect(formatOf(form({ ...typed, periodKind: "set", periodMinutes: "13" }))).toMatchObject({
      format: { periodKind: "set", periodSeconds: null, clockStops: false },
    });
    expect(formatOf(form({ name: "", periodCount: "x" }))).toEqual({
      fields: {
        name: "required",
        periodCount: "required",
        periodMinutes: "required",
        playersOnPitch: "required",
      },
    });
  });

  it("reads the points of a set as one way to play", () => {
    const typed = { name: "Kin-ball", periodKind: "set", periodCount: "5", playersOnPitch: "4" };
    const read = (more: Record<string, string>) => {
      const result = formatOf(form({ ...typed, ...more }));
      return "format" in result ? result.format : result;
    };
    expect(read({ points: "11", lastPoints: "7", lead: "2", minOnPitch: "3" })).toMatchObject({
      minOnPitch: 3,
      ways: [{ periodCount: 5, points: 11, lastPoints: 7, lead: 2, setsToWin: 3 }],
    });
    expect(read({ points: "11", allSets: "on" })).toMatchObject({
      ways: [{ lastPoints: 11, lead: 1, setsToWin: null }],
    });
    expect(read({})).not.toHaveProperty("ways");
    expect(read({ points: "11", periodKind: "time", periodMinutes: "9" })).not.toHaveProperty(
      "ways",
    );
    expect(read({ minOnPitch: "5" })).toEqual({ fields: { minOnPitch: "invalid" } });
  });

  it("keeps a team's forms in order, and a note on a form's rules", () => {
    const team = MATCH_ACTIONS["group-match-formats"]!;
    const own = `id:${GROUP}`;
    expect(
      team.call(form({ groupId: GROUP, formats: `key:volleyball_4v4_5 ${own}` })),
    ).toMatchObject({
      path: `/api/v1/groups/${GROUP}/match-formats`,
      body: { formats: [{ key: "volleyball_4v4_5" }, { id: GROUP }] },
    });
    expect(team.call(form({ groupId: GROUP, formats: "" }))).toMatchObject({
      body: { formats: [] },
    });
    expect(team.call(form({ groupId: GROUP, formats: "x:1" }))).toBeNull();
    const note = MATCH_ACTIONS["match-rule-note"]!;
    expect(note.call(form({ clubId: CLUB, format: "key:volleyball", note: " " }))).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/match-formats/volleyball/rules`,
      body: { note: null },
    });
    expect(note.call(form({ clubId: CLUB, format: "../roles", note: "x" }))).toBeNull();
  });

  const rows = {
    "p0-id": "gk",
    "p0-label": "MV",
    "p0-name": "Målvakt",
    "p0-x": "50",
    "p0-y": "93",
    "p1-id": "p2",
    "p1-label": "A",
    "p1-name": "Anfallare",
    "p1-x": "0",
    "p1-y": "100",
  };
  it("reads positions as percent of the pitch, and says what is wrong per field", () => {
    expect(positionsOf(form({ ...rows, goalkeeper: "0" }))).toEqual({
      positions: [
        { id: "gk", label: "MV", name: "Målvakt", x: 0.5, y: 0.93, goalkeeper: true },
        { id: "p2", label: "A", name: "Anfallare", x: 0, y: 1, goalkeeper: false },
      ],
    });
    expect(positionsOf(form({ ...rows, "p1-x": "101", "p0-name": "" }))).toEqual({
      fields: { "p1-x": "invalid", "p0-name": "required" },
    });
  });

  it("keeps a team's formation at the team and the club's at the club", () => {
    const create = MATCH_ACTIONS["match-formation-create"]!;
    const typed = { ...rows, clubId: CLUB, name: "Låg", format: "key:football_5" };
    expect(create.call(form({ ...typed, groupId: GROUP }))).toMatchObject({
      path: `/api/v1/groups/${GROUP}/match-formations`,
      body: { format: { key: "football_5" }, name: "Låg" },
    });
    expect(create.call(form({ ...typed, groupId: "" }))).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/match-formations`,
    });
    expect(create.call(form({ ...typed, groupId: "../x" }))).toBeNull();
    expect(create.call(form({ ...typed, name: "" }))).toMatchObject({
      fields: { name: "required" },
    });
  });

  it("only takes references it wrote itself", () => {
    expect(formatReference(`id:${CLUB}`)).toEqual({ id: CLUB });
    expect(formatReference("key:football_5")).toEqual({ key: "football_5" });
    expect(formatReference("id:1")).toBeNull();
    expect(formatReference("key:../x")).toBeNull();
  });
});

describe("the timeline's corrections", () => {
  const T0 = Date.parse("2026-12-20T13:00:00.000Z");
  const MIN = 60_000;
  const correct = MATCH_ACTIONS["match-event-correct"]!;
  const event = {
    activityId: CLUB,
    eventId: GROUP,
    tool: "playing_time",
    type: "lineup_changed",
    payload: '{"changes":[]}',
    at: String(T0 + 9 * MIN),
    shown: "9:00",
    // Ten minutes, a stop of three, and seventeen more.
    runs: `${T0}-${T0 + 10 * MIN},${T0 + 13 * MIN}-${T0 + 30 * MIN}`,
  };
  const body = (values: Record<string, string>) =>
    (correct.call(form(values)) as { body: { events: Record<string, unknown>[] } }).body.events;

  it("moves an event by the period clock, as a new event that replaces it", () => {
    const events = body({ ...event, time: "12:00", claim: "true" });
    expect(events).toMatchObject([
      { type: "keeper_claimed", payload: { takeover: true } },
      {
        type: "lineup_changed",
        payload: { changes: [] },
        occurredAt: new Date(T0 + 15 * MIN).toISOString(),
        replacesEventId: GROUP,
      },
    ]);
    expect(String(events[0]!.id) < String(events[1]!.id)).toBe(true);
    expect(body({ ...event, time: "12", claim: "false" })).toHaveLength(1);
    for (const time of ["", "tolv", "12:60"]) {
      expect(correct.call(form({ ...event, time }))).toMatchObject({
        fields: { time: "match_time_invalid" },
      });
    }
  });

  it("moves the clock by the time of day, between its neighbours", () => {
    const end = {
      ...event,
      tool: "clock",
      type: "period_ended",
      payload: "{}",
      at: String(T0 + 30 * MIN),
      shown: "14:30:00",
      after: String(T0 + 13 * MIN),
      before: String(T0 + 40 * MIN),
    };
    expect(body({ ...end, time: "14:28:30" })[0]).toMatchObject({
      occurredAt: new Date(T0 + 28.5 * MIN).toISOString(),
    });
    expect(correct.call(form({ ...end, time: "14:05" }))).toMatchObject({
      fields: { time: "match_time_order" },
    });
    expect(correct.call(form({ ...end, time: "28" }))).toMatchObject({
      fields: { time: "invalid_time" },
    });
  });

  it("takes an event away, and says when the API refused", () => {
    expect(body({ ...event, remove: "1" })).toMatchObject([
      { type: "voided", payload: {}, replacesEventId: GROUP },
    ]);
    const done = (status: string) => correct.done(form(event), { results: [{ status }] });
    expect(done("stored")).toBe(`/activities/${CLUB}/match?saved=1`);
    expect(done("refused")).toBe(`/activities/${CLUB}/match?error=match_event_refused`);
  });
});

describe("written notes", () => {
  it("need a text when new, and may lose it when there is a recording", () => {
    const add = MATCH_ACTIONS["match-note-add"]!;
    expect(add.call(form({ activityId: CLUB, text: " " }))).toMatchObject({
      fields: { text: "required" },
    });
    expect(add.call(form({ activityId: CLUB, text: "Bra press", shared: "on" }))).toMatchObject({
      method: "PUT",
      body: { text: "Bra press", shared: true },
    });
    const note = { activityId: CLUB, noteId: GROUP, occurredAt: "2026-12-20T13:00:00.000Z" };
    expect(
      MATCH_ACTIONS["match-note-update"]!.call(form({ ...note, text: "", shared: "false" })),
    ).toMatchObject({ body: { text: null, shared: false, occurredAt: note.occurredAt } });
  });

  it("are switched on and off apart from playing time", () => {
    const settings = MATCH_ACTIONS["update-club-match-settings"]!;
    expect(settings.call(form({ clubId: CLUB, matchNotes: "false" }))).toMatchObject({
      body: { matchNotes: false },
    });
    expect(settings.call(form({ clubId: CLUB, matchNotes: "x" }))).toBeNull();
  });
});
