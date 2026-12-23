// SPDX-License-Identifier: AGPL-3.0-only
import { withFallback } from "@laganda/i18n";
import {
  clockSteps,
  type MatchClock,
  type MatchEvent,
  type MatchFormationCopy,
  type MatchPosition,
  type PlayerTime,
  playingTime,
  SHIPPED_MATCH_FORMATS,
} from "@laganda/shared";
import { createTranslator } from "use-intl";

import type { AppTranslator } from "../i18n/types.ts";
import {
  bench,
  changeFormation,
  clockText,
  formatName,
  lineupEvent,
  lineupWith,
  msAt,
  playerName,
  positionTexts,
  prepare,
  stepText,
  swap,
} from "./match-logic.ts";

const translator = (locale: "sv" | "en" | "nb") =>
  createTranslator({ locale, messages: withFallback(locale) }) as unknown as AppTranslator;
const t = translator("sv");

const position = (id: string, x: number, y: number, goalkeeper = false): MatchPosition => ({
  id,
  label: id.toUpperCase(),
  name: id,
  x,
  y,
  goalkeeper,
});
const formation = (positions: MatchPosition[]): MatchFormationCopy => ({
  id: null,
  key: "test",
  name: "test",
  positions,
});

describe("match-logic", () => {
  it("translates every shipped sport and position", () => {
    for (const locale of ["sv", "en", "nb"] as const) {
      const tr = translator(locale);
      for (const f of SHIPPED_MATCH_FORMATS) {
        expect(formatName(tr, { ...f, name: "?" })).not.toBe("?");
        for (const x of f.formations) {
          for (const p of x.positions) {
            const texts = positionTexts(tr, x, { ...p, label: "?", name: "?" });
            expect([texts.label, texts.name]).not.toContain("?");
          }
        }
      }
    }
  });

  it("keeps a club's own names as they are written", () => {
    expect(formatName(t, { key: null, name: "Futsal" })).toBe("Futsal");
    const own = position("gk", 0.5, 0.9);
    expect(positionTexts(t, { key: null }, { ...own, label: "Burk" }).label).toBe("Burk");
  });

  it("orders the bench by least time, then number, with those sent off last", () => {
    const player = (ms: number, sentOff = false): PlayerTime =>
      ({ ms, sentOff, periods: 0, positionId: null }) as unknown as PlayerTime;
    const players = new Map([
      ["a", player(600)],
      ["b", player(0)],
      ["c", player(0, true)],
      ["d", player(0)],
      ["e", player(100)],
    ]);
    const numbers = new Map([
      ["b", 12],
      ["d", 7],
    ]);
    expect(bench({ players }, new Map([["gk", "e"]]), numbers)).toEqual(["d", "b", "a", "c"]);
  });

  it("prepares several substitutions as one event", () => {
    const lineup = new Map<string, string | null>([
      ["gk", "a"],
      ["lb", "b"],
      ["st", null],
    ]);
    let changes = prepare(lineup, new Map(), "lb", "c");
    changes = prepare(lineup, changes, "st", "d");
    // Someone placed twice stands only where they were placed last.
    changes = prepare(lineup, changes, "st", "c");
    expect(lineupEvent(changes)?.payload).toEqual({
      changes: [
        { positionId: "lb", personId: null },
        { positionId: "st", personId: "c" },
      ],
    });
    // Back as it was: nothing to record.
    changes = prepare(lineup, prepare(lineup, changes, "st", null), "lb", "b");
    expect(lineupEvent(changes)).toBeNull();
    expect([...lineupWith(lineup, swap(lineup, changes, "gk", "st"))]).toEqual([
      ["gk", null],
      ["lb", "b"],
      ["st", "a"],
    ]);
  });

  it("keeps everyone's place in a new formation, and fills the rest from the back", () => {
    const from = formation([
      position("gk", 0.5, 0.95, true),
      position("lb", 0.2, 0.7),
      position("lm", 0.2, 0.4),
      position("st", 0.5, 0.1),
    ]);
    const to = formation([
      position("gk", 0.5, 0.95, true),
      position("cb", 0.5, 0.8),
      position("cm", 0.5, 0.5),
      position("st", 0.5, 0.1),
    ]);
    const lineup = new Map([
      ["gk", "a"],
      ["lb", "b"],
      ["lm", "c"],
      ["st", "d"],
    ]);
    const event = changeFormation(lineup, from, to);
    expect(event.payload).toEqual({
      formation: to,
      lineup: [
        { positionId: "gk", personId: "a" },
        { positionId: "st", personId: "d" },
        { positionId: "cb", personId: "b" },
        { positionId: "cm", personId: "c" },
      ],
    });
  });

  it("writes the clock, a player's time and the next step", () => {
    expect(clockText(65 * 60_000 + 7000)).toBe("65:07");
    const player = { ms: 1000, positionId: "gk" };
    expect(msAt(player, { status: "running" }, 0, 5000)).toBe(6000);
    expect(msAt(player, { status: "stopped" }, 0, 5000)).toBe(1000);
    expect(msAt({ ...player, positionId: null }, { status: "running" }, 0, 5000)).toBe(1000);
    const halves = { periodCount: 2, periodKind: "time" } as const;
    const text = (status: MatchClock["status"], period: number) =>
      clockSteps({ status, period }, { ...halves, clockStops: false }).map((s) =>
        stepText(t, s, { period }, halves),
      );
    expect(text("not_started", 0)).toEqual(["Starta matchen"]);
    expect(text("running", 1)).toContain("Halvlek");
    expect(text("break", 1)).toContain("Starta andra halvlek");
  });

  it("shows a hidden player by number only", () => {
    const player = { personId: "x", person: null, jerseyNumber: 7, expected: true };
    expect(playerName(t, player)).toBe("Skyddad spelare, nummer 7");
    expect(playerName(t, { ...player, jerseyNumber: null })).toBe("Skyddad spelare");
    expect(playerName(t, undefined)).toBe("Tidigare spelare");
  });

  it("computes a long match well within one tap (500 events < 100 ms)", () => {
    const f = SHIPPED_MATCH_FORMATS[0]!.formations[0]!;
    const squad = Array.from({ length: 16 }, (_, i) => `p${i}`);
    const base = { deviceId: "d", replacesEventId: null };
    const events: MatchEvent[] = [
      {
        ...base,
        id: "0",
        at: 0,
        madeAt: 0,
        tool: "clock",
        type: "period_started",
        payload: { period: 1 },
      },
      ...Array.from({ length: 499 }, (_, i): MatchEvent => ({
        ...base,
        id: String(i + 1).padStart(4, "0"),
        at: (i + 1) * 5000,
        madeAt: (i + 1) * 5000,
        tool: "playing_time",
        type: "lineup_changed",
        payload: {
          changes: [
            { positionId: f.positions[i % f.positions.length]!.id, personId: squad[i % 16]! },
          ],
        },
      })),
    ];
    const setup = {
      format: SHIPPED_MATCH_FORMATS.find((x) => x.formations.includes(f))!.format,
      formation: { id: null, key: f.key, name: f.name, positions: f.positions },
      squad,
    };
    playingTime(events, setup, 3_000_000);
    const start = performance.now();
    playingTime(events, setup, 3_000_000);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
