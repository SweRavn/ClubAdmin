// SPDX-License-Identifier: AGPL-3.0-only
// An invoice's money (P3.7): what is left with a reminder fee, its status
// and the part of a payment that pays the fee (booked as its own income).
import { describe, expect, it } from "vitest";

import { balanceOf, feePartOf, statusOf } from "./fees.service.ts";

const invoice = { totalMinor: 30_000, creditedMinor: 0, paidMinor: 0, reminderFeeMinor: 6_000 };

describe("an invoice's money", () => {
  it("includes a charged reminder fee in what is left and in being paid", () => {
    expect(balanceOf(invoice)).toBe(36_000);
    expect(statusOf(30_000, 30_000, 0, 6_000)).toBe("partly_paid");
    expect(statusOf(30_000, 36_000, 0, 6_000)).toBe("paid");
    expect(statusOf(30_000, 0, 0, 6_000)).toBe("open");
    // A wholly credited invoice owes no fee.
    expect(statusOf(30_000, 0, 30_000, 6_000)).toBe("credited");
  });

  it("pays the lines first, then the fee", () => {
    expect(feePartOf(invoice, 0, 20_000)).toBe(0);
    expect(feePartOf(invoice, 20_000, 12_000)).toBe(2_000);
    expect(feePartOf(invoice, 32_000, 4_000)).toBe(4_000);
    expect(feePartOf(invoice, 0, 36_000)).toBe(6_000);
    // A refund takes back from the fee first.
    expect(feePartOf(invoice, 36_000, -10_000)).toBe(-6_000);
    expect(feePartOf({ ...invoice, reminderFeeMinor: 0 }, 0, 30_000)).toBe(0);
  });
});
