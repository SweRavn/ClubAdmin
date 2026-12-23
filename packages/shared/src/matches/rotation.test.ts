// SPDX-License-Identifier: AGPL-3.0-only
// Who serves (P3.24 part B), by the rules of each form: "Regelbok 4 mot 4,
// Level 4-7" (resting players come in at the serve, a new server after four
// in a row), junior beach ("Tävlingsbestämmelser Beachvolley 2027" § 8.7),
// FIVB's beach rules (the two take turns) and "Regelbok 2025-28" (six
// rotate, others come in by substitution).
import { describe, expect, it } from "vitest";

import { matchClock } from "./clock.ts";
import { type MatchEvent, type MatchEventBody, parseMatchEventBody } from "./events.ts";
import { type MatchFormatCopy, type MatchFormationCopy, shippedMatchFormat } from "./formats.ts";
import { playingTime } from "./playing-time.ts";
import { matchRotation } from "./rotation.ts";
import type { MatchSide } from "./score.ts";

const MIN = 60_000;
const [A, B, C, D, E, F, G] = Array.from(
  { length: 7 },
  (_, i) => `0199a000-0000-7000-8000-00000000000${i + 1}`,
) as [string, string, string, string, string, string, string];

function game(key: string) {
  const shipped = shippedMatchFormat(key)!;
  const format: MatchFormatCopy = { id: null, key, ...shipped.format };
  const [first] = shipped.formations;
  const formation: MatchFormationCopy = {
    id: null,
    key: first!.key,
    name: first!.name,
    positions: first!.positions,
  };
  const events: MatchEvent[] = [];
  let minute = 0;
  const add = (body: MatchEventBody, over: Partial<MatchEvent> = {}): string => {
    expect(parseMatchEventBody(body.tool, body.type, body.payload)).not.toBeNull();
    minute += 1;
    const id = `e${String(events.length).padStart(4, "0")}`;
    const at = minute * MIN;
    const event: MatchEvent = { ...body, id, at, madeAt: at, deviceId: "a", replacesEventId: null };
    events.push({ ...event, ...over } as MatchEvent);
    return id;
  };
  const clock = () => matchClock(events);
  const time = () => playingTime(events, { format, formation, squad: [] }, minute * MIN);
  return {
    add,
    order: (serves: MatchSide, order: string[], period = 1) => {
      const people = order[0]!.includes("-");
      return add({
        tool: "playing_time",
        type: "serving_order_set",
        payload: {
          period,
          serves,
          personIds: people ? order : [],
          positionIds: people ? [] : order,
        },
      });
    },
    start: (period = 1) => add({ tool: "clock", type: "period_started", payload: { period } }),
    end: () => add({ tool: "clock", type: "period_ended", payload: {} }),
    /** "o" we won the rally, "x" they did. */
    rallies: (text: string) =>
      [...text].map((r) =>
        add({
          tool: "score",
          type: "scored",
          payload: { side: r === "o" ? "own" : "opponent", points: 1 },
        }),
      ),
    place: (changes: Record<string, string | null>) =>
      add({
        tool: "playing_time",
        type: "lineup_changed",
        payload: {
          changes: Object.entries(changes).map(([positionId, personId]) => ({
            positionId,
            personId,
          })),
        },
      }),
    rotation: () => matchRotation(events, { format, formation }, clock()),
    now: () => matchRotation(events, { format, formation }, clock()).now!,
    time,
    lineup: () => Object.fromEntries(time().lineup),
  };
}

describe("four against four", () => {
  it("rotates when the serve is won back, and whoever rests comes in to serve", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D, E, F]);
    g.start();
    expect(g.now()).toMatchObject({ server: A, next: B, resting: [B, C], serving: "own" });
    // A serves at 1; those who come after the resting ones stand before the net.
    expect(g.lineup()).toEqual({ p1: A, p2: D, p3: E, p4: F });
    g.rallies("ox");
    // A served last and is still at the back.
    expect(g.now()).toMatchObject({ server: A, next: B, serving: "opponent" });
    g.rallies("o");
    expect(g.now()).toMatchObject({ server: B, next: C, resting: [C, D], serving: "own" });
    expect(g.lineup()).toEqual({ p1: B, p2: E, p3: F, p4: A });
  });

  it("lets the first in the order serve first also when the opponents begin", () => {
    const g = game("volleyball_4v4_5");
    g.order("opponent", [A, B, C, D]);
    g.start();
    expect(g.now()).toMatchObject({ server: D, next: A, order: [A, B, C, D] });
    g.rallies("xxo");
    expect(g.now()).toMatchObject({ server: A, next: B });
    expect(g.lineup()).toEqual({ p1: A, p2: B, p3: C, p4: D });
  });

  it("rotates before the fifth serve in a row, and says so before it", () => {
    const g = game("volleyball_4v4_4");
    g.order("own", [A, B, C, D, E]);
    g.start();
    g.rallies("oo");
    expect(g.now()).toMatchObject({ server: A, lastServe: false });
    g.rallies("o");
    expect(g.now()).toMatchObject({ server: A, lastServe: true, next: B });
    g.rallies("o");
    expect(g.now()).toMatchObject({ server: B, lastServe: false, serving: "own" });
    // A lost rally after four serves is an ordinary lost serve.
    g.rallies("ooox");
    expect(g.now()).toMatchObject({ server: B, serving: "opponent", lastServe: false });
  });

  it("follows a corrected and an undone rally", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D]);
    g.start();
    const [, lost] = g.rallies("oxo");
    expect(g.now().server).toBe(B);
    // It was our point after all: three won in a row by A.
    g.add(
      { tool: "score", type: "scored", payload: { side: "own", points: 1 } },
      { replacesEventId: lost!, at: 4 * MIN },
    );
    expect(g.now()).toMatchObject({ server: A, lastServe: true });
    const [last] = g.rallies("o");
    expect(g.now().server).toBe(B);
    g.add({ tool: "score", type: "voided", payload: {} }, { replacesEventId: last! });
    expect(g.now().server).toBe(A);
  });

  it("is put right by giving the order again, without a new count for the same server", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D]);
    g.start();
    g.rallies("ooo");
    g.order("own", [A, C, B, D]);
    expect(g.now()).toMatchObject({ server: A, next: C, lastServe: true });
    g.order("own", [C, B, D, A]);
    expect(g.now()).toMatchObject({ server: C, lastServe: false });
    expect(g.rotation().previous).toBeNull();
  });

  it("works with three against four", () => {
    const g = game("volleyball_4v4_6");
    g.order("own", [A, B, C]);
    g.start();
    expect(g.lineup()).toEqual({ p1: A, p2: B, p3: null, p4: C });
    g.rallies("xoxoxo");
    expect(g.now()).toMatchObject({ server: A, resting: [] });
    // A fourth arrives.
    g.place({ p3: D });
    expect(g.now().order).toEqual([A, B, D, C]);
    expect(g.lineup()).toEqual({ p1: A, p2: B, p3: D, p4: C });
  });

  it("lets a substitute take over the turn", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D, E]);
    g.start();
    expect(g.lineup()).toEqual({ p1: A, p2: C, p3: D, p4: E });
    // From outside the order.
    g.place({ p3: G });
    expect(g.now().order).toEqual([A, B, C, G, E]);
    // Someone who rests comes in early: they change turns.
    g.place({ p2: B });
    expect(g.now()).toMatchObject({ order: [A, C, B, G, E], resting: [C] });
    // Two on the court change places.
    g.place({ p3: E, p4: G });
    expect(g.now().order).toEqual([A, C, B, E, G]);
    // Sent off without a replacement: the one who rests fills the court.
    g.add({
      tool: "playing_time",
      type: "person_off",
      payload: { personId: A, sentOff: true },
    });
    expect(g.now()).toMatchObject({ order: [C, B, E, G], server: C });
    expect(g.lineup()).toEqual({ p1: C, p2: B, p3: E, p4: G });
  });

  it("asks for a new order each set, and suggests the last one", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D]);
    g.start();
    g.rallies("oxo");
    g.end();
    expect(g.rotation()).toMatchObject({
      now: null,
      previous: { order: [A, B, C, D], serves: "own" },
    });
    // Given in the break; a rally recorded late still belongs to the set before.
    g.order("opponent", [B, C, D, A], 2);
    g.rallies("o");
    expect(g.now()).toMatchObject({ period: 2, server: A, next: B, serving: "opponent" });
    g.start(2);
    g.rallies("o");
    expect(g.now()).toMatchObject({ server: B, serving: "own" });
  });

  it("gives everyone's playing time from the score alone", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D, E]); // 1
    g.start(); // 2
    g.rallies("xo"); // 3, 4: B in, C out
    g.rallies("xo"); // 5, 6: C in, D out
    g.rallies("x"); // 7
    const { players } = g.time();
    const minutes = (id: string) => players.get(id)!.ms / MIN;
    expect([A, B, C, D, E].map(minutes)).toEqual([5, 3, 3, 4, 5]);
    expect([A, B, C, D, E].map((id) => players.get(id)!.started)).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);
  });
});

describe("beach", () => {
  it("lets the two take turns and keep their sides", () => {
    const g = game("beach_volleyball");
    g.order("own", [A, B]);
    g.start();
    const sides = g.lineup();
    expect(new Set(Object.values(sides))).toEqual(new Set([A, B]));
    g.rallies("oooooox");
    expect(g.now()).toMatchObject({ server: A, next: B, lastServe: false });
    g.rallies("o");
    expect(g.now()).toMatchObject({ server: B, next: A });
    g.rallies("xo");
    expect(g.now().server).toBe(A);
    expect(g.lineup()).toEqual(sides);
  });

  it("has a third junior rotate in at the serve, and a new server after four", () => {
    const g = game("junior_beach_5");
    g.order("own", [A, B, C]);
    g.start();
    expect(g.now()).toMatchObject({ onCourt: [A, C], resting: [B] });
    g.rallies("oooo");
    expect(g.now()).toMatchObject({ server: B, onCourt: [B, A], resting: [C] });
    g.rallies("xo");
    expect(g.now()).toMatchObject({ server: C, onCourt: [C, B], resting: [A] });
  });
});

describe("six against six", () => {
  const TURNS = ["s", "oh1", "mb1", "opp", "oh2", "mb2"];

  it("rotates the positions and leaves people to the substitutions", () => {
    const g = game("volleyball");
    g.place({ s: A, oh1: B, mb1: C, opp: D, oh2: E, mb2: F });
    g.order("own", TURNS);
    g.start();
    g.rallies("oooooox");
    expect(g.now()).toMatchObject({ server: "s", next: "oh1", lastServe: false, resting: [] });
    g.rallies("o");
    expect(g.now().server).toBe("oh1");
    g.place({ oh1: G });
    expect(g.now().server).toBe("oh1");
    expect(g.lineup()).toMatchObject({ oh1: G, s: A });
    expect(g.rotation().placements).toEqual([]);
  });

  it("keeps the turn in another formation", () => {
    const g = game("volleyball");
    const other = shippedMatchFormat("volleyball")!.formations[1]!;
    g.order("own", TURNS);
    g.start();
    g.rallies("xo");
    g.add({
      tool: "playing_time",
      type: "formation_changed",
      payload: {
        formation: { id: null, key: other.key, name: other.name, positions: other.positions },
        lineup: [],
      },
    });
    expect(g.now().server).toBe(other.positions[1]!.id);
  });
});

describe("without an order, or without rotation", () => {
  it("says nothing", () => {
    const g = game("volleyball_4v4_5");
    g.start();
    g.rallies("oxo");
    expect(g.rotation()).toEqual({ now: null, previous: null, placements: [] });
    const level2 = game("kidsvolley_2");
    level2.order("own", [A, B, C, D]);
    level2.start();
    expect(level2.rotation().now).toBeNull();
  });

  it("takes little time for a long match", () => {
    const g = game("volleyball_4v4_5");
    g.order("own", [A, B, C, D, E, F]);
    g.start();
    g.rallies("oxxo".repeat(125));
    const from = performance.now();
    g.now();
    expect(performance.now() - from).toBeLessThan(100);
  });
});
