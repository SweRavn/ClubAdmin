// SPDX-License-Identifier: AGPL-3.0-only
import { budgetMonths, budgetToDate, endOfMonth, spreadEvenly } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  budgetFigures,
  collectors,
  type FigureItem,
  type FigureNode,
  monthsPassed,
} from "./budget-figures.ts";

const node = (id: string, parentId: string | null): FigureNode => ({
  id,
  parentId,
  groupId: id,
  costCentreId: null,
  name: id,
});
const item = (id: string, kind: "income" | "cost", known = true): FigureItem => ({
  id,
  accountId: null,
  categoryId: id,
  number: null,
  names: { sv: id, en: id, nb: id },
  kind,
  known,
});
const months = budgetMonths("2027-01-01", "2027-12-31");

describe("months", () => {
  it("lists a period's months across years and finds a month's last day", () => {
    expect(budgetMonths("2026-08-01", "2027-07-31")).toHaveLength(12);
    expect(budgetMonths("2026-12-01", "2027-01-31")).toEqual(["2026-12-01", "2027-01-01"]);
    expect(budgetMonths("2027-02-01", "2027-01-31")).toEqual([]);
    expect(endOfMonth("2028-02-01")).toBe("2028-02-29");
    expect(endOfMonth("2027-12-10")).toBe("2027-12-31");
  });

  it("counts a month as passed once its last day has", () => {
    expect(monthsPassed(months, "2027-01-31")).toBe(0);
    expect(monthsPassed(months, "2027-02-01")).toBe(1);
    expect(monthsPassed(months, "2028-06-01")).toBe(12);
  });

  it("spreads an amount evenly to the last öre, as its part to date", () => {
    for (const amount of [1000, 1, 7, -1000, 0, 99_999_999_999]) {
      const parts = spreadEvenly(amount, 12);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(amount);
      for (let n = 0; n <= 12; n++) {
        expect(parts.slice(0, n).reduce((a, b) => a + b, 0)).toBe(
          budgetToDate({ amountMinor: amount, months: null }, n, 12),
        );
      }
    }
  });
});

describe("budgetFigures", () => {
  const nodes = [node("section", null), node("youth", "section"), node("team", "youth")];
  const items = [item("fees", "income"), item("cups", "cost"), item("grants", "income", false)];
  const line = (nodeId: string | null, itemId: string, amountMinor: number) => ({
    nodeId,
    itemId,
    amountMinor,
    months: null,
  });
  const base = { months, passed: 6, nodes, items, firstLines: null, rootId: null };

  it("adds the tree up with each amount once", () => {
    const f = budgetFigures({
      ...base,
      lines: [
        line(null, "fees", 100),
        line("section", "fees", 200),
        line("youth", "fees", 300),
        line("team", "fees", 400),
        line("team", "cups", 1200),
      ],
      outcomes: [
        { nodeId: "team", itemId: "cups", kind: "cost", month: "2027-03-01", amountMinor: 500 },
        { nodeId: "team", itemId: "cups", kind: "cost", month: "2027-08-01", amountMinor: 100 },
        { nodeId: null, itemId: "fees", kind: "income", month: "2027-01-01", amountMinor: 50 },
      ],
    });
    expect(f.totals.income.budgetMinor).toBe(1000);
    expect(f.totals.result.budgetMinor).toBe(-200);
    expect(f.totals.result.outcomeMinor).toBe(50 - 600);
    const by = new Map(f.nodes.map((n) => [n.id, n]));
    expect(by.get("section")?.income.budgetMinor).toBe(900);
    expect(by.get("youth")?.income.budgetMinor).toBe(700);
    expect(by.get("team")?.income.budgetMinor).toBe(400);
    expect(by.get("section")?.cost).toMatchObject({
      budgetMinor: 1200,
      outcomeMinor: 600,
      differenceMinor: 600,
      usedPercent: 50,
      budgetToDateMinor: 600,
      outcomeToDateMinor: 500,
    });
    expect(by.get("team")?.parentId).toBe("youth");
    expect(f.lines.map((l) => l.item?.categoryId)).toEqual(["fees", "cups"]);
  });

  it("leaves the scope's own node out and hangs its children on top", () => {
    const f = budgetFigures({
      ...base,
      rootId: "section",
      lines: [line("section", "fees", 1), line("team", "fees", 2)],
      outcomes: [],
    });
    expect(f.nodes.map((n) => [n.id, n.parentId])).toEqual([
      ["youth", null],
      ["team", "youth"],
    ]);
    expect(f.totals.income.budgetMinor).toBe(3);
  });

  it("does not call an unknown outcome zero, and shows what no category collects", () => {
    const f = budgetFigures({
      ...base,
      lines: [line(null, "grants", 1000)],
      outcomes: [
        { nodeId: null, itemId: null, kind: "cost", month: "2027-01-01", amountMinor: 70 },
      ],
    });
    expect(f.lines[0]).toMatchObject({ kind: "income", outcomeMinor: null, differenceMinor: null });
    expect(f.totals.income.outcomeMinor).toBeNull();
    expect(f.lines[1]).toMatchObject({ item: null, kind: "cost", outcomeMinor: 70 });
    expect(f.totals.cost.outcomeMinor).toBe(70);
  });

  it("shows the first adopted amounts beside a revision, also of a line taken away", () => {
    const f = budgetFigures({
      ...base,
      lines: [line("team", "cups", 500)],
      firstLines: [line("team", "cups", 400), line("team", "fees", 100)],
      outcomes: [],
    });
    expect(f.lines.map((l) => [l.budgetMinor, l.firstAdoptedMinor])).toEqual([
      [0, 100],
      [500, 400],
    ]);
  });
});

describe("collectors", () => {
  it("prefers the active category", () => {
    const { bySource, byAccount } = collectors([
      { id: "new", active: true, sources: ["claims"], accountNumbers: ["5800"] },
      { id: "old", active: false, sources: ["claims", "buyouts"], accountNumbers: ["5800"] },
    ]);
    expect(bySource.get("claims")).toBe("new");
    expect(bySource.get("buyouts")).toBe("old");
    expect(byAccount.get("5800")).toBe("new");
  });
});
