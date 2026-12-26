// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { clockSteps, deviceClockOffset, matchClock, matchMinute, playedMs } from "./clock.ts";
import { type MatchEvent, type MatchEventBody, parseMatchEventBody, toolLog } from "./events.ts";
import { type MatchFormationCopy, SHIPPED_MATCH_FORMATS, shippedMatchFormat } from "./formats.ts";
import { playingTime } from "./playing-time.ts";

const T0 = Date.UTC(2026, 4, 9, 10, 0, 0);
const MIN = 60_000;
const uuid = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [anna, bo, cia, dan] = [1, 2, 3, 4].map((n) => uuid(900 + n)) as [
  string,
  string,
  string,
  string,
];

/** A log in the order it is written; times in minutes from the match's start. */
function log(deviceId = "a") {
  const events: MatchEvent[] = [];
  let n = 0;
  const add = (
    minutes: number,
    body: MatchEventBody,
    more: { deviceId?: string; replaces?: string; madeAt?: number } = {},
  ): string => {
    const id = uuid(++n);
    events.push({
      ...body,
      id,
      at: T0 + minutes * MIN,
      madeAt: T0 + (more.madeAt ?? minutes) * MIN,
      deviceId: more.deviceId ?? deviceId,
      replacesEventId: more.replaces ?? null,
    });
    return id;
  };
  return {
    events,
    add,
    clock: (
      minutes: number,
      type: "clock_stopped" | "clock_resumed" | "period_ended" | "match_finished",
      more?: Parameters<typeof add>[2],
    ) => add(minutes, { tool: "clock", type, payload: {} }, more),
    period: (minutes: number, period: number, more?: Parameters<typeof add>[2]) =>
      add(minutes, { tool: "clock", type: "period_started", payload: { period } }, more),
    lineup: (
      minutes: number,
      changes: Record<string, string | null>,
      more?: Parameters<typeof add>[2],
    ) =>
      add(
        minutes,
        {
          tool: "playing_time",
          type: "lineup_changed",
          payload: {
            changes: Object.entries(changes).map(([positionId, personId]) => ({
              positionId,
              personId,
            })),
          },
        },
        more,
      ),
  };
}

const formation: MatchFormationCopy = {
  id: null,
  key: "football_5-2-2",
  ...(({ name, positions }) => ({ name, positions }))(
    shippedMatchFormat("football_5")!.formations[1]!,
  ),
};
const start = {
  format: shippedMatchFormat("football_5")!.format,
  formation,
  squad: [anna, bo, cia, dan],
};
const minutes = (events: MatchEvent[], personId: string, nowMin: number) =>
  (playingTime(events, start, T0 + nowMin * MIN).players.get(personId)?.ms ?? 0) / MIN;

describe("shipped formats", () => {
  it("are valid, with unique keys and a goalkeeper at most once", () => {
    const keys = SHIPPED_MATCH_FORMATS.flatMap((f) => [f.key, ...f.formations.map((x) => x.key)]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(SHIPPED_MATCH_FORMATS.map((f) => f.key)).toContain("volleyball");
    for (const f of SHIPPED_MATCH_FORMATS) {
      for (const x of f.formations) {
        expect(x.positions.filter((p) => p.goalkeeper).length).toBeLessThanOrEqual(1);
      }
    }
  });

  it("leave room for a thumb: no two positions closer than 48 dp on a small phone", () => {
    for (const f of SHIPPED_MATCH_FORMATS) {
      for (const x of f.formations) {
        for (const [i, a] of x.positions.entries()) {
          for (const b of x.positions.slice(i + 1)) {
            // A pitch 328 dp wide and 1.3 times as high.
            const apart = Math.max(Math.abs(a.x - b.x) * 328, Math.abs(a.y - b.y) * 426);
            expect(apart, `${x.key}: ${a.id} and ${b.id}`).toBeGreaterThanOrEqual(48);
          }
        }
      }
    }
  });
});

describe("payloads", () => {
  it("are checked by tool and type", () => {
    expect(parseMatchEventBody("clock", "period_started", { period: 1 })).not.toBeNull();
    expect(parseMatchEventBody("clock", "period_started", {})).toBeNull();
    expect(parseMatchEventBody("clock", "lineup_changed", {})).toBeNull();
    expect(parseMatchEventBody("toString", "x", {})).toBeNull();
    expect(parseMatchEventBody("clock", "constructor", {})).toBeNull();
    // No room for why someone went off: an injury is health data.
    expect(
      parseMatchEventBody("playing_time", "person_off", {
        personId: anna,
        sentOff: false,
        reason: "injury",
      }),
    ).toBeNull();
    expect(
      parseMatchEventBody("playing_time", "lineup_changed", {
        changes: [
          { positionId: "lb", personId: anna },
          { positionId: "rb", personId: anna },
        ],
      }),
    ).toBeNull();
  });
});

describe("the clock", () => {
  it("runs only between start and stop, across periods", () => {
    const l = log();
    l.period(0, 1);
    l.clock(10, "clock_stopped");
    l.clock(12, "clock_resumed");
    l.clock(17, "period_ended");
    l.period(22, 2);
    const running = matchClock(l.events);
    expect(running).toMatchObject({ status: "running", period: 2 });
    expect(playedMs(running, T0 + 25 * MIN)).toBe(18 * MIN);
    expect(playedMs(running, T0 + 25 * MIN, 1)).toBe(15 * MIN);
    l.clock(37, "match_finished");
    const done = matchClock(l.events);
    expect(done).toMatchObject({ status: "finished", finishedAt: T0 + 37 * MIN });
    // Whenever it is looked at: the app may have been closed for a day.
    expect(playedMs(done, T0 + 2000 * MIN)).toBe(30 * MIN);
  });

  it("does not depend on the order events arrive in", () => {
    const l = log();
    l.period(0, 1);
    l.clock(15, "period_ended");
    l.period(20, 2);
    const forwards = matchClock(l.events);
    expect(matchClock([...l.events].reverse())).toEqual(forwards);
  });

  it("ignores events that make no sense where they stand", () => {
    const l = log();
    l.clock(0, "clock_resumed");
    l.clock(1, "match_finished");
    l.period(2, 1);
    l.period(3, 1);
    l.clock(4, "clock_resumed");
    expect(matchClock(l.events)).toMatchObject({ status: "running", startedAt: T0 + 2 * MIN });
    expect(matchClock(l.events).runs).toHaveLength(1);
  });

  it("gives the match minute as it is said", () => {
    const l = log();
    l.period(0, 1);
    l.clock(47, "period_ended");
    l.period(60, 2);
    const clock = matchClock(l.events);
    const at = (m: number) => matchMinute(clock, 2700, T0 + m * MIN);
    expect(at(-1)).toBeNull();
    expect(at(0)).toEqual({ period: 1, minute: 1, added: 0 });
    expect(at(33.5)).toEqual({ period: 1, minute: 34, added: 0 });
    expect(at(46.5)).toEqual({ period: 1, minute: 45, added: 2 });
    expect(at(60)).toEqual({ period: 2, minute: 46, added: 0 });
    expect(matchMinute(clock, null, T0)).toBeNull();
  });

  it("offers the next step first", () => {
    const football = { periodCount: 2, clockStops: false };
    const hockey = { periodCount: 3, clockStops: true };
    expect(clockSteps({ status: "not_started", period: 0 }, football)).toEqual(["start"]);
    expect(clockSteps({ status: "running", period: 1 }, football)[0]).toBe("end_period");
    expect(clockSteps({ status: "running", period: 1 }, hockey)[0]).toBe("stop");
    expect(clockSteps({ status: "break", period: 1 }, football)[0]).toBe("next_period");
    expect(clockSteps({ status: "break", period: 2 }, football)[0]).toBe("finish");
    expect(clockSteps({ status: "finished", period: 2 }, football)).toEqual([]);
  });
});

describe("a device's wrong clock", () => {
  it("is corrected when it is wrong, not when the network is slow", () => {
    expect(deviceClockOffset(T0, T0 - 3_000)).toBe(0);
    expect(deviceClockOffset(T0, T0 + 10 * MIN)).toBe(-10 * MIN);
  });

  it("keeps the same correction for a device, so its events stay in order", () => {
    const first = deviceClockOffset(T0, T0 + 10 * MIN);
    expect(deviceClockOffset(T0 + 4_000, T0 + 10 * MIN, first)).toBe(first);
    // The phone's clock was set right in between.
    expect(deviceClockOffset(T0, T0, first)).toBe(0);
  });
});

describe("corrections", () => {
  it("move, replace and take back an event; the last one stands", () => {
    const l = log();
    const kickOff = l.period(3, 1);
    l.period(0, 1, { replaces: kickOff, madeAt: 5 });
    expect(matchClock(l.events).startedAt).toBe(T0);
    l.period(1, 1, { replaces: kickOff, madeAt: 6 });
    expect(matchClock(l.events).startedAt).toBe(T0 + MIN);
    l.clock(0, "clock_stopped");
    l.add(0, { tool: "clock", type: "voided", payload: {} }, { replaces: kickOff, madeAt: 7 });
    expect(matchClock(l.events).status).toBe("not_started");
  });

  it("survive a loop of replacements", () => {
    const l = log();
    l.period(0, 1, { replaces: uuid(2) });
    l.period(0, 1, { replaces: uuid(1) });
    expect(() => matchClock(l.events)).not.toThrow();
  });
});

describe("one keeper at a time", () => {
  const claim = (takeover: boolean): MatchEventBody => ({
    tool: "clock",
    type: "keeper_claimed",
    payload: { takeover },
  });

  it("uses the keeper's clock and shows the other device's to accept", () => {
    const l = log("a");
    l.add(0, claim(false));
    l.period(0, 1);
    l.add(0.1, claim(false), { deviceId: "b" });
    const other = l.period(0.2, 2, { deviceId: "b" });
    const clock = matchClock(l.events);
    expect(clock).toMatchObject({ keeper: "a", period: 1 });
    expect(clock.conflicts.map((e) => e.id)).toEqual([other]);
    l.add(1, { tool: "clock", type: "accepted", payload: { eventId: other } });
    expect(matchClock(l.events)).toMatchObject({ period: 2, conflicts: [] });
  });

  it("lets the keeper settle that another device's event does not count", () => {
    const l = log("a");
    l.add(0, claim(false));
    l.period(0, 1);
    const other = l.period(1, 2, { deviceId: "b" });
    l.add(1, { tool: "clock", type: "dismissed", payload: { eventId: other } });
    expect(matchClock(l.events)).toMatchObject({ period: 1, conflicts: [] });
  });

  it("lets nobody but the keeper accept", () => {
    const l = log("a");
    l.add(0, claim(false));
    l.period(0, 1);
    const other = l.period(1, 2, { deviceId: "b" });
    l.add(1, { tool: "clock", type: "accepted", payload: { eventId: other } }, { deviceId: "b" });
    expect(matchClock(l.events).period).toBe(1);
  });

  it("follows a takeover, and keeps what the first keeper did, corrections too", () => {
    const l = log("a");
    l.add(0, claim(false));
    const kickOff = l.period(2, 1);
    l.period(0, 1, { replaces: kickOff, madeAt: 3 });
    l.add(10, claim(true), { deviceId: "b" });
    l.clock(15, "period_ended", { deviceId: "b" });
    // The first phone, offline, did not know.
    const late = l.clock(16, "clock_stopped");
    const clock = matchClock(l.events);
    expect(clock).toMatchObject({ keeper: "b", status: "break", startedAt: T0 });
    expect(playedMs(clock, T0 + 60 * MIN)).toBe(15 * MIN);
    expect(clock.conflicts.map((e) => e.id)).toEqual([late]);
  });

  it("does not let another device's correction hide the original", () => {
    const l = log("a");
    l.add(0, claim(false));
    const kickOff = l.period(0, 1);
    l.add(5, { tool: "clock", type: "voided", payload: {} }, { deviceId: "b", replaces: kickOff });
    const { events, conflicts } = toolLog(l.events, "clock");
    expect(events.map((e) => e.id)).toEqual([kickOff]);
    expect(conflicts).toHaveLength(1);
  });
});

describe("playing time", () => {
  it("counts only while the clock runs, to the second", () => {
    const l = log();
    l.lineup(-10, { lb: anna, rb: bo });
    l.period(0, 1);
    l.lineup(7.25, { lb: cia });
    l.clock(10, "clock_stopped");
    l.clock(12, "clock_resumed");
    l.clock(15, "period_ended");
    // On in the break: from the next period's start.
    l.lineup(17, { rb: anna });
    l.period(20, 2);
    expect(minutes(l.events, anna, 25)).toBe(12.25);
    expect(minutes(l.events, bo, 25)).toBe(13);
    expect(minutes(l.events, cia, 25)).toBe(10.75);
    const state = playingTime(l.events, start, T0 + 25 * MIN);
    expect(state.players.get(anna)).toMatchObject({ periods: 2, started: true, positionId: "rb" });
    expect(state.players.get(bo)).toMatchObject({ periods: 1, started: true, positionId: null });
    expect(state.players.get(cia)).toMatchObject({ periods: 2, started: false });
    expect(state.players.get(dan)).toMatchObject({ ms: 0, periods: 0, started: false });
  });

  it("swaps two on the pitch without a gap, and moves one to an empty place", () => {
    const l = log();
    l.lineup(0, { lb: anna, rb: bo });
    l.period(0, 1);
    l.lineup(5, { lb: bo, rb: anna });
    l.lineup(6, { lst: anna });
    const state = playingTime(l.events, start, T0 + 10 * MIN);
    expect(state.lineup.get("lb")).toBe(bo);
    expect(state.lineup.get("rb")).toBeNull();
    expect(state.lineup.get("lst")).toBe(anna);
    expect(minutes(l.events, anna, 10)).toBe(10);
    expect(minutes(l.events, bo, 10)).toBe(10);
  });

  it("substitutes several at the same second", () => {
    const l = log();
    l.lineup(0, { lb: anna, rb: bo });
    l.period(0, 1);
    l.lineup(4, { lb: cia, rb: dan });
    for (const id of [anna, bo, cia, dan]) {
      expect(minutes(l.events, id, 8)).toBe(4);
    }
  });

  it("takes someone off, and keeps a player who was sent off out", () => {
    const l = log();
    l.lineup(0, { lb: anna, rb: bo });
    l.period(0, 1);
    l.add(3, {
      tool: "playing_time",
      type: "person_off",
      payload: { personId: anna, sentOff: true },
    });
    l.lineup(5, { lb: anna });
    const state = playingTime(l.events, start, T0 + 9 * MIN);
    expect(state.players.get(anna)).toMatchObject({ ms: 3 * MIN, sentOff: true, positionId: null });
    expect(state.lineup.get("lb")).toBeNull();
  });

  it("leaves positions the match's formation lacks", () => {
    const l = log();
    l.lineup(0, { lb: anna, cam: bo });
    const state = playingTime(l.events, start, T0);
    expect(state.lineup.get("lb")).toBe(anna);
    expect(state.players.get(bo)?.positionId).toBeNull();
  });

  it("keeps everyone's time through a change of formation", () => {
    const l = log();
    l.lineup(0, { lb: anna, rst: bo });
    l.period(0, 1);
    const next = shippedMatchFormat("football_5")!.formations[0]!;
    l.add(5, {
      tool: "playing_time",
      type: "formation_changed",
      payload: {
        formation: { id: null, key: next.key, name: next.name, positions: next.positions },
        lineup: [{ positionId: "cb", personId: anna }],
      },
    });
    const state = playingTime(l.events, start, T0 + 8 * MIN);
    expect(state.formation.key).toBe(next.key);
    expect([...state.lineup.keys()]).toEqual(next.positions.map((p) => p.id));
    expect(state.players.get(anna)).toMatchObject({ ms: 8 * MIN, positionId: "cb" });
    expect(state.players.get(bo)).toMatchObject({ ms: 5 * MIN, positionId: null });
  });

  it("follows a corrected time and an undone substitution", () => {
    const l = log();
    l.lineup(0, { lb: anna });
    l.period(0, 1);
    const change = l.lineup(6, { lb: bo });
    l.lineup(4, { lb: bo }, { replaces: change, madeAt: 7 });
    expect(minutes(l.events, anna, 10)).toBe(4);
    l.add(
      8,
      { tool: "playing_time", type: "voided", payload: {} },
      { replaces: change, madeAt: 8 },
    );
    expect(minutes(l.events, anna, 10)).toBe(10);
    expect(minutes(l.events, bo, 10)).toBe(0);
  });

  it("counts sets", () => {
    const l = log();
    l.lineup(0, { lb: anna });
    l.period(0, 1);
    l.clock(20, "period_ended");
    l.period(23, 2);
    l.lineup(30, { lb: bo });
    l.clock(45, "period_ended");
    l.period(47, 3);
    const state = playingTime(l.events, start, T0 + 50 * MIN);
    expect(state.players.get(anna)?.periods).toBe(2);
    expect(state.players.get(bo)?.periods).toBe(2);
  });

  it("adds and removes people from the squad", () => {
    const l = log();
    const guest = uuid(999);
    l.add(0, { tool: "playing_time", type: "squad_added", payload: { personIds: [guest] } });
    l.add(0, { tool: "playing_time", type: "squad_removed", payload: { personId: dan } });
    const { players } = playingTime(l.events, start, T0);
    expect(players.has(guest)).toBe(true);
    expect(players.has(dan)).toBe(false);
  });

  it("answers within a frame at 500 events", () => {
    const l = log();
    l.period(0, 1);
    for (let i = 0; i < 500; i++) l.lineup(i / 10, { lb: [anna, bo, cia, dan][i % 4]! });
    playingTime(l.events, start, T0 + 60 * MIN);
    // The fastest of 20: what the code costs, not what else the machine did meanwhile.
    const times = Array.from({ length: 20 }, () => {
      const from = performance.now();
      playingTime(l.events, start, T0 + 60 * MIN);
      return performance.now() - from;
    });
    // About a tenth of the 100 ms a tap may take on the reference phone,
    // which is some five times slower than this machine.
    expect(Math.min(...times)).toBeLessThan(16);
  });
});
