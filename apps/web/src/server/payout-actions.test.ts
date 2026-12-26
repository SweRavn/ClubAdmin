// SPDX-License-Identifier: AGPL-3.0-only
// The forms of paying claims and buying out duties (P3.9): what each sends
// to the API, what is said on the field instead, and that an account number
// never ends up in an address.
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { buyoutChoice, PAYOUT_ACTIONS, purchaseLines } from "./payout-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const ID = "0199a000-0000-7000-8002-000000000001";
const OTHER = "0199a000-0000-7000-8002-000000000002";
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const v of [value].flat()) data.append(name, v);
  }
  return data;
};
const call = (action: string, values: Record<string, string | string[]>) =>
  PAYOUT_ACTIONS[action]!.call(form(values));

describe("payout forms", () => {
  it("saves an account, and never puts its number in the address", () => {
    const values = { clubId: CLUB, kind: "se_account", number: "9150-1200048", holder: "A B" };
    expect(call("payout-account-save", values)).toEqual({
      path: `/api/v1/me/payout-accounts/${CLUB}`,
      method: "PUT",
      body: { kind: "se_account", number: "9150-1200048", holder: "A B" },
    });
    expect(call("payout-account-save", { ...values, holder: " " })).toMatchObject({
      fields: { holder: "required" },
    });
    expect(call("payout-account-save", { ...values, kind: "iban?" })).toBeNull();
    const next = PAYOUT_ACTIONS["payout-account-save"]!.done(form(values), null);
    expect(next).toContain("accountSaved=1");
    expect(next).not.toContain("9150");
  });

  it("makes a batch of the chosen claims, each once", () => {
    const values = { clubId: CLUB, method: "bank_file", payOn: "2026-12-28" };
    expect(call("payout-create", { ...values, claimId: [ID, ID, OTHER, "x"] })).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/payout-batches`,
      body: { claimIds: [ID, OTHER], confirm: true, method: "bank_file" },
    });
    expect(call("payout-create", values)).toEqual({ invalid: "payout_nothing_chosen" });
  });

  it("needs a day and a note to mark a claim paid by hand", () => {
    const values = { clubId: CLUB, claimId: ID, paidOn: "2026-12-20", note: "Kontant" };
    expect(call("expense-paid", { ...values, from: "cash" })).toMatchObject({
      body: { paidOn: "2026-12-20", note: "Kontant", from: "cash" },
    });
    expect(call("expense-paid", { ...values, note: "" })).toMatchObject({
      fields: { note: "required" },
    });
    expect(call("expense-paid", { ...values, paidOn: "i dag" })).toMatchObject({
      fields: { paidOn: "invalid_date" },
    });
  });
});

describe("what a claim is booked on", () => {
  const values = { clubId: CLUB, claimId: ID, back: `/clubs/${CLUB}/expenses?projectId=${OTHER}` };
  const action = FORM_ACTIONS["expense-accounting"]!;
  it("sends both choices; an empty one is none, or the group's own", () => {
    expect(action.call(form({ ...values, projectId: OTHER, costCentreId: "" }))).toEqual({
      path: `/api/v1/clubs/${CLUB}/expense-claims/${ID}/accounting`,
      method: "PATCH",
      body: { projectId: OTHER, costCentreId: null },
    });
    expect(action.call(form({ ...values, claimId: "x" }))).toBeNull();
    expect(action.done(form(values), null)).toContain("accountingSaved=1");
  });
  it("a drive claim takes the project only when one is chosen", () => {
    const claim = (projectId: string) =>
      FORM_ACTIONS["expense-claim"]!.call(
        form({ clubId: CLUB, groupId: OTHER, offerId: ID, projectId }),
      );
    expect(claim(ID)).toMatchObject({ body: { projectId: ID } });
    expect(JSON.stringify(claim(""))).not.toContain("projectId");
  });
});

describe("buying out", () => {
  it("reads shares or one shift", () => {
    expect(buyoutChoice("2")).toEqual({ shares: 2 });
    expect(buyoutChoice(`shift:${ID}`)).toEqual({ assignmentId: ID });
    for (const wrong of ["", "0", "-1", "100", "shift:x", ID]) {
      expect(buyoutChoice(wrong)).toBeNull();
    }
  });
});

describe("a purchase claim's lines", () => {
  const line = (n: number, over: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries({
        description: "Koner",
        amount: "120,50",
        spentOn: "2026-12-20",
        categoryId: ID,
        ...over,
      }).map(([k, v]) => [`line.${n}.${k}`, v]),
    );
  it("reads the rows and leaves out empty ones", () => {
    expect(
      purchaseLines(
        form({ ...line(0, { vat: "24,10" }), ...line(1, { description: "", amount: "" }) }),
      ),
    ).toEqual({
      lines: [
        {
          description: "Koner",
          amountMinor: 12_050,
          spentOn: "2026-12-20",
          categoryId: ID,
          vatMinor: 2_410,
        },
      ],
    });
  });
  it("names the field that is missing or wrong", () => {
    expect(purchaseLines(form({}))).toEqual({ field: "line.0.description" });
    expect(purchaseLines(form(line(0, { amount: "0" })))).toEqual({ field: "line.0.amount" });
    expect(purchaseLines(form(line(0, { vat: "200" })))).toEqual({ field: "line.0.vat" });
    expect(purchaseLines(form({ ...line(0), ...line(2, { categoryId: "" }) }))).toEqual({
      field: "line.2.categoryId",
    });
  });
});
