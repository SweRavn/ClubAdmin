// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { sizeCheckDue, yearsOld } from "./sizes.ts";

const base = {
  months: [2, 8],
  untilAge: 20,
  timeZone: "Europe/Stockholm",
};

describe("clothing sizes' check (P2.11)", () => {
  it("counts full years", () => {
    expect(yearsOld("2010-08-15", "2026-08-14")).toBe(15);
    expect(yearsOld("2010-08-15", "2026-08-15")).toBe(16);
  });

  it("is due in a check month, under 20, when not confirmed recently", () => {
    const now = new Date("2026-08-03T10:00:00Z");
    expect(sizeCheckDue({ ...base, birthDate: "2017-05-01", confirmedAt: null, now })).toBe(true);
    // Confirmed a month ago: not again.
    expect(
      sizeCheckDue({
        ...base,
        birthDate: "2017-05-01",
        confirmedAt: new Date("2026-07-01T10:00:00Z"),
        now,
      }),
    ).toBe(false);
    // Eight months ago: due.
    expect(
      sizeCheckDue({
        ...base,
        birthDate: "2017-05-01",
        confirmedAt: new Date("2025-12-01T10:00:00Z"),
        now,
      }),
    ).toBe(true);
  });

  it("is not due outside the months, from 20 or without a birth date", () => {
    expect(
      sizeCheckDue({
        ...base,
        birthDate: "2017-05-01",
        confirmedAt: null,
        now: new Date("2026-09-03T10:00:00Z"),
      }),
    ).toBe(false);
    const now = new Date("2026-02-10T10:00:00Z");
    expect(sizeCheckDue({ ...base, birthDate: "2006-01-01", confirmedAt: null, now })).toBe(false);
    expect(sizeCheckDue({ ...base, birthDate: null, confirmedAt: null, now })).toBe(false);
  });
});
