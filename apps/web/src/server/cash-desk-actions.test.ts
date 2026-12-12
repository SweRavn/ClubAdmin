// SPDX-License-Identifier: AGPL-3.0-only
// The cash desk forms (P3.8): amounts as typed, receipts by extension, who
// is left out of a contribution, and the calls the actions make.
import { describe, expect, it } from "vitest";

import {
  CASH_DESK_ACTIONS,
  categoryNames,
  excludedPeople,
  positiveAmount,
  receiptContentType,
} from "./cash-desk-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const DESK = "0199a000-0000-7000-8001-000000000002";
const GROUP = "0199a000-0000-7000-8001-000000000003";
const OTHER = "0199a000-0000-7000-8001-000000000004";
const CONTRIBUTION = "0199a000-0000-7000-8001-000000000005";
const SHARE = "0199a000-0000-7000-8001-000000000006";
const KEY = "0199a000-0000-7000-8001-000000000007";

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(name, v);
  }
  return data;
};

describe("receiptContentType", () => {
  it("allows JPEG, PNG and PDF by extension, in any case", () => {
    expect(receiptContentType("kvitto.JPG")).toBe("image/jpeg");
    expect(receiptContentType("a.jpeg")).toBe("image/jpeg");
    expect(receiptContentType("a.png")).toBe("image/png");
    expect(receiptContentType("a.pdf")).toBe("application/pdf");
    expect(receiptContentType("a.heic")).toBeNull();
    expect(receiptContentType("kvitto")).toBeNull();
  });
});

describe("positiveAmount", () => {
  it("is minor units above zero", () => {
    expect(positiveAmount(form({ amount: "1 500" }), "amount")).toBe(150_000);
    expect(positiveAmount(form({ amount: "12,50" }), "amount")).toBe(1_250);
    expect(positiveAmount(form({ amount: "0" }), "amount")).toBeNull();
    expect(positiveAmount(form({ amount: "abc" }), "amount")).toBeNull();
  });
});

describe("categoryNames", () => {
  it("needs all three languages", () => {
    expect(categoryNames(form({ nameSv: "Cuper", nameEn: "Cups", nameNb: "Cuper" }))).toEqual({
      sv: "Cuper",
      en: "Cups",
      nb: "Cuper",
    });
    expect(categoryNames(form({ nameSv: "Cuper", nameEn: "Cups" }))).toBeNull();
  });
});

describe("excludedPeople", () => {
  it("is the candidates whose box is not ticked", () => {
    expect(excludedPeople(form({ candidate: [GROUP, OTHER, "x"], include: [GROUP] }))).toEqual([
      OTHER,
    ]);
    expect(excludedPeople(form({}))).toEqual([]);
  });
});

describe("the cash desk actions", () => {
  it("creates a desk and goes to its page", () => {
    const action = CASH_DESK_ACTIONS["cash-desk-create"]!;
    const values = form({
      clubId: CLUB,
      groupId: GROUP,
      holding: "own_account",
      openingBalance: "4200",
      openingDate: "2026-08-01",
      sharesSummary: "true",
    });
    expect(action.call(values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/cash-desks`,
      method: "POST",
      body: {
        groupId: GROUP,
        holding: "own_account",
        openingBalanceMinor: 420_000,
        openingDate: "2026-08-01",
        sharesSummary: true,
      },
    });
    expect(action.done(values, { groupId: GROUP })).toBe(`/groups/${GROUP}/cash-desk?created=1`);
    expect(action.call(form({ clubId: CLUB, groupId: GROUP }))).toEqual({
      invalid: "invalid_input",
      fields: { holding: "required" },
    });
  });

  it("transfers from the club to a desk, held", () => {
    const action = CASH_DESK_ACTIONS["cash-desk-transfer"]!;
    expect(
      action.call(
        form({
          clubId: CLUB,
          from: "club",
          to: DESK,
          amount: "600",
          date: "2026-11-01",
          text: "Bidrag till cupen",
          held: "true",
        }),
      ),
    ).toEqual({
      path: `/api/v1/clubs/${CLUB}/cash-desk-transfers`,
      method: "POST",
      body: {
        fromDeskId: null,
        toDeskId: DESK,
        amountMinor: 60_000,
        date: "2026-11-01",
        text: "Bidrag till cupen",
        held: true,
      },
    });
    expect(
      action.call(form({ clubId: CLUB, from: "nowhere", to: DESK, amount: "1", date: "x" })),
    ).toEqual({ invalid: "invalid_input", fields: { from: "required" } });
  });

  it("asks for a contribution without the unticked and goes to it", () => {
    const action = CASH_DESK_ACTIONS["cash-desk-contribute"]!;
    const values = form({
      clubId: CLUB,
      deskId: DESK,
      groupId: GROUP,
      title: "Cup i Göteborg",
      amount: "300",
      dueDate: "2026-12-20",
      idempotencyKey: KEY,
      candidate: [OTHER],
    });
    expect(action.call(values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/cash-desks/${DESK}/contributions`,
      method: "POST",
      body: {
        title: "Cup i Göteborg",
        amountMinor: 30_000,
        dueDate: "2026-12-20",
        excludePersonIds: [OTHER],
        confirm: true,
        idempotencyKey: KEY,
      },
    });
    expect(action.done(values, { contributionId: CONTRIBUTION })).toBe(
      `/groups/${GROUP}/cash-desk/contributions/${CONTRIBUTION}?created=1`,
    );
  });

  it("cancels a share only with a reason", () => {
    const action = CASH_DESK_ACTIONS["cash-desk-cancel"]!;
    const base = { clubId: CLUB, deskId: DESK, contributionId: CONTRIBUTION, shareId: SHARE };
    expect(action.call(form(base))).toEqual({
      invalid: "invalid_input",
      fields: { reason: "required" },
    });
    expect(action.call(form({ ...base, reason: "Följer inte med" }))).toEqual({
      path: `/api/v1/clubs/${CLUB}/cash-desks/${DESK}/contributions/${CONTRIBUTION}/cancellations`,
      method: "POST",
      body: { shareId: SHARE, reason: "Följer inte med" },
    });
  });

  it("shares the summary with one tap and stays on the page", () => {
    const action = CASH_DESK_ACTIONS["cash-desk-share"]!;
    const values = form({
      clubId: CLUB,
      deskId: DESK,
      sharesSummary: "false",
      back: `/groups/${GROUP}/cash-desk`,
    });
    expect(action.call(values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/cash-desks/${DESK}`,
      method: "PATCH",
      body: { sharesSummary: false },
    });
    expect(action.done(values, null)).toBe(`/groups/${GROUP}/cash-desk?saved=1`);
  });
});
