// SPDX-License-Identifier: AGPL-3.0-only
// Volleyball's forms (P3.24) against the rule books. Each block names where
// its numbers are from, so that whoever checks a new edition knows where to look.
import { describe, expect, it } from "vitest";

import {
  inWay,
  type MatchFormatCopy,
  offeredOn,
  SHIPPED_MATCH_FORMATS,
  shippedMatchFormat,
  successorOf,
} from "./formats.ts";
import { RULE_CARDS, staleRuleCards } from "./rules.ts";
import { changesSides, matchWinner, scorePoints, setWinner } from "./score.ts";

const form = (key: string): MatchFormatCopy => {
  const shipped = shippedMatchFormat(key);
  if (!shipped) throw new Error(key);
  return { id: null, key, ...shipped.format };
};
const net = (key: string) =>
  Object.fromEntries((form(key).facts?.net ?? []).map((n) => [n.group, n.cm]));
const ways = (key: string) =>
  (form(key).ways ?? []).map((w) =>
    w.periodKind === "time"
      ? `${w.periodCount}x${w.periodSeconds! / 60}`
      : `${w.periodCount} sets, ${w.points ?? "-"}/${w.lastPoints ?? "-"} by ${w.lead ?? "-"}, ${w.setsToWin ?? "all"}`,
  );

describe("Regelbok Kidsvolley Level 1-3", () => {
  it.each([1, 2, 3])("level %i: Banan, Tävling, Spelet", (level) => {
    const f = form(`kidsvolley_${level}`);
    expect(f.facts).toMatchObject({ courts: ["badminton"], net: [{ group: "all", cm: 200 }] });
    expect(ways(`kidsvolley_${level}`)).toEqual(["1x10"]);
    expect(f.teamSize).toEqual({ min: 3, max: 7 });
    // Who serves is free: nothing to rotate for.
    expect(f.rotation).toBeUndefined();
  });

  it("level 3 gives three points for an empty court and one for freeing", () => {
    expect(scorePoints(form("kidsvolley_3"))).toEqual([1, 3]);
    expect(scorePoints(form("kidsvolley_1"))).toEqual([1]);
  });
});

describe("Regelbok 4 mot 4, Level 4-7", () => {
  it("Näthöjd, per level", () => {
    expect(net("volleyball_4v4_4")).toEqual({ all: 200 });
    expect(net("volleyball_4v4_5")).toEqual({ all: 200 });
    expect(net("volleyball_4v4_6")).toEqual({ all: 210 });
    expect(net("volleyball_4v4_7")).toEqual({
      boys_red_black: 224,
      girls_red_black: 218,
      boys_blue_green: 218,
      girls_blue_green: 210,
    });
  });

  it("Spelplan och utrustning, per level", () => {
    const full = { length: 18, width: 9 };
    expect(form("volleyball_4v4_4").facts?.courts).toEqual([full, "badminton"]);
    for (const level of [5, 6, 7]) {
      expect(form(`volleyball_4v4_${level}`).facts?.courts).toEqual([full]);
    }
    const balls = [4, 5, 6, 7].map((n) => form(`volleyball_4v4_${n}`).facts?.balls);
    expect(balls).toEqual([
      [{ min: 200, max: 230 }],
      [{ min: 200, max: 240 }],
      [
        { min: 200, max: 240 },
        { min: 260, max: 260 },
      ],
      [{ min: 260, max: 260 }],
    ]);
  });

  it.each([4, 5, 6, 7])("level %i: Matchen, Antalet spelare, Rotation", (level) => {
    const f = form(`volleyball_4v4_${level}`);
    expect(ways(`volleyball_4v4_${level}`)).toEqual([
      "3 sets, 25/15 by 2, 2",
      "2 sets, 25/25 by 2, all",
      "2x12",
    ]);
    expect(f).toMatchObject({ playersOnPitch: 4, minOnPitch: 3, teamSize: { min: 3, max: 7 } });
    expect(f.rotation).toEqual({ maxServes: 4, restingRotateIn: true, lastServerIsBackRow: true });
  });
});

describe("Six a side", () => {
  it("Regelbok 2025-28, 1.1, 3.1 and 6", () => {
    expect(form("volleyball").facts?.courts).toEqual([{ length: 18, width: 9 }]);
    expect(form("volleyball").facts?.balls).toEqual([{ min: 260, max: 280 }]);
    expect(ways("volleyball")).toEqual(["5 sets, 25/15 by 2, 3"]);
  });

  it("Tävlingsbestämmelser volleyboll 2026-27, § 15", () => {
    expect(net("volleyball")).toEqual({
      men: 243,
      women: 224,
      mixed: 235,
      youth_boys: 235,
      youth_girls: 224,
      boys_u16: 224,
      girls_u16: 218,
    });
  });
});

describe("Beach", () => {
  it("Official Beach Volleyball Rules 2025-2028, 1.1, 3.1, 6 and 18.2", () => {
    const f = form("beach_volleyball");
    expect(f.facts?.courts).toEqual([{ length: 16, width: 8 }]);
    expect(f.facts?.balls).toEqual([{ min: 260, max: 280 }]);
    expect(ways("beach_volleyball")).toEqual(["3 sets, 21/15 by 2, 2"]);
    expect(f.sideChange).toEqual({ points: 7, lastPoints: 5 });
    expect(f.rotation?.maxServes).toBeNull();
  });

  it("Tävlingsbestämmelser Beachvolley 2027, § 5", () => {
    expect(net("beach_volleyball")).toEqual({
      men: 243,
      women: 224,
      mixed: 235,
      boys_u16: 235,
      girls_u16: 218,
      open_u16: 224,
      boys_u15: 224,
      girls_u15: 218,
    });
    expect(net("junior_beach_5")).toEqual({ boys_open: 218, girls: 210 });
    expect(net("junior_beach_4")).toEqual({ all: 210 });
  });

  it("Tävlingsbestämmelser Beachvolley 2027, 8.7: no points stated, none shown as a rule", () => {
    for (const level of [4, 5]) {
      const f = form(`junior_beach_${level}`);
      expect(f.facts?.courts).toEqual([{ length: 12, width: 8 }]);
      expect(f.publishResults).toBe("sets_only");
      expect(f.rotation).toMatchObject({ maxServes: 4, restingRotateIn: true });
      expect(f.ways?.every((w) => w.points === null)).toBe(true);
    }
    // "Det är aldrig i bäst av tre set."
    expect(form("junior_beach_4").ways?.some((w) => w.setsToWin !== null)).toBe(false);
  });
});

describe("a way to play", () => {
  it("decides the match's periods, and the first is the usual", () => {
    const level5 = form("volleyball_4v4_5");
    expect(inWay(level5)).toMatchObject({ periodKind: "set", periodCount: 3 });
    expect(inWay(level5)).not.toHaveProperty("ways");
    expect(inWay(level5, "timed_2x12")).toMatchObject({
      periodKind: "time",
      periodCount: 2,
      periodSeconds: 720,
      way: { key: "timed_2x12" },
    });
    expect(inWay(level5, "best_of_9")).toBeNull();
  });

  it("leaves a format without ways as it was", () => {
    const football = form("football_7");
    expect(inWay(football)).toBe(football);
    expect(inWay(football, "timed_2x12")).toBeNull();
  });

  it("is the same as the format itself says, for apps that know no ways", () => {
    for (const { format } of SHIPPED_MATCH_FORMATS) {
      const first = format.ways?.[0];
      if (!first) continue;
      expect([format.periodKind, format.periodCount, format.periodSeconds]).toEqual([
        first.periodKind,
        first.periodCount,
        first.periodSeconds,
      ]);
    }
  });
});

describe("sets", () => {
  const level5 = inWay(form("volleyball_4v4_5"))!;
  const score = (own: number, opponent: number) => ({ own, opponent });

  it("are won by the points and the lead, the deciding one sooner", () => {
    expect(setWinner(level5, 1, score(24, 10))).toBeNull();
    expect(setWinner(level5, 1, score(25, 24))).toBeNull();
    expect(setWinner(level5, 1, score(24, 26))).toBe("opponent");
    expect(setWinner(level5, 3, score(15, 13))).toBe("own");
    const two = inWay(form("volleyball_4v4_5"), "two_sets")!;
    expect(setWinner(two, 2, score(15, 13))).toBeNull();
    expect(setWinner(inWay(form("junior_beach_5"))!, 1, score(40, 0))).toBeNull();
  });

  it("win the match, unless all are played", () => {
    expect(matchWinner(level5, score(1, 1))).toBeNull();
    expect(matchWinner(level5, score(1, 2))).toBe("opponent");
    expect(matchWinner(inWay(form("volleyball_4v4_5"), "two_sets")!, score(2, 0))).toBeNull();
  });

  it("have the teams change sides at beach", () => {
    const beach = inWay(form("beach_volleyball"))!;
    expect(changesSides(beach, 1, score(0, 0))).toBe(false);
    expect(changesSides(beach, 1, score(4, 3))).toBe(true);
    expect(changesSides(beach, 1, score(4, 4))).toBe(false);
    expect(changesSides(beach, 3, score(3, 2))).toBe(true);
    // 21-14 ends the set: nothing to change for.
    expect(changesSides(beach, 1, score(21, 14))).toBe(false);
    expect(changesSides(level5, 1, score(4, 3))).toBe(false);
  });
});

describe("a form that is replaced", () => {
  const old = { ...form("kidsvolley_3"), validUntil: "2027-06-30", replacedBy: "kidsvolley_3b" };
  const next = { ...form("kidsvolley_3"), key: "kidsvolley_3b", validFrom: "2027-07-01" };
  const all = [{ format: old }, { format: next }];

  it("is offered until its last day, and the new one from its first", () => {
    expect([offeredOn(old, "2027-06-30"), offeredOn(next, "2027-06-30")]).toEqual([true, false]);
    expect([offeredOn(old, "2027-07-01"), offeredOn(next, "2027-07-01")]).toEqual([false, true]);
  });

  it("names what to choose instead", () => {
    expect(successorOf(all, old, "2027-07-01")?.format.key).toBe("kidsvolley_3b");
    expect(successorOf(all, old, "2027-06-30")).toBeNull();
    expect(successorOf([{ format: old }], old, "2027-07-01")).toBeNull();
    const circle = [{ format: { ...old, replacedBy: "kidsvolley_3" } }];
    expect(successorOf(circle, circle[0]!.format, "2027-07-01")).toBeNull();
  });
});

describe("rule cards", () => {
  it("exist for every form of volleyball, and only for forms that exist", () => {
    const forms = SHIPPED_MATCH_FORMATS.filter((f) => f.format.series).map((f) => f.key);
    expect(RULE_CARDS.map((c) => c.format).sort()).toEqual([...forms].sort());
  });

  it("say nothing twice under one card", () => {
    for (const card of RULE_CARDS) {
      const rules = card.sections.flatMap((s) => s.rules);
      expect(new Set(rules).size, card.format).toBe(rules.length);
    }
  });

  it("grow old after a year", () => {
    expect(staleRuleCards("2027-12-23")).toEqual([]);
    expect(staleRuleCards("2027-12-24")).toHaveLength(RULE_CARDS.length);
  });
});
