// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import type { PersonSummary } from "../auth/schemas.ts";
import { AVATAR_COLORS, AVATAR_FOREGROUND, avatarFor } from "./avatar.ts";

const person = (id: string, givenName: string, familyName: string): PersonSummary => ({
  id,
  displayName: `${givenName} ${familyName}`.trim(),
  givenName,
  familyName,
  protected: false,
});

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("avatarFor", () => {
  it("takes the initials of the presented name", () => {
    const a = avatarFor(person("0199a000-0000-7000-8000-000000000001", "anna", "lindqvist"));
    expect(a.initials).toBe("AL");
    expect(avatarFor(person("0199a000-0000-7000-8000-000000000002", "Åsa", "Øberg")).initials).toBe(
      "ÅØ",
    );
  });

  it("shows a question mark for an erased person (empty name)", () => {
    expect(avatarFor(person("0199a000-0000-7000-8000-000000000003", "", "")).initials).toBe("?");
  });

  it("chooses the colour from the ID only: stable, and not from the name", () => {
    const id = "0199a000-0000-7000-8000-000000000004";
    const a = avatarFor(person(id, "Erik", "Johansson"));
    expect(avatarFor(person(id, "Karin", "Berg")).background).toBe(a.background);
    expect(avatarFor(person(id.toUpperCase(), "Erik", "Johansson")).background).toBe(a.background);
    const colours = new Set(
      Array.from(
        { length: 60 },
        (_, i) =>
          avatarFor(
            person(`0199a000-0000-7000-8000-${String(i).padStart(12, "0")}`, "Erik", "Lund"),
          ).background,
      ),
    );
    expect(colours.size).toBeGreaterThanOrEqual(8);
  });

  it("every colour has at least 4.5:1 contrast with the initials", () => {
    for (const colour of AVATAR_COLORS) {
      expect(contrast(colour, AVATAR_FOREGROUND), colour).toBeGreaterThanOrEqual(4.5);
    }
  });
});
