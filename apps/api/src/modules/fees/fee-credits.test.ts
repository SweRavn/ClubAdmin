// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { creditPerInvoice, spendCredits } from "./fee-credits.ts";

const invoice = (payerPersonId: string, totalMinor: number) => ({ payerPersonId, totalMinor });
const credit = (id: string, payerPersonId: string, remainingMinor: number) => ({
  id,
  payerPersonId,
  remainingMinor,
});

describe("payers' credits on new invoices", () => {
  it("spends the oldest credit first and leaves the rest", () => {
    const uses = spendCredits(
      [invoice("a", 10_000)],
      [credit("c1", "a", 5_000), credit("c2", "a", 8_000)],
    );
    expect(uses).toEqual([
      { index: 0, creditId: "c1", amountMinor: 5_000 },
      { index: 0, creditId: "c2", amountMinor: 5_000 },
    ]);
    expect(creditPerInvoice(uses).get(0)).toBe(10_000);
  });

  it("carries what is left over to the payer's next invoice, never to another payer", () => {
    const uses = spendCredits(
      [invoice("a", 3_000), invoice("b", 3_000), invoice("a", 3_000)],
      [credit("c1", "a", 5_000)],
    );
    expect(uses).toEqual([
      { index: 0, creditId: "c1", amountMinor: 3_000 },
      { index: 2, creditId: "c1", amountMinor: 2_000 },
    ]);
  });

  it("spends nothing on an invoice of nothing", () => {
    expect(spendCredits([invoice("a", 0)], [credit("c1", "a", 100)])).toEqual([]);
  });
});
