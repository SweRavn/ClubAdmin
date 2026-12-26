// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS, groupActivity } from "./actions.ts";
import { choicesOf, detailsOf, PROFILE_ACTIONS, profileOf } from "./profile-actions.ts";

const CLUB = "0199a000-0000-7000-8000-000000000001";
const GROUP = "0199a000-0000-7000-8000-000000000002";
const [A, B, C] = [3, 4, 5].map((n) => `0199a000-0000-7000-8000-00000000000${n}`) as [
  string,
  string,
  string,
];
const M = "0199a000-0000-7000-8000-000000000009";
const form = (entries: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [name, value] of Object.entries(entries)) {
    for (const v of [value].flat()) f.append(name, v);
  }
  return f;
};

describe("a club's own profile", () => {
  it("is read from its rows, with new keys where there are none and empty rows left out", () => {
    const typed = profileOf(
      form({
        name: "Boule",
        family: "sport",
        isSport: "on",
        "member.one": "Kastare",
        "k0.name": "Grillkväll",
        "k0.key": "own_grill",
        "k0.base": "meeting",
        "k1.name": "",
        "f0.name": "Bana",
        "f0.on": "activity",
        "f0.type": "number",
        tool: ["score", "unknown"],
      }),
    );
    expect(typed).toMatchObject({
      content: {
        name: "Boule",
        sport: "Boule",
        words: { member: { key: null, one: "Kastare", many: "Kastare" }, leader: null },
        kinds: [{ key: "own_grill", name: "Grillkväll", base: "meeting" }],
        fields: [{ name: "Bana", on: "activity", type: "number", readers: "group" }],
        tools: ["score"],
      },
    });
    expect("content" in typed && typed.content.fields[0]?.key).toMatch(/^own_[a-z0-9]{20}$/);
  });

  it("says what is wrong next to the field", () => {
    expect(
      profileOf(
        form({
          "f0.name": "Allergi",
          "f0.on": "member",
          "f1.name": "Hand",
          "f1.type": "choice",
          "f1.choices": "Höger",
        }),
      ),
    ).toEqual({
      fields: {
        name: "required",
        "f0.type": "profile_member_text",
        "f1.choices": "profile_two_choices",
      },
    });
  });

  it("choices keep their keys when they are moved or renamed", () => {
    const before = [
      { key: "own_a", name: "Höger" },
      { key: "own_b", name: "Vänster" },
    ];
    expect(choicesOf("Vänster\nHöger", before).map((c) => c.key)).toEqual(["own_b", "own_a"]);
    expect(choicesOf("Höger hand\nVänster", before)[0]).toEqual({
      key: "own_a",
      name: "Höger hand",
    });
    const added = choicesOf("Höger\nBåda\nVänster\n", before);
    expect(added.map((c) => c.name)).toEqual(["Höger", "Båda", "Vänster"]);
    expect(new Set(added.map((c) => c.key)).size).toBe(3);
  });
});

it("details are read by their type; an empty one empties the field when changing", () => {
  const filled = {
    "fieldType.a": "number",
    "field.a": "1 200,5",
    "fieldType.b": "yes_no",
    "field.b": "false",
    "fieldType.c": "text",
    "field.c": "",
  };
  expect(detailsOf(form(filled), true)).toEqual({ a: 1200.5, b: false, c: null });
  expect(detailsOf(form(filled), false)).toEqual({ a: 1200.5, b: false });
  expect(detailsOf(form({ "fieldType.a": "number", "field.a": "tolv" }), true)).toBeNull();
});

describe("a group's parts", () => {
  const base = {
    groupId: GROUP,
    part: [A, B, C],
    [`name.${A}`]: "Ett",
    [`name.${B}`]: "Två",
    [`name.${C}`]: "Tre",
    [`member.${M}`]: B,
  };
  const body = (extra: Record<string, string>) => {
    const call = PROFILE_ACTIONS["group-parts"]!.call(form({ ...base, ...extra }));
    return (
      call as {
        body: { parts: { id?: string; membershipIds: string[] }[]; withoutPart: string[] };
      }
    ).body;
  };
  it("have different names, said at the field", () => {
    const call = (extra: Record<string, string>) =>
      PROFILE_ACTIONS["group-parts"]!.call(form({ ...base, ...extra }));
    expect(call({ newPart: "två" })).toMatchObject({ fields: { newPart: "name_used_twice" } });
    expect(call({ [`name.${C}`]: "" })).toMatchObject({ fields: { [`name.${C}`]: "required" } });
  });
  it("are saved as they stand, with one moved up, removed or added", () => {
    expect(body({}).parts.map((p) => p.membershipIds)).toEqual([[], [M], []]);
    expect(body({ up: C }).parts.map((p) => p.id)).toEqual([A, C, B]);
    expect(body({ up: A }).parts.map((p) => p.id)).toEqual([A, B, C]);
    // Who was in the part that goes is in none.
    expect(body({ remove: B })).toMatchObject({ parts: [{ id: A }, { id: C }], withoutPart: [M] });
    expect(body({ newPart: "Fyra" }).parts[3]).toEqual({ name: "Fyra", membershipIds: [] });
  });
});

describe("a concert's order", () => {
  const rows = { activityId: GROUP, work: [A, B, A], "note.0": "Först", "note.2": "Extranummer" };
  const items = (extra: Record<string, string>) =>
    (
      PROFILE_ACTIONS["activity-works"]!.call(form({ ...rows, ...extra })) as {
        body: { items: { workId: string; note: string | null }[] };
      }
    ).body.items.map((i) => [i.workId, i.note]);
  const first = [A, "Först"];
  const second = [B, null];
  const encore = [A, "Extranummer"];
  it("is saved as it stands, with one moved, taken out or added", () => {
    expect(items({})).toEqual([first, second, encore]);
    expect(items({ up: "2" })).toEqual([first, encore, second]);
    expect(items({ up: "0" })).toEqual([first, second, encore]);
    expect(items({ down: "0" })).toEqual([second, first, encore]);
    expect(items({ remove: "0" })).toEqual([second, encore]);
    expect(items({ dragged: "0", dropped: "2" })).toEqual([second, encore, first]);
    expect(items({ add: C })).toEqual([first, second, encore, [C, null]]);
    // A place that is not there changes nothing.
    expect(items({ remove: "7", up: "x" })).toEqual([first, second, encore]);
  });
});

it("a work: what is wrong is said at the field, and sheet music not shown is not named", () => {
  const call = (fields: Record<string, string>) =>
    PROFILE_ACTIONS.work!.call(form({ groupId: GROUP, ...fields }));
  expect(call({ title: "", minutes: "0" })).toMatchObject({
    fields: { title: "required", minutes: "invalid" },
  });
  expect(call({ title: "Aftonen", minutes: "4" })).toMatchObject({
    method: "POST",
    body: { title: "Aftonen", composer: null, minutes: 4 },
  });
  expect(call({ title: "Aftonen", workId: A })).not.toHaveProperty("body.documentIds");
  expect(call({ title: "Aftonen", workId: A, documents: "1" })).toMatchObject({
    method: "PATCH",
    body: { documentIds: [] },
  });
});

it("one tap: the club's and a group's profile, and a tool", () => {
  const call = (action: string, fields: Record<string, string>) =>
    PROFILE_ACTIONS[action]!.call(form({ clubId: CLUB, groupId: GROUP, ...fields }));
  expect(call("group-profile", { profile: "key:football" })).toMatchObject({
    body: { profile: { key: "football" } },
  });
  expect(call("group-profile", { profile: "inherit" })).toMatchObject({ body: { profile: null } });
  expect(call("group-profile", { profile: "football" })).toBeNull();
  expect(
    call("activity-profile-tool", { profile: `id:${A}`, tool: "notes", enabled: "false" }),
  ).toMatchObject({
    path: `/api/v1/clubs/${CLUB}/tools/notes`,
    body: { profile: { id: A }, enabled: false },
  });
});

it("an activity's kind is one of the profile's or a usual one", () => {
  const times = { timeZone: "Europe/Stockholm", date: "2027-02-01", startTime: "18:00" };
  const kind = (action: string, value: string) =>
    (
      FORM_ACTIONS[action]!.call(
        form({
          ...times,
          endTime: "19:00",
          groupId: GROUP,
          activityId: A,
          kind: value,
          title: "X",
        }),
      ) as { body: Record<string, unknown> }
    ).body;
  expect(kind("create-activity", "profile.cup")).toMatchObject({
    kind: "other",
    profileKind: "cup",
  });
  expect(kind("update-activity", "profile.cup")).toMatchObject({ profileKind: "cup" });
  expect(kind("update-activity", "profile.cup")).not.toHaveProperty("kind");
  expect(kind("update-activity", "match")).toMatchObject({ kind: "match", profileKind: null });
});

describe("what a group does", () => {
  const other = JSON.stringify({
    name: "Annan idrott",
    family: "sport",
    sport: null,
    words: { member: null, leader: null, part: null },
    kinds: [],
    fields: [],
    tools: [],
  });

  it("a sport that is not in the list becomes the club's own and is chosen at once", () => {
    const calls = PROFILE_ACTIONS["group-own-sport"]!.call(
      form({ clubId: CLUB, groupId: GROUP, name: "Judo", content: other }),
    );
    if (!calls || !("length" in calls)) throw new Error("two calls expected");
    expect(calls[0]).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/activity-profiles`,
      body: { content: { name: "Judo", sport: "Judo", family: "sport" } },
    });
    expect(calls[1]!.path).toBe(`/api/v1/groups/${GROUP}/profile`);
    expect(calls[1]!.bodyFrom?.({ id: A })).toEqual({ profile: { id: A } });
  });

  it("a sport without a name, or a page that was tampered with, is refused", () => {
    const own = PROFILE_ACTIONS["group-own-sport"]!;
    expect(own.call(form({ clubId: CLUB, groupId: GROUP, name: "", content: other }))).toBeNull();
    expect(own.call(form({ clubId: CLUB, groupId: GROUP, name: "Judo", content: "{" }))).toBeNull();
  });

  it("a new group's sport and form are one choice, and two calls", () => {
    expect(groupActivity("")).toEqual({ profile: null, form: null });
    expect(groupActivity("key:football")).toEqual({ profile: { key: "football" }, form: null });
    expect(groupActivity(`id:${A} key:volleyball_4v4_6`)).toEqual({
      profile: { id: A },
      form: { key: "volleyball_4v4_6" },
    });
    expect(groupActivity("key:football key:football_7 more")).toBeNull();
    expect(groupActivity("key:volleyball 4")).toBeNull();
    const create = FORM_ACTIONS["create-group"]!;
    const made = { clubId: CLUB, name: "F2016", kind: "team" };
    const calls = create.call(form({ ...made, activity: "key:volleyball key:volleyball_4v4_6" }));
    if (!calls || !("length" in calls)) throw new Error("two calls expected");
    expect(calls[0]!.body).toMatchObject({ profile: { key: "volleyball" } });
    // Without the group there is no form; without the form the group is still there.
    expect(calls[1]!.pathFrom?.({ id: GROUP })).toBe(`/api/v1/groups/${GROUP}/match-formats`);
    expect(calls[1]!.failedAt?.({ id: GROUP })).toBe(`/groups/${GROUP}/profile`);
    expect(create.call(form(made))).not.toBeInstanceOf(Array);
  });
});
