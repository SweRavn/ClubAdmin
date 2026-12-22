// SPDX-License-Identifier: AGPL-3.0-only
// The score (P3.22 part C): per period, in sets, corrected, and kept by one
// phone; the clock and the playing time do not notice it.
import { describe, expect, it } from "vitest";

import { matchClock } from "./clock.ts";
import type { MatchEvent, MatchEventBody } from "./events.ts";
import { matchScore, scorePoints } from "./score.ts";
import { matchTimeline } from "./timeline.ts";

const MIN = 60_000;
let n = 0;
const event = (
  minute: number,
  body: MatchEventBody,
  over: Partial<Pick<MatchEvent, "deviceId" | "replacesEventId" | "madeAt">> = {},
): MatchEvent => ({
  ...body,
  id: `e${String(n++).padStart(4, "0")}`,
  at: minute * MIN,
  madeAt: minute * MIN,
  deviceId: "a",
  replacesEventId: null,
  ...over,
});
const scored = (minute: number, side: "own" | "opponent", points = 1, over = {}) =>
  event(minute, { tool: "score", type: "scored", payload: { side, points } }, over);
const start = (minute: number, period: number) =>
  event(minute, { tool: "clock", type: "period_started", payload: { period } });
const end = (minute: number) => event(minute, { tool: "clock", type: "period_ended", payload: {} });
const scoreOf = (events: MatchEvent[]) => matchScore(events, matchClock(events));

describe("the score", () => {
  it("is counted in all and per period, a goal in the break to the one before", () => {
    const score = scoreOf([
      start(0, 1),
      scored(5, "own"),
      end(20),
      scored(21, "opponent"),
      start(25, 2),
      scored(30, "own"),
    ]);
    expect(score.total).toEqual({ own: 2, opponent: 1 });
    expect(score.periods).toEqual([
      { period: 1, own: 1, opponent: 1 },
      { period: 2, own: 1, opponent: 0 },
    ]);
  });

  it("gives the sets won, and not the one being played", () => {
    const events = [
      start(0, 1),
      scored(1, "own"),
      end(10),
      start(11, 2),
      scored(12, "opponent"),
      end(20),
      start(21, 3),
      scored(22, "own"),
    ];
    expect(scoreOf(events).sets).toEqual({ own: 1, opponent: 1 });
    const done = [...events, event(30, { tool: "clock", type: "match_finished", payload: {} })];
    expect(scoreOf(done).sets).toEqual({ own: 2, opponent: 1 });
  });

  it("follows corrections: a goal taken back, or moved to another period", () => {
    const wrong = scored(5, "own");
    const early = scored(6, "opponent");
    const events = [
      start(0, 1),
      wrong,
      early,
      end(20),
      start(25, 2),
      event(30, { tool: "score", type: "voided", payload: {} }, { replacesEventId: wrong.id }),
      scored(26, "opponent", 1, { replacesEventId: early.id, madeAt: 40 * MIN }),
    ];
    expect(scoreOf(events)).toMatchObject({
      total: { own: 0, opponent: 1 },
      periods: [
        { period: 1, own: 0, opponent: 0 },
        { period: 2, own: 0, opponent: 1 },
      ],
    });
  });

  it("has one keeper: another phone's goal is a conflict until it is accepted", () => {
    const claim = event(0, {
      tool: "score",
      type: "keeper_claimed",
      payload: { takeover: false },
    });
    const other = scored(5, "own", 1, { deviceId: "b" });
    const events = [start(0, 1), claim, scored(4, "own"), other];
    expect(scoreOf(events)).toMatchObject({ total: { own: 1 }, conflicts: [{ id: other.id }] });
    events.push(event(6, { tool: "score", type: "accepted", payload: { eventId: other.id } }));
    expect(scoreOf(events)).toMatchObject({ total: { own: 2 }, conflicts: [], keeper: "a" });
  });

  it("is in the timeline by the match clock", () => {
    const events = [start(0, 1), scored(5, "own")];
    expect(matchTimeline(events, matchClock(events), 1200).at(-1)).toMatchObject({
      period: 1,
      minute: { minute: 6 },
      event: { type: "scored" },
    });
  });

  it("offers one, two and three points in basketball only", () => {
    expect(scorePoints({ pitch: "basketball" })).toEqual([1, 2, 3]);
    expect(scorePoints({ pitch: "football" })).toEqual([1]);
  });
});
