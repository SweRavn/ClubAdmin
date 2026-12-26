// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { EDIT_ACTIONS, NOT_EDITS, SOUNDS_LIKE_EDIT } from "./edit-forms.ts";

describe("forms that change something saved (ADR 0055, rule 10)", () => {
  it("knows every action that changes something", () => {
    const undecided = Object.keys(FORM_ACTIONS).filter(
      (name) => SOUNDS_LIKE_EDIT.test(name) && !EDIT_ACTIONS.has(name) && !(name in NOT_EDITS),
    );
    expect(undecided, "add them to EDIT_ACTIONS or NOT_EDITS (edit-forms.ts)").toEqual([]);
  });

  it("names only actions that exist, each in one list", () => {
    const listed = [...EDIT_ACTIONS, ...Object.keys(NOT_EDITS)];
    expect(listed.filter((name) => !(name in FORM_ACTIONS))).toEqual([]);
    expect(Object.keys(NOT_EDITS).filter((name) => EDIT_ACTIONS.has(name))).toEqual([]);
  });
});
