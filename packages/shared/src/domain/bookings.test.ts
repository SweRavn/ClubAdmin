// SPDX-License-Identifier: AGPL-3.0-only
// The pure rules of facility booking (P3.15, ADR 0079): local times over
// daylight-saving changes, opening hours, the place's rules, spaces that
// collide and what is suggested instead.

import { describe, expect, it } from "vitest";

import {
  BOOKING_LIMITS,
  bookingRuleProblem,
  type BookingRules,
  bookingTimes,
  BookingWhenError,
  openingOn,
  spacesCollide,
  suggestBookingTimes,
  UpdateBookingSetupSchema,
} from "./bookings.ts";

const ZONE = "Europe/Stockholm";
const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof BookingWhenError ? error.code : "other";
  }
};
const iso = (times: ReturnType<typeof bookingTimes>) =>
  times.map(
    (t) => `${t.startsAt.toISOString().slice(0, 16)}/${t.endsAt.toISOString().slice(11, 16)}`,
  );

describe("the times of a request", () => {
  it("keep their local time over the autumn change (25 October 2026)", () => {
    const times = bookingTimes(
      { date: "2026-10-20", startTime: "17:30", endTime: "18:30", repeatUntil: "2026-11-03" },
      ZONE,
    );
    expect(iso(times)).toEqual([
      "2026-10-20T15:30/16:30",
      "2026-10-27T16:30/17:30",
      "2026-11-03T16:30/17:30",
    ]);
  });

  it("keep their local time over the spring change (28 March 2027)", () => {
    const times = bookingTimes(
      { date: "2027-03-23", startTime: "17:30", endTime: "18:30", repeatUntil: "2027-03-30" },
      ZONE,
    );
    expect(iso(times)).toEqual(["2027-03-23T16:30/17:30", "2027-03-30T15:30/16:30"]);
  });

  it("over the night of a change are an hour longer or shorter, ending at the same local time", () => {
    const hours = (date: string) => {
      const [t] = bookingTimes({ date, startTime: "00:00", endTime: "24:00" }, ZONE);
      return (t!.endsAt.getTime() - t!.startsAt.getTime()) / 3_600_000;
    };
    expect([hours("2026-10-25"), hours("2027-03-28"), hours("2027-03-29")]).toEqual([25, 23, 24]);
  });

  it("refuse a local time that the spring change skips", () => {
    expect(
      code(() => bookingTimes({ date: "2027-03-28", startTime: "02:30", endTime: "04:00" }, ZONE)),
    ).toBe("nonexistent_local_time");
  });

  it("leave out the skipped dates, and stop at the limit", () => {
    const when = { date: "2027-01-04", startTime: "10:00", endTime: "11:00" };
    expect(
      bookingTimes({ ...when, repeatUntil: "2027-01-25", skipDates: ["2027-01-11"] }, ZONE).map(
        (t) => t.date,
      ),
    ).toEqual(["2027-01-04", "2027-01-18", "2027-01-25"]);
    expect(code(() => bookingTimes({ ...when, repeatUntil: "2028-06-01" }, ZONE))).toBe(
      "booking_too_many_times",
    );
    expect(BOOKING_LIMITS.times).toBe(60);
    expect(code(() => bookingTimes({ ...when, skipDates: ["2027-01-04"] }, ZONE))).toBe(
      "invalid_recurrence",
    );
    expect(code(() => bookingTimes({ ...when, endTime: "09:00" }, ZONE))).toBe(
      "invalid_recurrence",
    );
  });
});

const place: BookingRules = {
  slotMinutes: 30,
  maxDaysAhead: 60,
  minHoursBefore: 24,
  hours: {
    weekly: [
      { weekday: 1, opens: "07:00", closes: "24:00" },
      { weekday: 2, opens: "16:00", closes: "22:00" },
    ],
    dates: [
      { date: "2027-01-18", opens: null, closes: null },
      { date: "2027-01-20", opens: "10:00", closes: "12:00" },
    ],
  },
};

describe("opening hours", () => {
  it("are the date's own, else the weekday's, else closed", () => {
    expect(openingOn(place.hours, "2027-01-11")).toEqual({ opens: "07:00", closes: "24:00" });
    expect(openingOn(place.hours, "2027-01-18")).toBeNull();
    expect(openingOn(place.hours, "2027-01-20")).toEqual({ opens: "10:00", closes: "12:00" });
    expect(openingOn(place.hours, "2027-01-21")).toBeNull();
  });
});

describe("a place's rules", () => {
  const problem = (date: string, startTime: string, endTime: string, repeatUntil?: string) =>
    bookingRuleProblem(bookingTimes({ date, startTime, endTime, repeatUntil }, ZONE), place, {
      now: new Date("2027-01-10T11:00:00Z"),
      timeZone: ZONE,
    });

  it("let through what is within them, also until midnight", () => {
    expect(problem("2027-01-12", "17:00", "18:30")).toBeNull();
    expect(problem("2027-01-11", "22:00", "24:00")).toBeNull();
  });
  it.each([
    ["the past", "2027-01-10", "11:00", "12:00", "booking_past"],
    ["a time between the steps", "2027-01-12", "17:15", "18:30", "booking_step"],
    ["too late", "2027-01-11", "08:00", "09:00", "booking_lead_time"],
    ["too far ahead", "2027-03-15", "08:00", "09:00", "booking_horizon"],
    ["before it opens", "2027-01-12", "15:30", "17:00", "booking_outside_hours"],
    ["after it closes", "2027-01-12", "21:00", "22:30", "booking_outside_hours"],
    ["a closed weekday", "2027-01-13", "17:00", "18:00", "booking_outside_hours"],
    ["a closed date", "2027-01-18", "17:00", "18:00", "booking_outside_hours"],
  ])("refuse %s", (_, date, start, end, expected) => {
    expect(problem(date, start, end)).toBe(expected);
  });
  it("bind every time of a series", () => {
    expect(problem("2027-01-12", "17:00", "18:00", "2027-01-26")).toBeNull();
    // The Monday in the middle is closed.
    expect(problem("2027-01-11", "14:00", "15:00", "2027-01-25")).toBe("booking_outside_hours");
  });
});

describe("spaces", () => {
  // Three courts and two halves of six units.
  const units = {
    whole: [1, 2, 3, 4, 5, 6],
    halfA: [1, 2, 3],
    halfB: [4, 5, 6],
    court1: [1, 2],
    court2: [3, 4],
    court3: [5, 6],
  };
  it("collide exactly when they share a unit", () => {
    const free: string[] = [];
    const names = Object.keys(units) as (keyof typeof units)[];
    for (const a of names) {
      for (const b of names) {
        if (a < b && !spacesCollide(units[a], units[b])) free.push(`${a}+${b}`);
      }
    }
    expect(free.sort()).toEqual([
      "court1+court2",
      "court1+court3",
      "court1+halfB",
      "court2+court3",
      "court3+halfA",
      "halfA+halfB",
    ]);
  });

  it("suggest the nearest free time in the same space, and the same time in another", () => {
    const at = (time: string) =>
      bookingTimes({ date: "2027-01-12", startTime: time, endTime: "24:00" }, ZONE)[0]!.startsAt;
    const taken = units.whole.map((unit) => ({
      unit,
      startsAt: at("18:00"),
      endsAt: at(unit <= 2 ? "19:00" : "20:00"),
    }));
    const found = suggestBookingTimes({
      wanted: { spaceId: "court3", date: "2027-01-12", startTime: "18:30", endTime: "19:30" },
      spaces: Object.entries(units).map(([id, u]) => ({ id, name: id, units: u })),
      busy: taken,
      open: { opens: "16:00", closes: "22:00" },
      slotMinutes: 30,
      bufferMinutes: 0,
      earliest: new Date("2027-01-01T00:00:00Z"),
      timeZone: ZONE,
    });
    expect(found.map((s) => `${s.spaceId} ${s.startTime}-${s.endTime}`)).toEqual([
      "court1 19:00-20:00",
      "court3 17:00-18:00",
      "whole 17:00-18:00",
    ]);
    expect(
      suggestBookingTimes({
        wanted: { spaceId: "court3", date: "2027-01-12", startTime: "18:30", endTime: "19:30" },
        spaces: [{ id: "court3", name: "court3", units: units.court3 }],
        busy: taken,
        open: null,
        slotMinutes: 30,
        bufferMinutes: 0,
        earliest: new Date(0),
        timeZone: ZONE,
      }),
    ).toEqual([]);
  });
});

describe("a setup", () => {
  const valid = {
    active: true,
    unitCount: 2,
    slotMinutes: 30 as const,
    maxDaysAhead: 400,
    minHoursBefore: 0,
    bufferMinutes: 0,
    freeCancelDays: 7,
    directFor: "none" as const,
    directWeekdays: [],
    membersMayRent: false,
    spaces: [{ name: "Hela", units: [1, 2] }],
    hours: { weekly: [], dates: [] },
  };
  it("refuses two spaces of one name, units that are not there and hours that end first", () => {
    const paths = (input: unknown) =>
      UpdateBookingSetupSchema.safeParse(input).error?.issues.map((i) => i.path.join("."));
    expect(paths(valid)).toBeUndefined();
    expect(paths({ ...valid, spaces: [...valid.spaces, { name: "hela", units: [3] }] })).toEqual([
      "spaces.1.name",
      "spaces.1.units",
    ]);
    expect(
      paths({
        ...valid,
        hours: {
          weekly: [{ weekday: 1, opens: "10:00", closes: "09:00" }],
          dates: [{ date: "2027-01-01", opens: "10:00", closes: null }],
        },
      }),
    ).toEqual(["hours.weekly.0.closes", "hours.dates.0.closes"]);
  });
});
