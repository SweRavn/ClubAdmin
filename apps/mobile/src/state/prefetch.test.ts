// SPDX-License-Identifier: AGPL-3.0-only
import type { ScheduleEntry } from "../api/queries.ts";
import {
  PREFETCH_ACTIVITIES,
  PREFETCH_SHEETS,
  prefetchTargets,
  sheetTargets,
  soon,
} from "./prefetch.ts";

const now = Date.parse("2026-11-02T10:00:00Z");
const entry = (n: number, hours: number, extra: Partial<ScheduleEntry> = {}) =>
  ({
    activityId: `a${n}`,
    startsAt: new Date(now + hours * 3_600_000).toISOString(),
    endsAt: new Date(now + (hours + 1) * 3_600_000).toISOString(),
    responseMode: "requested",
    eventId: null,
    ...extra,
  }) as unknown as ScheduleEntry;

describe("prefetchTargets", () => {
  it("takes the coming week, soonest first, at most a dozen; answers only where asked", () => {
    const entries = [
      entry(1, 50),
      entry(2, -5), // ended
      entry(3, 2, { responseMode: "none", eventId: "e1" }),
      entry(4, 8 * 24), // next week
      ...Array.from({ length: 20 }, (_, i) => entry(10 + i, 60 + i)),
    ];
    const targets = prefetchTargets(entries, now);
    expect(targets.activities[0]).toBe("a3");
    expect(targets.activities).toHaveLength(PREFETCH_ACTIVITIES);
    expect(targets.activities).not.toContain("a2");
    expect(targets.activities).not.toContain("a4");
    expect(targets.answers).not.toContain("a3");
    expect(targets.events).toEqual(["e1"]);
  });
});

it("pictures are fetched for what starts today and tomorrow", () => {
  const evening = new Date(2026, 10, 2, 21, 30).getTime();
  expect(soon(new Date(2026, 10, 2, 22).toISOString(), evening)).toBe(true);
  expect(soon(new Date(2026, 10, 3, 23, 45).toISOString(), evening)).toBe(true);
  expect(soon(new Date(2026, 10, 4, 0, 0).toISOString(), evening)).toBe(false);
});

it("attendance sheets are fetched for the few sessions one leads in the next days", () => {
  const groups = [
    { group: { id: "mine" }, functions: ["head_coach"] },
    { group: { id: "child" }, functions: ["member"] },
  ];
  const of = (n: number, hours: number, group = "mine", status = "scheduled") =>
    entry(n, hours, { groups: [{ id: group }], status } as unknown as Partial<ScheduleEntry>);
  const entries = [
    of(1, 30),
    of(2, 2),
    of(3, 3, "child"),
    of(4, 4, "mine", "cancelled"),
    of(5, 4 * 24),
    of(6, -5),
  ];
  expect(sheetTargets(entries, groups, now).map((e) => e.activityId)).toEqual(["a2", "a1"]);
  const many = Array.from({ length: 20 }, (_, i) => of(i, i));
  expect(sheetTargets(many, groups, now)).toHaveLength(PREFETCH_SHEETS);
});
