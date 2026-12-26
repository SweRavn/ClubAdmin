// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { SHIPPED_MATCH_FORMATS } from "../matches/formats.ts";
import { SHIPPED_PROFILES } from "./profile.ts";
import { formSuits, onlyFormOf, shippedKeyOf, sportKeyOf } from "./sports.ts";

const profile = (key: string) => SHIPPED_PROFILES.find((p) => p.key === key)!.content;
const forms = (key: string) =>
  SHIPPED_MATCH_FORMATS.filter((f) => formSuits(profile(key), f.format)).map((f) => f.key);

describe("the forms of a sport", () => {
  it("every shipped form belongs to a shipped sport, and every named sport is known", () => {
    for (const { key, format } of SHIPPED_MATCH_FORMATS) {
      expect(sportKeyOf(format.sport), key).not.toBeNull();
    }
    for (const { key, content } of SHIPPED_PROFILES) {
      if (content.sport) expect(sportKeyOf(content.sport), key).toBe(key);
    }
  });

  it("are the sport's own, beach with volleyball; the general profile has all, music none", () => {
    expect(forms("football")).toEqual(["football_5", "football_7", "football_9", "football_11"]);
    expect(forms("volleyball")).toContain("volleyball_4v4_6");
    expect(forms("volleyball")).toContain("beach_volleyball");
    expect(forms("volleyball")).not.toContain("handball");
    expect(forms("general")).toHaveLength(SHIPPED_MATCH_FORMATS.length);
    expect(forms("sport")).toEqual([]);
    expect(forms("choir")).toEqual([]);
  });

  it("a club's own profile and form say their sport in its language", () => {
    const own = { family: "sport", sport: " Volleyboll " } as const;
    expect(formSuits(own, { sport: "Volleyball" })).toBe(true);
    expect(formSuits(own, { sport: "Football" })).toBe(false);
    // Futsal is no sport of ours: any team may play it.
    expect(formSuits(profile("football"), { sport: "Futsal" })).toBe(true);
    expect(formSuits({ family: "sport", sport: "Rugby" }, { sport: "Football" })).toBe(false);
  });

  it("a sport with one form needs no choice", () => {
    expect(onlyFormOf(profile("floorball"), SHIPPED_MATCH_FORMATS)?.key).toBe("floorball");
    expect(onlyFormOf(profile("volleyball"), SHIPPED_MATCH_FORMATS)).toBeNull();
    expect(onlyFormOf(profile("general"), SHIPPED_MATCH_FORMATS)).toBeNull();
  });

  it("the training library is looked up under a shipped sport, also for a club's own", () => {
    expect(shippedKeyOf({ key: "volleyball" }, "Volleyboll")).toBe("volleyball");
    expect(shippedKeyOf({ key: null }, "Beachvolley")).toBe("volleyball");
    expect(shippedKeyOf({ key: null }, "Judo")).toBeNull();
    expect(shippedKeyOf({ key: "sport" }, null)).toBeNull();
    expect(shippedKeyOf({ key: "general" }, null)).toBeNull();
  });
});
