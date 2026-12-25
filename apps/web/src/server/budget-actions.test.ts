// SPDX-License-Identifier: AGPL-3.0-only
import { scaleMonths } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { BUDGET_ACTIONS, budgetLines } from "./budget-actions.ts";

const uuid = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const CLUB = uuid(1);
const VERSION = uuid(2);
const GROUP = uuid(3);
const A = uuid(4);
const B = uuid(5);
const C = uuid(6);
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(key, v);
  }
  return data;
};

describe("the budget's rows", () => {
  it("sends only what was changed; an emptied amount removes the line", () => {
    expect(
      budgetLines(
        form({
          "line.0.item": `account:${A}`,
          "line.0.was": "100000",
          "line.0.amount": "1 000,00",
          "line.1.item": `category:${B}`,
          "line.1.was": "100000",
          "line.1.amount": "1 250,50",
          "line.2.item": `account:${C}`,
          "line.2.was": "5000",
          "line.2.amount": "",
          "line.3.item": "",
          "line.3.amount": "",
          "line.4.item": `account:${B}`,
          "line.4.amount": "0",
        }),
      ),
    ).toEqual([
      { categoryId: B, amountMinor: 125_050, months: null },
      { accountId: C, amountMinor: null },
      { accountId: B, amountMinor: 0, months: null },
    ]);
  });

  it("keeps the months' shares with a new amount, and lets the months decide", () => {
    const row = (amount: string, months: string[]) =>
      budgetLines(
        form({
          "line.0.item": `account:${A}`,
          "line.0.was": "40000",
          "line.0.monthsWas": "10000,30000",
          "line.0.amount": amount,
          "line.0.m.0": months[0]!,
          "line.0.m.1": months[1]!,
        }),
      );
    expect(row("400", ["100", "300"])).toEqual([]);
    expect(row("800", ["100", "300"])).toEqual([
      { accountId: A, amountMinor: 80_000, months: [20_000, 60_000] },
    ]);
    expect(row("400", ["100", "200"])).toEqual([
      { accountId: A, amountMinor: 30_000, months: [10_000, 20_000] },
    ]);
    // Emptied months: spread evenly.
    expect(row("400", ["", ""])).toEqual([{ accountId: A, amountMinor: 40_000, months: null }]);
    expect(row("500", ["100", "200"])).toEqual({
      invalid: "invalid_input",
      fields: { "line.0.amount": "budget_months_invalid" },
    });
    expect(row("x", ["100", "300"])).toMatchObject({ fields: { "line.0.amount": "invalid" } });
    // An emptied amount removes the line with its months.
    expect(row("", ["100", "300"])).toEqual([{ accountId: A, amountMinor: null }]);
  });

  it("asks what a new amount is about", () => {
    expect(budgetLines(form({ "line.0.item": "", "line.0.amount": "10" }))).toMatchObject({
      fields: { "line.0.item": "required" },
    });
  });

  it("scales months in whole minor units", () => {
    expect(scaleMonths([1, 1, 1], 100)).toEqual([33, 34, 33]);
    expect(scaleMonths([0, 0], 100)).toBeNull();
  });
});

describe("the budget's forms", () => {
  const ids = { clubId: CLUB, versionId: VERSION };
  const call = (action: string, values: Record<string, string | string[]>) =>
    BUDGET_ACTIONS[action]!.call(form(values));

  it("puts a unit's lines, or nothing when nothing changed", () => {
    const row = { "line.0.item": `account:${A}`, "line.0.amount": "10" };
    expect(call("budget-lines", { ...ids, groupId: GROUP, ...row })).toEqual({
      path: `/api/v1/clubs/${CLUB}/budget-versions/${VERSION}/lines`,
      method: "PUT",
      body: { lines: [{ groupId: GROUP, accountId: A, amountMinor: 1000, months: null }] },
    });
    expect(call("budget-lines", { ...ids, ...row, "line.0.was": "1000" })).toEqual([]);
    expect(
      call("budget-group-lines", { groupId: GROUP, versionId: VERSION, unitId: B, ...row }),
    ).toMatchObject({
      path: `/api/v1/groups/${GROUP}/budget-versions/${VERSION}/lines`,
      body: { lines: [{ groupId: B }] },
    });
  });

  it("starts from last year's outcome, a version or empty", () => {
    const start = (startFrom: string) =>
      (call("budget-create", { clubId: CLUB, startFrom }) as { body: { startFrom: unknown } }).body
        .startFrom;
    expect(start("outcome")).toEqual({ kind: "outcome" });
    expect(start("empty")).toEqual({ kind: "empty" });
    expect(start(VERSION)).toEqual({ kind: "version", versionId: VERSION });
    expect(call("budget-create", { clubId: CLUB, startsOn: "2027-01-01" })).toMatchObject({
      fields: { endsOn: "invalid_date" },
    });
    expect(
      BUDGET_ACTIONS["budget-create"]!.done(form({ clubId: CLUB }), {
        versions: [{ id: VERSION }],
      }),
    ).toBe(`/clubs/${CLUB}/budget/versions/${VERSION}?created=1`);
  });

  it("adopts with the meeting's decision written, picked or none", () => {
    const base = { ...ids, adoptedOn: "2027-03-12", body: "annual_meeting" };
    const body = (values: Record<string, string>) =>
      (call("budget-adopt", { ...base, ...values }) as { body: unknown }).body;
    const meeting = { kind: "event", id: A };
    expect(body({})).toEqual({ body: "annual_meeting", adoptedOn: "2027-03-12" });
    expect(
      body({ meeting: `event:${A}`, agendaItemId: B, decisionText: "Budgeten fastställs." }),
    ).toEqual({
      body: "annual_meeting",
      adoptedOn: "2027-03-12",
      meeting,
      decision: { agendaItemId: B, text: "Budgeten fastställs." },
    });
    expect(body({ meeting: `event:${A}`, decisionId: C })).toMatchObject({
      meeting,
      decisionId: C,
    });
    expect(
      call("budget-adopt", { ...base, meeting: `event:${A}`, agendaItemId: B, decisionText: " " }),
    ).toMatchObject({ fields: { decisionText: "required" } });
    expect(call("budget-adopt", { ...ids, adoptedOn: "" })).toMatchObject({
      fields: { adoptedOn: "invalid_date" },
    });
  });

  it("asks for papers to a meeting", () => {
    expect(
      call("budget-papers", {
        ...ids,
        meeting: `activity:${A}`,
        kind: ["proposal", "follow_up", "other"],
        includeTeams: "true",
      }),
    ).toMatchObject({
      body: {
        meeting: { kind: "activity", id: A },
        kinds: ["proposal", "follow_up"],
        includeTeams: true,
      },
    });
    expect(call("budget-papers", { ...ids, meeting: "" })).toMatchObject({
      fields: { meeting: "required" },
    });
    expect(call("budget-papers", { ...ids, meeting: `event:${A}` })).toEqual({
      invalid: "budget_paper_kind_required",
    });
  });

  it("keeps a category's names, sources and accounts", () => {
    const names = { nameSv: "Cuper", nameEn: "Cups", nameNb: "Cuper" };
    expect(
      call("budget-category-update", {
        clubId: CLUB,
        categoryId: A,
        ...names,
        source: ["event_fees", "nothing"],
        accountNumbers: "3030, 3040 3030",
      }),
    ).toMatchObject({
      method: "PATCH",
      body: { sources: ["event_fees"], accountNumbers: ["3030", "3040"] },
    });
    expect(
      call("budget-category-create", {
        clubId: CLUB,
        kind: "cost",
        ...names,
        accountNumbers: "abc",
      }),
    ).toMatchObject({ fields: { accountNumbers: "invalid" } });
  });
});
