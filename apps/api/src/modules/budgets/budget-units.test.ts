// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { budgetUnits } from "./budget-units.ts";

const group = (id: string, parentId: string | null, archived = false) => ({
  id,
  parentId,
  name: id,
  archived,
});
const line = (groupId: string | null, costCentreId: string | null, amountMinor: number) => ({
  groupId,
  costCentreId,
  itemId: "cost",
  amountMinor,
  locked: groupId === "team",
});

describe("the editor's tree", () => {
  it("adds each amount to its unit and those above it", () => {
    const { units, totals, amounts } = budgetUnits({
      groups: [group("section", null), group("old", "section", true), group("team", "old")],
      // The team's own cost centre, and the hall's under the section's.
      centres: [
        { id: "c-section", parentId: null, groupId: "section", name: "Section" },
        { id: "c-team", parentId: "c-section", groupId: "team", name: "Team" },
        { id: "hall", parentId: "c-section", groupId: null, name: "Hall" },
      ],
      kinds: new Map([["cost", "cost"]]),
      lines: [
        line(null, null, 1),
        line("section", "c-section", 10),
        line("team", "c-team", 100),
        line(null, "hall", 1000),
      ],
    });
    expect(totals).toEqual({ incomeMinor: 0, costMinor: 1111 });
    expect(amounts.get("cost")).toBe(1111);
    const by = new Map(units.map((u) => [u.id, u]));
    expect(by.get(null)).toMatchObject({ own: { costMinor: 1 }, total: { costMinor: 1 } });
    expect(by.get("section")).toMatchObject({ own: { costMinor: 10 }, total: { costMinor: 1110 } });
    expect(by.get("hall")).toMatchObject({ parentId: "section", costCentreId: "hall" });
    // The archived group between them has no lines: the team stands under the section.
    expect(by.has("old")).toBe(false);
    expect(by.get("team")).toMatchObject({ parentId: "section", locked: true, lineCount: 1 });
  });

  it("does not loop on a tree that refers to itself", () => {
    const { units } = budgetUnits({
      groups: [group("a", "b"), group("b", "a")],
      centres: [],
      kinds: new Map([["cost", "cost"]]),
      lines: [line("a", null, 5)],
    });
    expect(units.find((u) => u.id === "a")!.total.costMinor).toBe(5);
  });
});
