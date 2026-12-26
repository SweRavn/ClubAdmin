// SPDX-License-Identifier: AGPL-3.0-only
// The logic of the everyday actions (P2.7g): the title from the kind, the
// call-up's left-out list, the activity's body, the return-time default,
// the sessions waiting for attendance, who announcements may go to, and the
// API's field errors.

import { ApiError } from "@laganda/api-client";

import {
  activityBody,
  activityValuesOf,
  defaultReturnTime,
  errorsByField,
  followTitle,
  kindTitle,
  leftOut,
  newActivityValues,
  startKind,
  timeOnDay,
} from "./activity-logic.ts";
import { announceGroups, mayAnnounceToClub } from "./announcement-logic.ts";
import { isLeaderFunction, sheetAccess, waitingSessions } from "./attendance-logic.ts";
import { formErrorsOf } from "./form.tsx";

const titles = { training: "Träning", match: "Match", meeting: "Möte", other: "Övrigt" };
const zone = "Europe/Stockholm";
const match = { kind: "match" as const, own: null };

describe("title from kind", () => {
  it("is the kind's name, or what 'other' is called", () => {
    expect(kindTitle("match", "", titles)).toBe("Match");
    expect(kindTitle("other", " Lunch ", titles)).toBe("Lunch");
    expect(kindTitle("other", "", titles)).toBe("Övrigt");
  });

  it("is a kind of the group's profile (P3.23): its name, and only its key when changing", () => {
    const own = { key: "own_camp", name: "Läger" };
    const base = newActivityValues(new Date("2026-11-26T10:00:00Z"), zone, titles, match);
    const v = { ...base, own, kind: "other" as const, title: "" };
    expect(kindTitle("other", "", titles, own)).toBe("Läger");
    const made = activityBody(v, zone, titles, false);
    expect("body" in made && made.body).toMatchObject({
      kind: "other",
      profileKind: "own_camp",
      title: "Läger",
    });
    const changed = activityBody(v, zone, titles, true);
    expect("body" in changed && "kind" in changed.body).toBe(false);
    // Another kind takes it away; a new activity says nothing about it.
    const other = activityBody(base, zone, titles, true);
    expect("body" in other && other.body).toMatchObject({ kind: "match", profileKind: null });
    const fresh = activityBody(base, zone, titles, false);
    expect("body" in fresh && "profileKind" in fresh.body).toBe(false);
  });

  it("follows the kind until the person writes a title", () => {
    expect(followTitle("Match", "Match", "Träning", titles)).toBe("Träning");
    expect(followTitle("", "Match", "Möte", titles)).toBe("Möte");
    expect(followTitle("Lunch", "Lunch", "Match", titles)).toBe("Match");
    expect(followTitle("Cupfinal", "Match", "Träning", titles)).toBe("Cupfinal");
  });

  it("is sent as the kind's name when the title is left empty", () => {
    const v = {
      ...newActivityValues(new Date("2026-11-26T10:00:00Z"), zone, titles, match),
      title: "",
    };
    const result = activityBody(v, zone, titles, false);
    expect("body" in result && result.body.title).toBe("Match");
  });
});

describe("the kind a new activity begins with", () => {
  const camp = { key: "own_camp", name: "Läger", base: "other" };
  const begin = (defaults: Parameters<typeof startKind>[0]) =>
    newActivityValues(new Date("2026-11-26T10:00:00Z"), zone, titles, startKind(defaults, [camp]));

  it("is what the server says, with its title and its usual answers", () => {
    expect(begin({ kind: "match", profileKind: null })).toMatchObject({
      kind: "match",
      title: "Match",
      responseMode: "requested",
    });
    expect(begin({ kind: "other", profileKind: "own_camp" })).toMatchObject({
      kind: "other",
      own: { key: "own_camp", name: "Läger" },
      title: "Läger",
      responseMode: "none",
    });
  });

  it("is training without an answer, or with one this version does not know", () => {
    const training = { kind: "training", own: null, title: "Träning", responseMode: "optional" };
    expect(begin(undefined)).toMatchObject(training);
    expect(begin({ kind: "sleepover", profileKind: "gone" })).toMatchObject(training);
  });
});

describe("call-up", () => {
  it("lists those offered but not ticked, once", () => {
    expect(leftOut(["a", "b", "c", "b"], new Set(["a"]))).toEqual(["b", "c"]);
    expect(leftOut(["a"], new Set(["a"]))).toEqual([]);
  });
});

describe("activity body", () => {
  const base = newActivityValues(new Date("2026-11-26T10:00:00Z"), zone, titles, match);

  it("turns local times in the club's zone into UTC", () => {
    const result = activityBody({ ...base, meetTime: "17:30" }, zone, titles, false);
    if (!("body" in result)) throw new Error("expected a body");
    expect(result.body.startsAt).toBe("2026-11-27T17:00:00.000Z");
    expect(result.body.endsAt).toBe("2026-11-27T18:30:00.000Z");
    expect(result.body.meetAt).toBe("2026-11-27T16:30:00.000Z");
    expect(result.body).not.toHaveProperty("opponent");
  });

  it("finds an end before the start and a deadline after it", () => {
    const result = activityBody(
      { ...base, endTime: "17:00", respondByDate: "2026-11-28" },
      zone,
      titles,
      false,
    );
    expect("fields" in result && errorsByField(result.fields)).toEqual({
      endTime: "event_period_invalid",
      respondByDate: "respond_by_after_start",
    });
  });

  it("clears empty fields when changing", () => {
    const result = activityBody(base, zone, titles, true);
    if (!("body" in result)) throw new Error("expected a body");
    expect(result.body.opponent).toBeNull();
    expect(result.body.locationId).toBeNull();
    expect(result.body).not.toHaveProperty("allDay");
  });

  it("reads an activity back into the form's values", () => {
    const v = activityValuesOf(
      {
        kind: "training",
        title: "Träning",
        startsAt: "2026-06-01T16:00:00Z",
        endsAt: "2026-06-01T17:30:00Z",
        allDay: false,
        meetAt: null,
        meetPlace: null,
        location: { id: "loc" },
        locationText: null,
        opponent: null,
        homeAway: null,
        competition: null,
        carpoolReturnMinutes: 20,
        notes: null,
      },
      zone,
    );
    expect([v.date, v.startTime, v.endTime, v.locationId, v.carpoolReturnMinutes]).toEqual([
      "2026-06-01",
      "18:00",
      "19:30",
      "loc",
      "20",
    ]);
  });
});

describe("return-time default", () => {
  it("is the car pool's defaultReturnAt in the club's zone", () => {
    expect(defaultReturnTime("2026-11-27T18:50:00Z", "2026-11-27T18:30:00Z", zone)).toBe("19:50");
  });

  it("falls back to the end plus the minutes", () => {
    expect(defaultReturnTime(undefined, "2026-11-27T18:30:00Z", zone)).toBe("19:45");
    expect(defaultReturnTime(null, "2026-11-27T18:30:00Z", zone, 20)).toBe("19:50");
    expect(defaultReturnTime(null, null, zone)).toBe("");
  });

  it("puts a time on the activity's day, the way home never before the start", () => {
    const start = "2026-11-27T22:00:00Z"; // 23:00 local
    expect(timeOnDay("22:30", start, zone)).toBe("2026-11-27T21:30:00.000Z");
    expect(timeOnDay("00:30", start, zone, start)).toBe("2026-11-27T23:30:00.000Z");
    expect(timeOnDay("", start, zone)).toBeNull();
  });
});

describe("attendance waiting", () => {
  const now = Date.parse("2026-11-26T12:00:00Z");
  const READ = Date.parse("2026-11-26T11:00:00Z");
  const row = (activityId: string, startsAt: string, more: Record<string, unknown> = {}) => ({
    activityId,
    startsAt,
    title: activityId,
    timeZone: "Europe/Stockholm",
    groupId: "g",
    recorded: false,
    readAt: READ,
    ...more,
  });
  const left = (input: Partial<Parameters<typeof waitingSessions>[0]>, at = now) =>
    waitingSessions(
      {
        listed: [],
        coming: [],
        listReadAt: new Map([["g", READ]]),
        sheets: new Map(),
        waiting: new Map(),
        ...input,
      },
      at,
    ).map((s) => [s.activityId, s.left]);

  it("lists the sessions somebody lacks a mark in, newest first, once, until they are locked", () => {
    const listed = [
      row("a", "2026-11-20T17:00:00Z", { unmarked: 12 }),
      row("b", "2026-11-25T17:00:00Z", { unmarked: 3, recorded: true }),
      row("c", "2026-11-24T17:00:00Z", { unmarked: 0, recorded: true }),
      row("locked", "2026-10-24T17:00:00Z", { unmarked: null }),
      // Locked since the list was read.
      row("short", "2026-11-19T10:00:00Z", { unmarked: 2, lockDays: 7 }),
      row("d", "2026-11-27T17:00:00Z", { unmarked: 5 }),
      row("b", "2026-11-25T17:00:00Z", { unmarked: 3, recorded: true }),
    ];
    expect(left({ listed })).toEqual([
      ["b", 3],
      ["a", 12],
    ]);
  });

  it("works with a server that does not count", () => {
    const listed = [
      row("a", "2026-11-20T17:00:00Z"),
      row("b", "2026-11-25T17:00:00Z", { recorded: true }),
      row("c", "2026-11-24T17:00:00Z", { recorded: true }),
    ];
    const sheets = new Map([["c", { unmarked: ["x"], readAt: READ - 1 }]]);
    expect(left({ listed, sheets })).toEqual([
      ["c", 1],
      ["a", null],
    ]);
  });

  it("counts marks that wait on the phone as made, and the newer of list and sheet", () => {
    const listed = [row("a", "2026-11-25T17:00:00Z", { unmarked: 3 })];
    const waiting = new Map([["a", new Set(["x", "marked before"])]]);
    const older = new Map([["a", { unmarked: ["x", "y", "z", "u"], readAt: READ - 1 }]]);
    expect(left({ listed, waiting, sheets: older })).toEqual([["a", 2]]);
    const newer = new Map([["a", { unmarked: ["x", "y"], readAt: READ + 1 }]]);
    expect(left({ listed, waiting, sheets: newer })).toEqual([["a", 1]]);
    const all = new Map([["a", new Set(["x", "y"])]]);
    expect(left({ listed, waiting: all, sheets: newer })).toEqual([]);
  });

  it("has what opened after the list was read, from the schedule", () => {
    const coming = [
      { ...row("today", "2026-11-26T12:30:00Z"), status: "scheduled" },
      { ...row("later", "2026-11-26T14:00:00Z"), status: "scheduled" },
      { ...row("off", "2026-11-26T12:30:00Z"), status: "cancelled" },
      // The list, read after it began, does not have it: no longer the group's.
      { ...row("gone", "2026-11-26T10:30:00Z"), status: "scheduled" },
    ];
    const sheets = new Map([["today", { unmarked: ["x", "y"], readAt: READ }]]);
    expect(left({ coming })).toEqual([["today", null]]);
    expect(left({ coming, sheets })).toEqual([["today", 2]]);
  });

  it("knows that a sheet fetched the day before is open now, and for whom", () => {
    const sheet = {
      open: false,
      locked: false,
      canRecord: false,
      canCorrect: false,
      window: {
        startsAt: "2026-11-26T12:30:00Z",
        lockDays: 30,
        cancelled: false,
        mayRecord: true,
        mayCorrect: false,
      },
    };
    const hour = 3_600_000;
    expect(sheetAccess(sheet, now)).toMatchObject({ open: true, canRecord: true });
    expect(sheetAccess(sheet, now - hour)).toMatchObject({ open: false, canRecord: false });
    expect(sheetAccess(sheet, now + 31 * 24 * hour)).toMatchObject({
      locked: true,
      canRecord: false,
      canCorrect: false,
    });
    const off = { ...sheet, window: { ...sheet.window, cancelled: true } };
    expect(sheetAccess(off, now)).toMatchObject({ open: false, canRecord: false, opensAt: null });
    const registrar = { ...sheet, window: { ...sheet.window, mayRecord: false, mayCorrect: true } };
    expect(sheetAccess(registrar, now)).toMatchObject({ canRecord: false, canCorrect: false });
    // A server without the rule is believed.
    expect(sheetAccess({ ...sheet, window: undefined }, now)).toMatchObject({ canRecord: false });
  });

  it("takes leaders, not members or the physio", () => {
    expect(["member", "physio", "head_coach", "team_manager"].map(isLeaderFunction)).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
});

describe("announcement targets", () => {
  const groups = [
    { id: "g1", name: "F2017" },
    { id: "g2", name: "P2015" },
  ];

  it("are the groups with the group permission", () => {
    const p = {
      permissions: [],
      groups: [{ groupId: "g1", permissions: ["group.announcements.send"] }],
    };
    expect(mayAnnounceToClub(p)).toBe(false);
    expect(announceGroups(p, groups)).toEqual([{ id: "g1", name: "F2017" }]);
  });

  it("are every group and the club with the club permission", () => {
    const p = { permissions: ["club.announcements.send"], groups: [] };
    expect(mayAnnounceToClub(p)).toBe(true);
    expect(announceGroups(p, groups)).toHaveLength(2);
  });
});

describe("form errors", () => {
  it("takes each field's first code and the form's detail code", () => {
    const error = new ApiError(
      422,
      {
        type: "https://example.test/problems#validation",
        title: "Invalid",
        status: 422,
        requestId: "r",
        detail: "invalid_input",
        errors: [
          { location: "body", path: "title", code: "too_small", message: "x" },
          { location: "body", path: "title", code: "too_big", message: "x" },
          { location: "body", path: "notCalledUp[0]", code: "invalid_format", message: "x" },
        ],
      },
      undefined,
    );
    expect(formErrorsOf(error)).toEqual({
      form: "invalid_input",
      fields: { title: "too_small", notCalledUp: "invalid_format" },
    });
    expect(formErrorsOf(null)).toEqual({ form: null, fields: {} });
    expect(formErrorsOf(new Error("offline")).form).toBe("failed");
  });
});
