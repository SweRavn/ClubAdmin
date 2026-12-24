// SPDX-License-Identifier: AGPL-3.0-only
import {
  CreateBookingRequestSchema,
  CreateGroupBookingRequestSchema,
  DecideBookingRequestSchema,
  UpdateBookingSetupSchema,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { BOOKING_ACTIONS, bookingSetupOf } from "./booking-actions.ts";
import type { ApiCall } from "./form-action.ts";

const [CLUB, PLACE, SPACE, GROUP, REQUEST, BOOKING] = [1, 2, 3, 4, 5, 6].map(
  (n) => `0199a000-0000-7000-8000-00000000000${n}`,
) as [string, string, string, string, string, string];
const form = (entries: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [name, value] of Object.entries(entries)) {
    for (const v of [value].flat()) f.append(name, v);
  }
  return f;
};
const call = (action: string, entries: Record<string, string | string[]>) =>
  BOOKING_ACTIONS[action]!.call(form(entries)) as ApiCall;

const SETUP = {
  clubId: CLUB,
  locationId: PLACE,
  active: "on",
  unitCount: "3",
  slotMinutes: "15",
  maxDaysAhead: "365",
  minHoursBefore: "24",
  bufferMinutes: "15",
  freeCancelDays: "7",
  direct: "on",
  directWeekday: ["1", "2"],
  "s0.id": SPACE,
  "s0.name": "Hela hallen",
  "s0.unit": ["1", "2", "3"],
  "s1.name": "Plan A",
  "s1.unit": "1",
  "s2.name": "",
  "w1.opens": "16:00",
  "w1.closes": "00:00",
  "d0.date": "2026-12-24",
  "d1.date": "2026-12-26",
  "d1.opens": "10:00",
  "d1.closes": "14:00",
};

describe("a place's setup", () => {
  it("is read from its rows; empty rows and closed days are left out", () => {
    const { path, method, body } = call("booking-setup", SETUP);
    expect([method, path]).toEqual([
      "PUT",
      `/api/v1/clubs/${CLUB}/locations/${PLACE}/booking-setup`,
    ]);
    expect(UpdateBookingSetupSchema.parse(body)).toMatchObject({
      active: true,
      unitCount: 3,
      slotMinutes: 15,
      directFor: "groups",
      directWeekdays: [1, 2],
      membersMayRent: false,
      spaces: [
        { id: SPACE, name: "Hela hallen", units: [1, 2, 3] },
        { name: "Plan A", units: [1] },
      ],
      hours: {
        weekly: [{ weekday: 1, opens: "16:00", closes: "24:00" }],
        dates: [
          { date: "2026-12-24", opens: null, closes: null },
          { date: "2026-12-26", opens: "10:00", closes: "14:00" },
        ],
      },
      confirm: false,
    });
  });

  it("says what is wrong next to the field", () => {
    expect(
      bookingSetupOf(
        form({
          "s0.name": "Plan A",
          "s1.name": "plan a",
          "s1.unit": "1",
          "w2.opens": "18:00",
          "w3.opens": "18:00",
          "w3.closes": "17:00",
        }),
      ),
    ).toEqual({
      fields: {
        "s0.unit": "booking_units",
        "s1.name": "booking_space_name",
        "w2.closes": "required",
        "w3.closes": "booking_hours",
      },
    });
  });

  it("keeps what was typed and says what is affected until it is confirmed", () => {
    const action = BOOKING_ACTIONS["booking-setup"]!;
    const result = { saved: false, effects: { activities: 4, spaces: [{ upcoming: 2 }] } };
    expect(action.unfinished!(result)).toBe(true);
    expect(action.done(form(SETUP), result)).toBe(
      `/clubs/${CLUB}/facilities/${PLACE}/settings?draft=1&affected=4-1-2&units=3`,
    );
    expect(action.unfinished!({ saved: true })).toBe(false);
    expect(action.done(form(SETUP), { saved: true })).toBe(
      `/clubs/${CLUB}/facilities/${PLACE}/settings?saved=1`,
    );
  });
});

describe("asking for a time", () => {
  const time = {
    clubId: CLUB,
    spaceId: SPACE,
    purpose: "training",
    date: "2027-01-12",
    start: "18:00",
    end: "19:30",
  };

  it("goes to the group, or to the club for oneself and a blocked time", () => {
    const group = call("booking-request", { ...time, who: `group:${GROUP}` });
    expect(group.path).toBe(`/api/v1/groups/${GROUP}/booking-requests`);
    expect(CreateGroupBookingRequestSchema.parse(group.body)).toMatchObject({
      startTime: "18:00",
      endTime: "19:30",
    });
    for (const who of ["me", "none"]) {
      const own = call("booking-request", { ...time, who, note: "Kalas" });
      expect(own.path).toBe(`/api/v1/clubs/${CLUB}/booking-requests`);
      expect(CreateBookingRequestSchema.parse(own.body)).toMatchObject({
        renter: who,
        note: "Kalas",
      });
    }
    expect(call("booking-request", { ...time, who: "group:x" })).toBeNull();
    expect(call("booking-request", { ...time, who: "someone" })).toBeNull();
  });

  it("leaves the taken dates out when only the free times are wanted", () => {
    const series = { ...time, who: `group:${GROUP}`, until: "2027-03-02", taken: ["2027-01-19"] };
    expect(call("booking-request", { ...series, only: "free" }).body).toMatchObject({
      repeatUntil: "2027-03-02",
      skipDates: ["2027-01-19"],
    });
    expect(call("booking-request", series).body).not.toHaveProperty("skipDates");
  });

  it("goes on to the request", () => {
    const action = BOOKING_ACTIONS["booking-request"]!;
    expect(action.done(form(time), { id: REQUEST, status: "requested" })).toBe(
      `/booking-requests/${REQUEST}?saved=created`,
    );
    expect(action.done(form(time), { id: REQUEST, status: "approved" })).toBe(
      `/booking-requests/${REQUEST}?saved=booked`,
    );
  });
});

describe("answering and cancelling", () => {
  it("needs a reason to decline", () => {
    const { body } = call("booking-decide", { requestId: REQUEST, decision: "approve_free" });
    expect(DecideBookingRequestSchema.parse(body).decision).toBe("approve_free");
    expect(call("booking-decide", { requestId: REQUEST, decision: "decline" })).toEqual({
      invalid: "invalid_input",
      fields: { reason: "required" },
    });
  });

  it("cancels one time or all that is left", () => {
    expect(call("booking-cancel", { requestId: REQUEST, bookingId: BOOKING }).path).toBe(
      `/api/v1/bookings/${BOOKING}/cancellation`,
    );
    expect(call("booking-cancel", { requestId: REQUEST }).path).toBe(
      `/api/v1/booking-requests/${REQUEST}/cancellation`,
    );
  });

  it("is among the form actions", () => {
    for (const name of Object.keys(BOOKING_ACTIONS)) expect(FORM_ACTIONS).toHaveProperty(name);
  });
});
