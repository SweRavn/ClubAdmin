// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { trainingBody, trainingItemOf } from "./training-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-00000000000${n}`;
const [CLUB, ITEM, VERSION, A, B, C] = [1, 2, 3, 4, 5, 6].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const form = (entries: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [name, value] of Object.entries(entries)) {
    for (const v of [value].flat()) f.append(name, v);
  }
  return f;
};

describe("an exercise as typed", () => {
  const base = { kind: "exercise", title: " Kull ", language: "nb" };
  it("is read whole, empty fields as nothing and a removed picture left out", () => {
    const typed = trainingItemOf(
      form({
        ...base,
        instructions: "Ett\r\n\r\nTvå",
        ageFrom: "8",
        tag: ["game", "unknown"],
        "video.0.url": "",
        "video.1.url": "https://example.org/film",
        picture: [A, B],
        [`alt.${B}`]: "Två lag",
        removePicture: A,
      }),
    );
    expect(typed).toEqual({
      body: expect.objectContaining({
        title: "Kull",
        language: "nb",
        profileKey: null,
        instructions: "Ett\n\nTvå",
        ageFrom: 8,
        ageTo: null,
        tags: ["game"],
        videos: [{ url: "https://example.org/film", caption: null }],
        pictures: [{ id: B, alt: "Två lag" }],
      }) as unknown,
    });
  });

  it("has the pictures of its texts, whatever is taken out of the list (ADR 0088)", () => {
    const line = (picture: string, alt = "") => `![${alt}](picture:${picture})`;
    const typed = trainingItemOf(
      form({
        ...base,
        instructions: `Så:\n\n${line(A, "Start")}`,
        variations: `${line(C)}\n\n${line(A)}`,
        picture: [A, B],
        [`alt.${A}`]: "Egen",
        removePicture: A,
      }),
    );
    expect(typed).toMatchObject({
      body: {
        pictures: [
          { id: B, alt: null },
          { id: A, alt: "Start" },
          { id: C, alt: null },
        ],
      },
    });
    const many = Array.from({ length: 9 }, (_, i) => line(id(i))).join("\n\n");
    expect(trainingItemOf(form({ ...base, instructions: many }))).toEqual({
      fields: { instructions: "pictures_full" },
    });
  });

  it("says what is wrong per field", () => {
    const typed = trainingItemOf(
      form({
        kind: "exercise",
        title: "",
        ageFrom: "12",
        ageTo: "9",
        minutes: "700",
        "video.0.url": "http://example.org",
      }),
    );
    expect(typed).toEqual({
      fields: {
        title: "required",
        ageTo: "too_small",
        minutes: "invalid",
        "video.0.url": "invalid_format",
      },
    });
  });
});

describe("a session's blocks", () => {
  const base = {
    kind: "session",
    title: "Tisdag",
    "exercise.0": A,
    "minutes.0": "10",
    "text.0": "",
    "exercise.1": "",
    "minutes.1": "5",
    "text.1": "Vila",
    "exercise.2": B,
    "newer.2": C,
    "minutes.2": "20",
    "text.2": "Två lag",
  };
  const blocks = (extra: Record<string, string>) => {
    const typed = trainingItemOf(form({ ...base, ...extra }));
    if (!("body" in typed)) return typed.fields;
    return typed.body.blocks!.map((b) => [b.exerciseVersionId ?? b.text, b.minutes]);
  };
  it("are moved, taken out, renewed and added by the button used", () => {
    expect(blocks({})).toEqual([
      [A, 10],
      ["Vila", 5],
      [B, 20],
    ]);
    expect(blocks({ up: "1" })).toEqual([
      ["Vila", 5],
      [A, 10],
      [B, 20],
    ]);
    expect(blocks({ dragged: "0", dropped: "2" })).toEqual([
      ["Vila", 5],
      [B, 20],
      [A, 10],
    ]);
    // What is taken out may be wrong.
    expect(blocks({ remove: "1", "minutes.1": "" })).toEqual([
      [A, 10],
      [B, 20],
    ]);
    expect(blocks({ useNewer: "2" })).toContainEqual([C, 20]);
    expect(blocks({ add: `${C}:15` })).toHaveLength(4);
    expect(blocks({ newText: "Samling", newMinutes: "3" })).toContainEqual(["Samling", 3]);
  });
  it("need minutes, and a text without an exercise", () => {
    expect(blocks({ "minutes.0": "", "text.1": "" })).toEqual({
      "minutes.0": "required",
      "text.1": "required",
    });
  });
});

describe("the actions", () => {
  it("save only onto the version that was opened", () => {
    const save = (ifVersion: string) =>
      FORM_ACTIONS["training-save"]!.call(
        form({ clubId: CLUB, itemId: ITEM, ifVersion, kind: "exercise", title: "Kull" }),
      );
    expect(save("")).toEqual({ invalid: "item_changed" });
    expect(save(VERSION)).toMatchObject({
      method: "PUT",
      path: `/api/v1/clubs/${CLUB}/training-items/${ITEM}`,
      body: { ifVersion: VERSION, title: "Kull" },
    });
  });
  it("open what was made in the editor", () => {
    const made = FORM_ACTIONS["training-copy"]!.done(form({ clubId: CLUB, itemId: ITEM }), {
      id: A,
    });
    expect(made).toBe(`/clubs/${CLUB}/training/${A}/edit?saved=1`);
  });
  it("share only with a reach, a licence and the confirmations", () => {
    const share = (extra: Record<string, string>) =>
      FORM_ACTIONS["training-share"]!.call(
        form({ clubId: CLUB, itemId: ITEM, ifVersion: VERSION, ...extra }),
      );
    expect(share({ licence: "cc-by-nc", confirmRights: "1" })).toEqual({
      invalid: "invalid_input",
      fields: { licence: "required", reach: "required", confirmNoNames: "required" },
    });
    const terms = { licence: "view-only", confirmRights: "1", confirmNoNames: "1" };
    expect(share({ ...terms, reach: "public", confirmPicturesShowNobody: "1" })).toMatchObject({
      body: { reach: "public", confirmPicturesShowNobody: true },
    });
    expect(share({ ...terms, reach: "clubs" })).toEqual({
      path: `/api/v1/clubs/${CLUB}/training-items/${ITEM}/publication`,
      method: "POST",
      body: {
        ifVersion: VERSION,
        reach: "clubs",
        licence: "view-only",
        confirmRights: true,
        confirmNoNames: true,
      },
    });
  });
  it("report what others share, with words when it is something else", () => {
    const report = (extra: Record<string, string>) =>
      FORM_ACTIONS["training-report"]!.call(form({ sharedItemId: A, locale: "nb", ...extra }));
    expect(report({ reason: "other", text: " " })).toEqual({
      invalid: "shared_report_text_needed",
    });
    expect(report({ reason: "people", email: "inte en adress" })).toEqual({
      invalid: "invalid_input",
    });
    expect(report({ reason: "people", text: "Rad 1\r\nRad 2" })).toEqual({
      path: `/api/v1/shared-training-items/${A}/reports`,
      method: "POST",
      body: { reason: "people", locale: "nb", text: "Rad 1\nRad 2" },
    });
  });
  it("decide a report with a reason, a ground to hide, and what to hide", () => {
    const decide = (extra: Record<string, string>) =>
      FORM_ACTIONS["decide-content-report"]!.call(form({ reportId: A, ...extra }));
    expect(decide({ decision: "hide", ground: "x" })).toEqual({
      invalid: "invalid_input",
      fields: { ground: "required", reason: "required" },
    });
    expect(decide({ decision: "restore", reason: "Rätt", parts: "1" })).toMatchObject({
      fields: { itemId: "required" },
    });
    // The ground is chosen in the form also when nothing is hidden.
    expect(decide({ decision: "keep", reason: "Inget fel", ground: "people" })).toMatchObject({
      path: `/api/v1/ops/shared-content-reports/${A}/decision`,
      body: { decision: "keep", reason: "Inget fel" },
    });
    expect(
      decide({ decision: "hide", reason: "Ansikte", ground: "people", parts: "1", itemId: ITEM }),
    ).toMatchObject({
      body: { decision: "hide", reason: "Ansikte", ground: "people", itemIds: [ITEM] },
    });
  });
  it("copy what another club shares, and stop sharing", () => {
    expect(
      FORM_ACTIONS["training-copy-shared"]!.call(form({ clubId: CLUB, sharedVersionId: A })),
    ).toEqual({
      path: `/api/v1/clubs/${CLUB}/training-items/from-shared`,
      method: "POST",
      body: { sharedVersionId: A },
    });
    expect(
      FORM_ACTIONS["training-withdraw"]!.call(form({ clubId: CLUB, itemId: ITEM })),
    ).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/training-items/${ITEM}/publication`,
      method: "DELETE",
    });
  });
  it("keep a part whose exercise is gone when something else is saved", () => {
    const item = {
      version: {
        content: {},
        pictures: [],
        blocks: [{ minutes: 5, text: null, exercise: null, goneVersionId: A }],
      },
    } as unknown as Parameters<typeof trainingBody>[0];
    expect(trainingBody(item).blocks).toEqual([{ minutes: 5, text: null, exerciseVersionId: A }]);
  });
  describe("on a plan", () => {
    const plan = (extra: Record<string, string>, owner = { activityId: ITEM } as object) =>
      FORM_ACTIONS["training-plan-save"]!.call(
        form({
          ...owner,
          "version.0": A,
          "note.0": " Västar ",
          "version.1": B,
          "note.1": "",
          "newer.1": C,
          ...extra,
        }),
      );
    const [first, second] = [
      { versionId: A, note: "Västar" },
      { versionId: B, note: null },
    ];
    it("save the whole list with what the button did", () => {
      expect(plan({})).toEqual({
        path: `/api/v1/activities/${ITEM}/training-plans`,
        method: "PUT",
        body: { items: [first, second] },
      });
      expect(plan({ down: "0" })).toMatchObject({ body: { items: [second, first] } });
      expect(plan({ remove: "0" })).toMatchObject({ body: { items: [second] } });
      expect(plan({ useNewer: "1" })).toMatchObject({
        body: { items: [first, { versionId: C, note: null }] },
      });
      expect(plan({ add: C })).toMatchObject({
        body: { items: [first, second, { versionId: C, note: null }] },
      });
    });
    it("follow the series again, and change a series from a date", () => {
      expect(plan({ drop: "1" })).toMatchObject({ body: { items: null } });
      const series = { seriesId: ITEM, fromDate: "2026-11-02" };
      expect(plan({}, series)).toMatchObject({
        path: `/api/v1/activity-series/${ITEM}/training-plans`,
        body: { fromDate: "2026-11-02", items: [first, second] },
      });
      const done = (entries: Record<string, string>) =>
        FORM_ACTIONS["training-plan-save"]!.done(form(entries), null);
      expect(done(series)).toContain(`/activity-series/${ITEM}/training-plan?from=2026-11-02`);
      expect(done({ ...series, drop: "1" })).not.toContain("from=");
    });
  });
});
