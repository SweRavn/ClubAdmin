// SPDX-License-Identifier: AGPL-3.0-only
import { CLUB_SETUP_STEPS } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { SETUP_ACTIONS } from "./setup-actions.ts";

const CLUB = "018f0000-0000-7000-8000-000000000001";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const step = SETUP_ACTIONS["club-setup-step"]!;
const state = SETUP_ACTIONS["club-setup-state"]!;

describe("the guide's actions", () => {
  it("go through every step in order and finish with the last", () => {
    const visited: string[] = [];
    let at: string = CLUB_SETUP_STEPS[0];
    for (;;) {
      visited.push(at);
      const next = step.done(form({ clubId: CLUB, step: at }), null);
      const following = /\/setup\/(.+)$/.exec(next)?.[1];
      expect(step.call(form({ clubId: CLUB, step: at }))).toMatchObject({
        body: following ? { done: at } : { done: at, state: "finished" },
      });
      if (!following) {
        expect(next).toBe(`/clubs/${CLUB}?setup=finished`);
        break;
      }
      at = following;
    }
    expect(visited).toEqual([...CLUB_SETUP_STEPS]);
  });

  it("refuse what is not a step, a state or a club", () => {
    expect(step.call(form({ clubId: CLUB, step: "money" }))).toBeNull();
    expect(step.call(form({ clubId: "../x", step: "language" }))).toBeNull();
    expect(state.call(form({ clubId: CLUB, state: "none" }))).toBeNull();
  });

  it("hide the guide and open it again", () => {
    const hide = form({ clubId: CLUB, state: "dismissed" });
    expect(state.call(hide)).toMatchObject({ body: { state: "dismissed" } });
    expect(state.done(hide, null)).toBe(`/clubs/${CLUB}?setup=dismissed`);
    expect(state.done(form({ clubId: CLUB, state: "open" }), null)).toBe(`/clubs/${CLUB}/setup`);
  });
});
