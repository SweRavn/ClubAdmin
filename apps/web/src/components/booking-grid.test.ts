// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { collisionsOf, dayGrid, minutesOnDay } from "./booking-grid.ts";

const timeZone = "Europe/Stockholm";
const hall = { name: "hall", units: [1, 2] };
const a = { name: "a", units: [1] };
const b = { name: "b", units: [2] };
const booking = (id: string, startsAt: string, endsAt: string, space: { units: number[] }) => ({
  id,
  startsAt,
  endsAt,
  space,
});

describe("dayGrid", () => {
  const grid = dayGrid({
    date: "2027-01-12",
    timeZone,
    opens: "17:00",
    closes: "20:00",
    spaces: [hall, a, b],
    items: [
      booking("x", "2027-01-12T17:00:00Z", "2027-01-12T18:00:00Z", a),
      booking("y", "2027-01-12T17:30:00Z", "2027-01-12T18:15:00Z", b),
      booking("z", "2027-01-12T19:00:00Z", "2027-01-12T19:30:00Z", hall),
    ],
  });
  const kinds = (i: number) =>
    grid.columns[i]!.map((c) =>
      c.kind === "taken" ? `${c.items.map((x) => x.id).join("+")}/${c.rows}` : c.kind,
    );

  it("has a row per half hour, also for what is booked after closing", () => {
    expect(grid.rows.map((r) => r.time)).toEqual([
      "17:00",
      "17:30",
      "18:00",
      "18:30",
      "19:00",
      "19:30",
      "20:00",
    ]);
  });

  it("takes every space that shares a unit, in one cell where bookings meet", () => {
    expect(kinds(0)).toEqual(["free", "free", "x+y/3", "covered", "covered", "free", "z/1"]);
    expect(kinds(1)).toEqual(["free", "free", "x/2", "covered", "free", "free", "z/1"]);
    expect(kinds(2)).toEqual(["free", "free", "free", "y/2", "covered", "free", "z/1"]);
  });

  it("is empty on a closed day with nothing booked", () => {
    expect(
      dayGrid({ date: "2027-01-12", timeZone, opens: null, closes: null, spaces: [a], items: [] }),
    ).toEqual({ rows: [], columns: [[]] });
  });
});

describe("minutesOnDay", () => {
  const night = { startsAt: "2027-01-12T22:00:00Z", endsAt: "2027-01-13T01:00:00Z" };

  it("cuts a booking over midnight at the day", () => {
    expect(minutesOnDay(night, "2027-01-12", timeZone)).toEqual({ from: 1380, to: 1440 });
    expect(minutesOnDay(night, "2027-01-13", timeZone)).toEqual({ from: 0, to: 120 });
    expect(minutesOnDay(night, "2027-01-14", timeZone)).toBeNull();
  });
});

it("collisionsOf names the spaces that share a unit", () => {
  expect(collisionsOf([hall, a, b]).map((c) => c.others.map((o) => o.name))).toEqual([
    ["a", "b"],
    ["hall"],
    ["hall"],
  ]);
});
