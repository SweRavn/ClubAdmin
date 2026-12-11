// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  type Candidate,
  computeRun,
  dueDateOf,
  type EnginePlan,
  includedVat,
  instalmentsOf,
  lineKey,
  partYearAmount,
  splitAmount,
} from "./fee-engine.ts";

const plan = (over: Partial<EnginePlan> = {}): EnginePlan => ({
  id: "plan-1",
  name: "Träningsavgift",
  kind: "training",
  instalments: 1,
  amountMinor: 120_000,
  dueRule: { kind: "days", days: 30 },
  partYear: { kind: "full" },
  siblingDiscountPercent: null,
  familyCapMinor: null,
  ...over,
});

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  personId: "child-1",
  planId: "plan-1",
  periodStart: "2027-01-01",
  periodEnd: "2027-12-31",
  joinedOn: null,
  payerPersonId: "parent",
  ...over,
});

const run = (
  plans: EnginePlan[],
  candidates: Candidate[],
  over: Partial<Parameters<typeof computeRun>[0]> = {},
) =>
  computeRun({
    plans: new Map(plans.map((p) => [p.id, p])),
    candidates,
    exemptions: new Set(),
    invoiced: new Set(),
    grouping: "per_payer",
    issueDate: "2027-01-10",
    ...over,
  });

describe("periods and instalments", () => {
  it("splits a year into quarters and months by whole months", () => {
    expect(instalmentsOf("2027-01-01", "2027-12-31", 4)).toEqual([
      { start: "2027-01-01", end: "2027-03-31" },
      { start: "2027-04-01", end: "2027-06-30" },
      { start: "2027-07-01", end: "2027-09-30" },
      { start: "2027-10-01", end: "2027-12-31" },
    ]);
    const months = instalmentsOf("2027-07-01", "2028-06-30", 12);
    expect(months).toHaveLength(12);
    expect(months[7]).toEqual({ start: "2028-02-01", end: "2028-02-29" });
  });

  it("splits other periods by days without gaps", () => {
    const parts = instalmentsOf("2027-01-15", "2027-06-14", 2);
    expect(parts[0]!.start).toBe("2027-01-15");
    expect(parts[1]!.end).toBe("2027-06-14");
    expect(parts[1]!.start > parts[0]!.end).toBe(true);
  });

  it("splits amounts with the remainder first", () => {
    expect(splitAmount(100_000, 12).reduce((a, b) => a + b, 0)).toBe(100_000);
    expect(splitAmount(10, 4)).toEqual([3, 3, 2, 2]);
  });

  it("dates the due date from the issue date or a later instalment's start", () => {
    expect(dueDateOf({ kind: "days", days: 30 }, "2027-01-10", "2027-01-01")).toBe("2027-02-09");
    expect(dueDateOf({ kind: "days", days: 30 }, "2027-01-10", "2027-04-01")).toBe("2027-05-01");
    expect(dueDateOf({ kind: "date", date: "2027-03-31" }, "2027-01-10", "2027-01-01")).toBe(
      "2027-03-31",
    );
    // A fixed date already passed: due on the invoice date.
    expect(dueDateOf({ kind: "date", date: "2027-01-01" }, "2027-01-10", "2027-01-01")).toBe(
      "2027-01-10",
    );
  });
});

describe("part year", () => {
  const year = ["2027-01-01", "2027-12-31"] as const;

  it("charges the full fee from the start or with the full rule", () => {
    expect(partYearAmount(30_000, { kind: "full" }, ...year, "2027-09-01")).toBe(30_000);
    expect(partYearAmount(30_000, { kind: "per_started_month" }, ...year, null)).toBe(30_000);
    expect(partYearAmount(30_000, { kind: "per_started_month" }, ...year, "2026-11-01")).toBe(
      30_000,
    );
  });

  it("halves after the day", () => {
    const rule = { kind: "halved_after", monthDay: "07-01" } as const;
    expect(partYearAmount(30_000, rule, ...year, "2027-06-30")).toBe(30_000);
    expect(partYearAmount(30_000, rule, ...year, "2027-07-01")).toBe(15_000);
  });

  it("finds the day in the next year for a season over new year", () => {
    const rule = { kind: "halved_after", monthDay: "01-01" } as const;
    expect(partYearAmount(30_000, rule, "2027-08-01", "2028-06-30", "2027-12-01")).toBe(30_000);
    expect(partYearAmount(30_000, rule, "2027-08-01", "2028-06-30", "2028-01-15")).toBe(15_000);
  });

  it("charges per started month", () => {
    expect(partYearAmount(120_000, { kind: "per_started_month" }, ...year, "2027-10-20")).toBe(
      30_000,
    );
  });

  it("computes VAT included in a price", () => {
    expect(includedVat(12_500, 25)).toBe(2_500);
    expect(includedVat(10_000, 0)).toBe(0);
  });
});

describe("runs", () => {
  it("puts a family's fees on one invoice with the sibling discount on the second child", () => {
    const result = run(
      [plan({ siblingDiscountPercent: 20 })],
      [candidate({ personId: "elsa" }), candidate({ personId: "oskar" })],
    );
    expect(result.invoices).toHaveLength(1);
    const [invoice] = result.invoices;
    expect(invoice!.payerPersonId).toBe("parent");
    expect(invoice!.dueDate).toBe("2027-02-09");
    expect(invoice!.lines.map((l) => [l.personId, l.amountMinor, l.discounts])).toEqual([
      ["elsa", 120_000, []],
      ["oskar", 96_000, ["sibling"]],
    ]);
    expect(invoice!.totalMinor).toBe(216_000);
  });

  it("never gives the payer a sibling discount on their own fee", () => {
    const result = run(
      [plan({ siblingDiscountPercent: 50 })],
      [candidate({ personId: "parent" }), candidate({ personId: "child-1" })],
    );
    expect(result.invoices[0]!.lines.every((l) => l.discounts.length === 0)).toBe(true);
  });

  it("caps what a family pays, taking it off the last lines", () => {
    const result = run(
      [plan({ familyCapMinor: 250_000 })],
      ["a", "b", "c"].map((personId) => candidate({ personId })),
    );
    const lines = result.invoices[0]!.lines;
    expect(lines.reduce((s, l) => s + l.amountMinor, 0)).toBe(250_000);
    expect(lines.map((l) => l.amountMinor)).toEqual([120_000, 120_000, 10_000]);
    expect(lines[2]!.discounts).toEqual(["family_cap"]);
  });

  it("applies the sibling discount before the cap", () => {
    const result = run(
      [plan({ siblingDiscountPercent: 20, familyCapMinor: 200_000 })],
      ["a", "b"].map((personId) => candidate({ personId })),
    );
    const lines = result.invoices[0]!.lines;
    expect(lines.map((l) => l.amountMinor)).toEqual([120_000, 80_000]);
    expect(lines[1]!.discounts).toEqual(["sibling", "family_cap"]);
  });

  it("lists people without a payer and leaves out the exempted", () => {
    const result = run(
      [plan()],
      [
        candidate({ personId: "a", payerPersonId: null }),
        candidate({ personId: "b" }),
        candidate({ personId: "c" }),
      ],
      { exemptions: new Set(["b|plan-1|*"]) },
    );
    expect(result.withoutPayer).toEqual([{ personId: "a", planId: "plan-1" }]);
    expect(result.exempted).toBe(1);
    expect(result.invoices[0]!.lines.map((l) => l.personId)).toEqual(["c"]);
  });

  it("only adds what is missing on a re-run", () => {
    const invoiced = new Set([lineKey("a", "plan-1", "2027-01-01", "2027-12-31")]);
    const result = run([plan()], [candidate({ personId: "a" }), candidate({ personId: "b" })], {
      invoiced,
    });
    expect(result.alreadyInvoiced).toBe(1);
    expect(result.invoices[0]!.lines.map((l) => l.personId)).toEqual(["b"]);
  });

  it("counts someone in two groups of the same plan once", () => {
    const result = run([plan()], [candidate(), candidate()]);
    expect(result.invoices[0]!.lines).toHaveLength(1);
  });

  it("raises one invoice per instalment, joining later from the next", () => {
    const result = run(
      [plan({ instalments: 4 })],
      [candidate({ personId: "a" }), candidate({ personId: "b", joinedOn: "2027-05-10" })],
    );
    expect(result.invoices.map((i) => [i.dueDate, i.lines.length, i.totalMinor])).toEqual([
      ["2027-02-09", 1, 30_000],
      ["2027-05-01", 1, 30_000],
      ["2027-07-31", 2, 60_000],
      ["2027-10-31", 2, 60_000],
    ]);
  });

  it("groups per payer and kind, or per person", () => {
    const plans = [plan(), plan({ id: "plan-2", kind: "membership", amountMinor: 30_000 })];
    const candidates = [
      candidate({ personId: "a" }),
      candidate({ personId: "b" }),
      candidate({ personId: "a", planId: "plan-2" }),
    ];
    expect(run(plans, candidates).invoices).toHaveLength(1);
    expect(run(plans, candidates, { grouping: "per_payer_and_kind" }).invoices).toHaveLength(2);
    expect(run(plans, candidates, { grouping: "per_person" }).invoices).toHaveLength(2);
  });

  it("raises nothing for a free fee or someone who joined after the period", () => {
    expect(run([plan({ amountMinor: 0 })], [candidate()]).invoices).toEqual([]);
    expect(run([plan()], [candidate({ joinedOn: "2028-01-05" })]).invoices).toEqual([]);
  });
});
