// SPDX-License-Identifier: AGPL-3.0-only
// A form of a sport in words (P3.24): its facts, the ways to play it, and
// the card's rules, also searched.
import { type MatchFormatCopy, ruleCard, shippedMatchFormat } from "@laganda/shared";
import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";

import { formatFacts, formFacts, type MessageKey, ruleTexts, translate, wayText } from "./index.ts";

const t = (key: MessageKey, values?: Record<string, string | number>): string =>
  String(new IntlMessageFormat(translate("sv", key), "sv").format(values));
const form = (key: string): MatchFormatCopy => ({
  id: null,
  key,
  ...shippedMatchFormat(key)!.format,
});

describe("a form in words", () => {
  it("says how it is played", () => {
    expect(form("volleyball_4v4_5").ways!.map((w) => wayText(t, w))).toEqual([
      "Bäst av 3 set, till 25 poäng, det sista till 15",
      "2 set, till 25 poäng",
      "2 × 12 min",
    ]);
    // Points nobody states are not made up.
    expect(form("junior_beach_4").ways!.map((w) => wayText(t, w))).toContain("2 set");
    expect(form("kidsvolley_1").ways!.map((w) => wayText(t, w))).toEqual(["10 min"]);
  });

  it("is one line in a list, as before for a format without ways", () => {
    expect(formatFacts(t, form("kidsvolley_1"))).toBe("Spelare på planen: 4, eller 3. 10 min");
    expect(formatFacts(t, form("volleyball_4v4_5"))).toBe("Spelare på planen: 4, eller 3");
    expect(formatFacts(t, form("football_7"))).toMatch(/^7 spelare på planen, \d × \d+ min$/);
  });

  it("has a table of facts, without rows that say nothing", () => {
    const rows = new Map(formFacts(t, form("volleyball_4v4_7")).map((r) => [r.key, r.values]));
    expect(rows.get("team")).toEqual(["3–7"]);
    expect(rows.get("court")).toEqual(["9 × 18 m"]);
    expect(rows.get("net")).toHaveLength(4);
    expect(rows.get("net")![1]).toBe("Flickor, röd och svart: 218 cm");
    expect(rows.get("ball")).toEqual(["260 g"]);
    expect(formFacts(t, form("football_7")).map((r) => r.key)).toEqual(["players"]);
  });
});

describe("a card's rules", () => {
  const card = ruleCard("volleyball_4v4_5")!;
  it("come under their headings, what is new last", () => {
    const all = ruleTexts(t, card);
    expect(all[0]).toMatchObject({ key: "serve", title: "Serve" });
    expect(all.at(-1)).toMatchObject({ key: "news", title: "Nytt från nivån under" });
  });

  it("are found by a word in the rule or the heading", () => {
    const found = ruleTexts(t, card, " STUDSA ");
    expect(found.flatMap((s) => s.rules).every((r) => /studsa/i.test(r))).toBe(true);
    expect(found.length).toBeGreaterThan(0);
    const serve = ruleTexts(t, card).find((s) => s.key === "serve");
    expect(ruleTexts(t, card, "serve").find((s) => s.key === "serve")).toEqual(serve);
    expect(ruleTexts(t, card, "offside")).toEqual([]);
  });
});
