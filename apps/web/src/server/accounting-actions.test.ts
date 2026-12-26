// SPDX-License-Identifier: AGPL-3.0-only
// The bookkeeping forms (P3.5): amounts as people write them and a voucher's lines.
import { describe, expect, it } from "vitest";

import { ACCOUNTING_ACTIONS, codeFromName, parseAmount } from "./accounting-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const SERIES = "0199a000-0000-7000-8001-000000000002";
const BANK = "0199a000-0000-7000-8001-000000000003";
const FEES = "0199a000-0000-7000-8001-000000000004";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe("parseAmount", () => {
  it("reads amounts as people write them, in minor units", () => {
    expect(parseAmount("1 234,50")).toBe(123_450);
    expect(parseAmount("1234.5")).toBe(123_450);
    expect(parseAmount("12")).toBe(1_200);
    expect(parseAmount("-0,05")).toBe(-5);
    expect(parseAmount("")).toBe(0);
  });

  it("refuses what is not an amount", () => {
    expect(parseAmount("12,345")).toBeNull();
    expect(parseAmount("ett")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
  });
});

describe("a new voucher", () => {
  const create = ACCOUNTING_ACTIONS["accounting-voucher-create"]!;
  const base = {
    clubId: CLUB,
    seriesId: SERIES,
    date: "2026-03-01",
    text: "Medlemsavgifter",
  };

  it("sends its lines, skipping blank ones, with a rate by hand", () => {
    expect(
      create.call(
        form({
          ...base,
          "line.0.accountId": BANK,
          "line.0.debit": "1 550,00",
          "line.0.currency": "dkk",
          "line.0.foreignAmount": "1000",
          "line.0.rate": "1,55",
          "line.2.accountId": FEES,
          "line.2.credit": "1550",
          "line.2.text": "Avgift",
        }),
      ),
    ).toEqual({
      path: `/api/v1/clubs/${CLUB}/accounting/vouchers`,
      method: "POST",
      body: {
        seriesId: SERIES,
        date: "2026-03-01",
        text: "Medlemsavgifter",
        lines: [
          {
            accountId: BANK,
            debitMinor: 155_000,
            creditMinor: 0,
            foreign: {
              amountMinor: 100_000,
              currency: "DKK",
              rate: "1.55",
              rateDate: "2026-03-01",
            },
          },
          { accountId: FEES, debitMinor: 0, creditMinor: 155_000, text: "Avgift" },
        ],
      },
    });
  });

  it("explains a line with both debit and credit, or a bad amount", () => {
    expect(
      create.call(
        form({ ...base, "line.0.accountId": BANK, "line.0.debit": "1", "line.0.credit": "1" }),
      ),
    ).toEqual({ invalid: "voucher_line_invalid" });
    expect(
      create.call(form({ ...base, "line.0.accountId": BANK, "line.0.debit": "1,234" })),
    ).toEqual({ invalid: "voucher_amount_invalid" });
  });
});

describe("a reopening request", () => {
  const request = ACCOUNTING_ACTIONS["accounting-reopening-request"]!;

  it("sends the reason and the chosen signers once each", () => {
    const data = form({
      clubId: CLUB,
      fiscalYearId: SERIES,
      reason: "Fel konto på hallhyran hela året",
    });
    data.append("signer", BANK);
    data.append("signer", BANK);
    data.append("signer", FEES);
    expect(request.call(data)).toEqual({
      path: `/api/v1/clubs/${CLUB}/accounting/fiscal-years/${SERIES}/reopenings`,
      method: "POST",
      body: { reason: "Fel konto på hallhyran hela året", signers: [BANK, FEES] },
    });
  });

  it("asks for a reason", () => {
    const data = form({ clubId: CLUB, fiscalYearId: SERIES, reason: "fel" });
    data.append("signer", BANK);
    expect(request.call(data)).toEqual({
      invalid: "reopening_reason_short",
      fields: { reason: "required" },
    });
  });
});

describe("the chart, cost centres and projects", () => {
  const books = `/api/v1/clubs/${CLUB}/accounting`;
  const call = (action: string, values: Record<string, string>) =>
    ACCOUNTING_ACTIONS[action]!.call(form({ clubId: CLUB, ...values }));

  it("adds an account, leaving its type to the number unless one is chosen", () => {
    expect(
      call("accounting-account-create", { number: "41 45", name: "Domarkurser", kind: "" }),
    ).toEqual({
      path: `${books}/accounts`,
      method: "POST",
      body: { number: "4145", name: "Domarkurser" },
    });
    expect(
      call("accounting-account-create", {
        number: "9000",
        name: "Internt",
        kind: "expense",
        vatCode: "",
      }),
    ).toMatchObject({ body: { kind: "expense", vatCode: null } });
    expect(call("accounting-account-create", { number: "41a", name: "Fel" })).toMatchObject({
      fields: { number: "account_number" },
    });
  });

  it("shows the account that was added, wherever it is in the list", () => {
    const data = form({ clubId: CLUB, number: "41 45", name: "Domarkurser" });
    expect(ACCOUNTING_ACTIONS["accounting-account-create"]!.done(data, null)).toBe(
      `/clubs/${CLUB}/accounting/accounts?q=4145&added=1`,
    );
  });

  it("makes a code from the name when none is given", () => {
    expect(codeFromName("Höstcupen 2026")).toBe("HOSTCUPEN-2026");
    expect(codeFromName("Årsmøte & fest på Ærøskøbing")).toBe("ARSMOTE-FEST-PA-AERO");
    expect(codeFromName("…")).toBe("");
    expect(
      call("accounting-object-create", {
        dimension: "project",
        name: "Cup",
        code: "",
        eventId: BANK,
      }),
    ).toEqual({
      path: `${books}/objects`,
      method: "POST",
      body: { dimension: "project", code: "CUP", name: "Cup", eventId: BANK },
    });
    // A cost centre is never an event's.
    expect(
      call("accounting-object-create", { dimension: "cost_centre", name: "Kansli", eventId: BANK }),
    ).toMatchObject({ body: { dimension: "cost_centre", code: "KANSLI", name: "Kansli" } });
    expect(
      call("accounting-object-create", { dimension: "project", name: "Cup", code: "å" }),
    ).toMatchObject({ fields: { code: "accounting_code" } });
  });

  it("creates the ticked groups' cost centres, and none without a tick", () => {
    const action = ACCOUNTING_ACTIONS["accounting-group-cost-centres"]!;
    const data = form({ clubId: CLUB, back: "/x" });
    expect(action.call(data)).toBeNull();
    data.append("groupId", BANK);
    data.append("groupId", FEES);
    data.append("groupId", BANK);
    expect(action.call(data)).toMatchObject({ body: { groupIds: [BANK, FEES] } });
    expect(action.done(data, { items: [{}, {}, {}] })).toBe("/x?created=3");
  });
});
