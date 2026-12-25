// SPDX-License-Identifier: AGPL-3.0-only
import { criticalManifest, isCritical, nothingToLose } from "./app-update.ts";

const running = new Date("2026-12-01T12:00:00.000Z");
const manifest = (criticalSince: string | null) => ({ extra: { update: { criticalSince } } });

describe("which updates are used at once", () => {
  it("those with a critical update newer than the running app", () => {
    expect(criticalManifest(manifest("2026-12-02T12:00:00.000Z"), running)).toBe(true);
    expect(criticalManifest(manifest("2026-11-30T12:00:00.000Z"), running)).toBe(false);
    expect(criticalManifest(manifest(null), running)).toBe(false);
    expect(criticalManifest({}, running)).toBe(false);
    expect(criticalManifest(manifest("2026-12-02T12:00:00.000Z"), null)).toBe(false);
  });

  it("and the way back to the app's own bundle", () => {
    expect(isCritical({ type: "rollback" as never, manifest: undefined }, running)).toBe(true);
    expect(isCritical(undefined, running)).toBe(false);
  });
});

describe("when nothing can be lost", () => {
  const calm = { route: "/schedule", unsent: 0, typing: false };

  it("on a tab, with everything sent", () => {
    expect(nothingToLose(calm)).toBe(true);
  });

  it("on a team's budget, but not while filling in its lines", () => {
    const route = "/budget/0199a000-0000-7000-8002-000000000001";
    expect(nothingToLose({ ...calm, route })).toBe(true);
    expect(nothingToLose({ ...calm, route: `${route}/lines` })).toBe(false);
  });

  it.each([
    ["a screen with a form", { route: "/activities/1" }],
    ["a match being recorded", { route: "/match/1" }],
    ["login under way", { route: "/login" }],
    ["changes that wait for coverage", { unsent: 1 }],
    ["a field in use", { typing: true }],
  ])("not with %s", (_name, change) => {
    expect(nothingToLose({ ...calm, ...change })).toBe(false);
  });
});
