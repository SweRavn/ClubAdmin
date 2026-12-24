// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { defaultPeriod, periodYears, shiftPeriod, wholeMonthsOf } from "./budget-periods.ts";

const year = (y: number) => ({ startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });

describe("a budget's default period", () => {
  it("is the year under way until half of it has passed, then the next", () => {
    expect(defaultPeriod([year(2026)], "2026-02-10", new Set())).toEqual(year(2026));
    expect(defaultPeriod([year(2026)], "2026-10-10", new Set())).toEqual(year(2027));
    expect(defaultPeriod([], "2026-10-10", new Set())).toEqual(year(2027));
  });

  it("skips a period that has a budget", () => {
    expect(defaultPeriod([year(2026)], "2026-02-10", new Set(["2026-01-01/2026-12-31"]))).toEqual(
      year(2027),
    );
  });

  it("goes on from the latest known period when it is over", () => {
    const old = { startsOn: "2023-07-01", endsOn: "2024-06-30" };
    expect(defaultPeriod([old], "2026-08-15", new Set())).toEqual({
      startsOn: "2026-07-01",
      endsOn: "2027-06-30",
    });
  });

  it("takes a season in whole months", () => {
    expect(wholeMonthsOf({ startsOn: "2026-08-15", endsOn: "2027-06-10" })).toEqual({
      startsOn: "2026-08-01",
      endsOn: "2027-06-30",
    });
    expect(shiftPeriod({ startsOn: "2027-03-01", endsOn: "2028-02-29" }, -12)).toEqual({
      startsOn: "2026-03-01",
      endsOn: "2027-02-28",
    });
  });

  it("is named after its years", () => {
    expect(periodYears(year(2027))).toBe("2027");
    expect(periodYears({ startsOn: "2026-08-01", endsOn: "2027-07-31" })).toBe("2026/27");
  });
});
