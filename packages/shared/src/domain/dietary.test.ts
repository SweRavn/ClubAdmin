// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  countDietary,
  DIETARY_ALLERGIES,
  DIETARY_CHOICES,
  DIETARY_PREFERENCES,
  SetDietaryNeedsSchema,
} from "./dietary.ts";

describe("the dietary catalogue", () => {
  it("has two groups without overlap", () => {
    expect(new Set(DIETARY_CHOICES).size).toBe(
      DIETARY_PREFERENCES.length + DIETARY_ALLERGIES.length,
    );
  });

  it("accepts choices with a severe allergy and a note", () => {
    const parsed = SetDietaryNeedsSchema.parse({
      choices: ["vegetarian", "nut_allergy"],
      severe: ["nut_allergy"],
      note: "  Adrenalinpenna i väskan  ",
      consent: true,
    });
    expect(parsed.note).toBe("Adrenalinpenna i väskan");
  });

  it("refuses a severe allergy that is not chosen, a preference marked severe, a repeat", () => {
    const base = { choices: ["vegan"], consent: true };
    expect(SetDietaryNeedsSchema.safeParse({ ...base, severe: ["nut_allergy"] }).success).toBe(
      false,
    );
    expect(SetDietaryNeedsSchema.safeParse({ ...base, severe: ["vegan"] }).success).toBe(false);
    expect(
      SetDietaryNeedsSchema.safeParse({ choices: ["vegan", "vegan"], consent: true }).success,
    ).toBe(false);
    expect(SetDietaryNeedsSchema.safeParse({ ...base, note: "x".repeat(301) }).success).toBe(false);
  });
});

describe("countDietary", () => {
  it("counts per choice with the severe ones, most common first", () => {
    expect(
      countDietary([
        { choices: ["vegetarian"], severe: [], note: null },
        { choices: ["vegetarian", "nut_allergy"], severe: ["nut_allergy"], note: "pen" },
        { choices: ["nut_allergy"], severe: [], note: null },
        { choices: ["gluten_free"], severe: [], note: null },
      ]),
    ).toEqual([
      { choice: "vegetarian", count: 2, severe: 0 },
      { choice: "nut_allergy", count: 2, severe: 1 },
      { choice: "gluten_free", count: 1, severe: 0 },
    ]);
  });

  it("counts a value from a newer catalogue as other, once per person", () => {
    expect(
      countDietary([
        { choices: ["lupin_allergy", "mustard_allergy"], severe: ["lupin_allergy"], note: null },
      ]),
    ).toEqual([{ choice: "other", count: 1, severe: 1 }]);
  });

  it("is empty without needs", () => {
    expect(countDietary([])).toEqual([]);
  });
});
