// SPDX-License-Identifier: AGPL-3.0-only
// The event forms say what is wrong per field (P2.7c).
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  data.set("clubId", CLUB);
  data.set("timeZone", "Europe/Stockholm");
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe("event forms with field errors (P2.7c)", () => {
  const create = FORM_ACTIONS["create-event"]!;

  it("names the missing title and start date", () => {
    expect(create.call(form({ title: "", startDate: "" }))).toEqual({
      invalid: "invalid_input",
      fields: { title: "required", startDate: "required" },
    });
  });

  it("names a date or time that is not one", () => {
    expect(
      create.call(form({ title: "Höstfest", startDate: "2026-13-40x", startTime: "25:00" })),
    ).toEqual({
      invalid: "invalid_input",
      fields: { startDate: "invalid_date", startTime: "invalid_time" },
    });
  });

  it("puts an end before the start on the end", () => {
    expect(
      create.call(
        form({ title: "Höstfest", startDate: "2026-12-01", startTime: "18:00", endTime: "17:00" }),
      ),
    ).toEqual({ invalid: "event_period_invalid", fields: { endTime: "event_period_invalid" } });
  });

  it("names a capacity that is not a whole number above zero", () => {
    expect(create.call(form({ title: "Läger", startDate: "2026-12-01", capacity: "0" }))).toEqual({
      invalid: "invalid_input",
      fields: { capacity: "invalid_number" },
    });
  });

  it("maps the API's request fields to the form's", () => {
    expect(create.apiFields).toMatchObject({ startsAt: "startDate", endsAt: "endDate" });
    expect(FORM_ACTIONS["update-event"]!.apiFields).toBe(create.apiFields);
  });
});

describe("the club's carpool settings", () => {
  it("send the default minutes home, from the form's own field", () => {
    const settings = FORM_ACTIONS["carpool-club-settings"]!;
    expect(settings.call(form({ returnMinutes: "20" }))).toMatchObject({
      body: { returnMinutes: 20 },
    });
    expect(settings.call(form({ returnMinutes: "" }))).toMatchObject({
      body: { returnMinutes: null },
    });
  });
});

describe("short forms (P3.33)", () => {
  const ID = "0199a000-0000-7000-8001-000000000002";
  const create = FORM_ACTIONS["create-activity"]!;
  const base = {
    groupId: ID,
    kind: "training",
    title: "Träning",
    date: "2026-12-01",
    startTime: "18:00",
    endTime: "19:00",
  };
  const bodyOf = (values: Record<string, string>) =>
    (create.call(form({ ...base, ...values })) as { body: Record<string, unknown> }).body;

  it("send a match's own fields for a match only, or where the activity had them", () => {
    const match = { opponent: "Motståndarna", homeAway: "home", competition: "Serien" };
    expect(bodyOf(match)).not.toHaveProperty("opponent");
    expect(bodyOf(match)).not.toHaveProperty("homeAway");
    expect(bodyOf({ ...match, kind: "match" })).toMatchObject(match);
    // One of the profile's own kinds: its base is not in the form.
    expect(bodyOf({ ...match, kind: "profile.cup" })).toMatchObject(match);
    expect(bodyOf({ ...match, matchFields: "1" })).toMatchObject(match);
  });

  it("send a written place only when another place is chosen", () => {
    const place = { placeChoice: "1", locationText: "Skolan" };
    expect(bodyOf({ ...place, locationId: "" })).not.toHaveProperty("locationText");
    expect(bodyOf({ ...place, locationId: "other" })).toMatchObject({ locationText: "Skolan" });
    expect(bodyOf({ ...place, locationId: ID })).toMatchObject({ locationId: ID });
    // A form with only the field.
    expect(bodyOf({ locationText: "Skolan" })).toMatchObject({ locationText: "Skolan" });
  });

  it("save the marks before saying that the list is done", () => {
    const record = FORM_ACTIONS["record-attendance"]!;
    const values = { activityId: ID, done: "1" };
    const post = { path: `/api/v1/activities/${ID}/attendance/done`, method: "POST" };
    expect(record.call(form(values))).toEqual(post);
    expect(record.call(form({ ...values, [`mark.${ID}`]: "absent" }))).toMatchObject([
      { method: "PUT", body: { marks: [{ personId: ID, status: "absent" }] } },
      post,
    ]);
    expect(record.done(form({ ...values, back: "/x" }), { told: 2, arrived: 1 })).toBe(
      "/x?told=2&arrived=1",
    );
  });

  it("read only the chosen repetition", () => {
    const series = FORM_ACTIONS["create-series"]!;
    const call = series.call(
      form({
        groupId: ID,
        title: "Träning",
        startsOn: "2026-12-01",
        endMode: "never",
        freq: "daily",
        ruleTime: "18:00",
        // Left from when it was weekly.
        "weekday.0": "2",
        "startTime.0": "17:00",
        "duration.0": "3",
      }),
    );
    expect(call).toMatchObject({ body: { rule: { freq: "daily", startTime: "18:00" } } });
  });
});
