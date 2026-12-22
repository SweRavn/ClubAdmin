// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { matchClock } from "./clock.ts";
import { type MatchEvent, parseMatchEventBody } from "./events.ts";
import {
  atTimeOfDay,
  clockLimits,
  matchTimeline,
  momentAt,
  movedMoment,
  parseClock,
} from "./timeline.ts";

const T0 = Date.parse("2026-12-20T13:00:00.000Z");
const MIN = 60_000;
const PLAYER = "0199d2a0-0000-7000-8000-000000000001";
let made = 0;
const event = (minute: number, type: string, payload: unknown = {}, replaces?: string) => {
  const tool = ["lineup_changed", "person_off"].includes(type) ? "playing_time" : "clock";
  made += 1;
  return {
    ...parseMatchEventBody(tool, type, payload)!,
    id: `e${String(made).padStart(3, "0")}`,
    at: T0 + minute * MIN,
    madeAt: T0 + 200 * MIN + made,
    deviceId: "d",
    replacesEventId: replaces ?? null,
  };
};
const lineup = { changes: [{ positionId: "gk", personId: PLAYER }] };

// Two halves of 25 minutes; the first with a stop of three minutes and two added.
const before = event(-5, "lineup_changed", lineup);
const start = event(0, "period_started", { period: 1 });
const stop = event(10, "clock_stopped");
const resume = event(13, "clock_resumed");
const end = event(30, "period_ended");
const second = event(40, "period_started", { period: 2 });
const sub = event(45, "lineup_changed", lineup);
const finish = event(65, "match_finished");
const all = [before, start, stop, resume, end, second, sub, finish];
const clock = matchClock(all);
const entries = matchTimeline(all, clock, 1500);
const entry = (e: MatchEvent) => entries.find((x) => x.event.id === e.id)!;

describe("matchTimeline", () => {
  it("gives every event its period, its time in it and the match minute", () => {
    expect(entries.map((e) => e.event.id)).toEqual(all.map((e) => e.id));
    expect(entry(before)).toMatchObject({ period: 0, minute: null });
    expect(entry(end)).toMatchObject({ period: 1, periodMs: 27 * MIN });
    expect(entry(end).minute!.added).toBeGreaterThan(0);
    expect(entry(sub)).toMatchObject({ period: 2, periodMs: 5 * MIN });
    expect(entry(sub).minute).toEqual({ minute: 31, added: 0 });
  });

  it("shows a corrected event once, at its new time, and not what was taken back", () => {
    const moved = event(48, "lineup_changed", lineup, sub.id);
    const gone = { ...event(0, "voided", {}, before.id), tool: "playing_time" } as MatchEvent;
    const events = matchTimeline([...all, moved, gone], clock, 1500).map((e) => e.event.id);
    expect(events).toContain(moved.id);
    expect(events).not.toContain(sub.id);
    expect(events).not.toContain(before.id);
  });
});

describe("moving on the match clock", () => {
  it("finds when the clock showed a time, across a stop", () => {
    expect(momentAt(clock, 1, 9 * MIN)).toBe(T0 + 9 * MIN);
    expect(momentAt(clock, 1, 12 * MIN)).toBe(T0 + 15 * MIN);
    expect(momentAt(clock, 1, 99 * MIN)).toBe(end.at);
    expect(momentAt(clock, 3, 0)).toBeNull();
  });

  it("moves a substitution by played time, and a clock event between its neighbours", () => {
    const now = T0 + 100 * MIN;
    expect(movedMoment(entries, clock, entry(sub), sub.at, -10 * MIN, now)).toBe(second.at);
    expect(clockLimits(entries, end.id)).toEqual({
      after: resume.at + 1000,
      before: second.at - 1000,
    });
    expect(movedMoment(entries, clock, entry(end), end.at, 60 * MIN, now)).toBe(second.at - 1000);
    expect(movedMoment(entries, clock, entry(finish), finish.at, 60 * MIN, now)).toBe(now);
  });
});

describe("typed times", () => {
  it("reads minutes and seconds", () => {
    expect(parseClock("12:05")).toBe(725_000);
    expect(parseClock(" 12 ")).toBe(720_000);
    for (const bad of ["", "12:60", "tolv", "-1"]) expect(parseClock(bad)).toBeNull();
  });

  it("reads a time of day as the moment nearest the event, also past midnight", () => {
    expect(atTimeOfDay(T0, "14:00:00", "14:02:10")).toBe(T0 + 130_000);
    expect(atTimeOfDay(T0 + 400, "14:00:00", "13:59")).toBe(T0 - MIN);
    expect(atTimeOfDay(T0, "23:58:00", "00:01:00")).toBe(T0 + 3 * MIN);
    for (const bad of ["25:00", "14", ""]) expect(atTimeOfDay(T0, "14:00", bad)).toBeNull();
  });
});
