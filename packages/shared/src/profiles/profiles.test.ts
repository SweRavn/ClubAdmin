// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  ActivityProfileContentSchema,
  enabledActivityTools,
  mergeFieldValues,
  OwnProfileContentSchema,
  type ProfileField,
  ProfileFieldSchema,
  readableFields,
  SHIPPED_PROFILES,
  shippedProfile,
} from "./index.ts";

const field = (value: Partial<ProfileField>) =>
  ProfileFieldSchema.parse({ key: "own_a", name: "A", on: "activity", type: "text", ...value });

describe("shipped profiles", () => {
  it("have a key each, start with the general one and cover the sports with formats", () => {
    const keys = SHIPPED_PROFILES.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toBe("general");
    expect(keys).toEqual(
      expect.arrayContaining(["football", "floorball", "handball", "ice_hockey", "volleyball"]),
    );
  });

  it("the general one adds nothing but today's tools", () => {
    expect(shippedProfile("general")!.content).toMatchObject({
      words: { member: null, leader: null, part: null },
      kinds: [],
      fields: [],
      tools: ["playing_time", "score", "notes", "training_plans"],
    });
  });
});

describe("a club's own profile", () => {
  const content = {
    family: "general",
    name: "Schack",
    words: { member: { key: null, one: "Spelare", many: "Spelare" }, leader: null, part: null },
    kinds: [{ key: "own_1", name: "Tävling", base: "other" }],
    fields: [{ key: "own_2", name: "Rating", on: "member", type: "number" }],
    tools: [],
  };

  it("has keys that are never taken for a shipped one's", () => {
    expect(OwnProfileContentSchema.safeParse(content).success).toBe(true);
    const shipped = { ...content, kinds: [{ key: "cup", name: "Uppvisning", base: "other" }] };
    expect(ActivityProfileContentSchema.safeParse(shipped).success).toBe(true);
    expect(OwnProfileContentSchema.safeParse(shipped).success).toBe(false);
  });

  it("asks for no free text about a person", () => {
    const text = { key: "own_3", name: "Allergier", on: "member", type: "text" };
    expect(ProfileFieldSchema.safeParse(text).success).toBe(false);
    expect(ProfileFieldSchema.safeParse({ ...text, on: "group" }).success).toBe(true);
  });

  it("has choices exactly where there is something to choose", () => {
    const choice = { key: "own_3", name: "Klädsel", on: "activity", type: "choice" };
    expect(ProfileFieldSchema.safeParse(choice).success).toBe(false);
  });
});

describe("tools in use", () => {
  const all = ["playing_time", "score", "notes"] as const;
  const football = { key: "football" };

  it("are those the profile offers, unless the club turned one off for all", () => {
    expect(enabledActivityTools(all, football, [])).toEqual(all);
    expect(enabledActivityTools([], football, [])).toEqual([]);
    const off = [{ tool: "score", profile: null, enabled: false }];
    expect(enabledActivityTools(all, football, off)).toEqual(["playing_time", "notes"]);
  });

  it("what the club says about the profile decides, and touches no other profile", () => {
    const switches = [
      { tool: "score", profile: null, enabled: false },
      { tool: "score", profile: football, enabled: true },
      { tool: "notes", profile: football, enabled: false },
    ];
    expect(enabledActivityTools(all, football, switches)).toEqual(["playing_time", "score"]);
    expect(enabledActivityTools(all, { key: "handball" }, switches)).toEqual([
      "playing_time",
      "notes",
    ]);
  });

  it("turning a tool on for all gives it to no profile that does not offer it", () => {
    const on = [{ tool: "score", profile: null, enabled: true }];
    expect(enabledActivityTools([], football, on)).toEqual([]);
  });
});

describe("field values", () => {
  const fields = [
    field({ key: "own_text" }),
    field({ key: "own_number", type: "number" }),
    field({ key: "own_date", type: "date" }),
    field({ key: "own_yes", type: "yes_no", readers: "leaders" }),
    field({
      key: "own_choice",
      type: "choice",
      choices: [
        { key: "own_x", name: "X" },
        { key: "own_y", name: "Y" },
      ],
    }),
  ];

  it("merges what fits and refuses the rest", () => {
    const merge = (patch: Record<string, string | number | boolean | null>) =>
      mergeFieldValues(fields, "activity", { own_text: "a", own_gone: 1 }, patch);
    expect(merge({ own_text: " b ", own_number: 3, own_choice: "own_y" })).toEqual({
      own_text: "b",
      own_number: 3,
      own_choice: "own_y",
      own_gone: 1,
    });
    expect(merge({ own_text: null })).toEqual({ own_gone: 1 });
    expect(merge({ own_number: "3" })).toBeNull();
    expect(merge({ own_choice: "own_z" })).toBeNull();
    expect(merge({ own_date: "2026-02-30" })).toBeNull();
    expect(merge({ own_other: 1 })).toBeNull();
    expect(mergeFieldValues(fields, "group", {}, { own_text: "a" })).toBeNull();
  });

  it("shows the leaders' fields to leaders only, and no value of a removed field", () => {
    const stored = { own_yes: true, own_gone: 1, own_number: "old" };
    const keys = (leads: boolean) =>
      readableFields(fields, "activity", stored, leads).map((f) => [f.field.key, f.value]);
    expect(keys(false)).toEqual([
      ["own_text", null],
      ["own_number", null],
      ["own_date", null],
      ["own_choice", null],
    ]);
    expect(keys(true)).toContainEqual(["own_yes", true]);
  });
});
