// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { formatOf, formatReference, MATCH_ACTIONS, positionsOf } from "./match-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe("match actions", () => {
  it("reads a sport in time and one in sets", () => {
    const typed = { name: "Kin-ball", periodCount: "3", playersOnPitch: "4", pitch: "plain" };
    expect(formatOf(form({ ...typed, periodMinutes: "13", clockStops: "on" }))).toEqual({
      format: {
        name: "Kin-ball",
        sport: "Kin-ball",
        periodKind: "time",
        periodCount: 3,
        periodSeconds: 780,
        clockStops: true,
        playersOnPitch: 4,
        pitch: "plain",
      },
    });
    expect(formatOf(form({ ...typed, periodKind: "set", periodMinutes: "13" }))).toMatchObject({
      format: { periodKind: "set", periodSeconds: null, clockStops: false },
    });
    expect(formatOf(form({ name: "", periodCount: "x" }))).toEqual({
      fields: {
        name: "required",
        periodCount: "required",
        periodMinutes: "required",
        playersOnPitch: "required",
      },
    });
  });

  const rows = {
    "p0-id": "gk",
    "p0-label": "MV",
    "p0-name": "Målvakt",
    "p0-x": "50",
    "p0-y": "93",
    "p1-id": "p2",
    "p1-label": "A",
    "p1-name": "Anfallare",
    "p1-x": "0",
    "p1-y": "100",
  };
  it("reads positions as percent of the pitch, and says what is wrong per field", () => {
    expect(positionsOf(form({ ...rows, goalkeeper: "0" }))).toEqual({
      positions: [
        { id: "gk", label: "MV", name: "Målvakt", x: 0.5, y: 0.93, goalkeeper: true },
        { id: "p2", label: "A", name: "Anfallare", x: 0, y: 1, goalkeeper: false },
      ],
    });
    expect(positionsOf(form({ ...rows, "p1-x": "101", "p0-name": "" }))).toEqual({
      fields: { "p1-x": "invalid", "p0-name": "required" },
    });
  });

  it("keeps a team's formation at the team and the club's at the club", () => {
    const create = MATCH_ACTIONS["match-formation-create"]!;
    const typed = { ...rows, clubId: CLUB, name: "Låg", format: "key:football_5" };
    expect(create.call(form({ ...typed, groupId: GROUP }))).toMatchObject({
      path: `/api/v1/groups/${GROUP}/match-formations`,
      body: { format: { key: "football_5" }, name: "Låg" },
    });
    expect(create.call(form({ ...typed, groupId: "" }))).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/match-formations`,
    });
    expect(create.call(form({ ...typed, groupId: "../x" }))).toBeNull();
    expect(create.call(form({ ...typed, name: "" }))).toMatchObject({
      fields: { name: "required" },
    });
  });

  it("only takes references it wrote itself", () => {
    expect(formatReference(`id:${CLUB}`)).toEqual({ id: CLUB });
    expect(formatReference("key:football_5")).toEqual({ key: "football_5" });
    expect(formatReference("id:1")).toBeNull();
    expect(formatReference("key:../x")).toBeNull();
  });
});
