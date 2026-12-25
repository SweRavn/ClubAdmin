// SPDX-License-Identifier: AGPL-3.0-only
// The fake provider: paid at the first check, declined for a number ending
// in 13, refunds up to what was paid; the conformance suite.

import { checkConformance, testContext } from "@laganda/plugin-api/testing";
import { describe, expect, it } from "vitest";

import { fakePayments, paymentReferenceOf } from "./index.ts";

const PAYMENT = "0199a000-0000-7000-8000-0000000000a1";
const input = (over: { payerPhone?: string; paymentId?: string } = {}) => ({
  paymentId: over.paymentId ?? PAYMENT,
  amountMinor: 15_000,
  currency: "SEK",
  message: "Höstcupen",
  callbackUrl: "https://laganda.localhost/api/v1/payments/callbacks/x",
  payerPhone: over.payerPhone ?? null,
});
const pay = fakePayments.payments!;
const payoutInput = (phone = "46701234567", last = "1") => ({
  payoutId: `0199a000-0000-7000-8000-0000000000b${last}`,
  amountMinor: 64_900,
  currency: "SEK",
  message: "UB-1",
  payee: { phone, personalIdentityNumber: "198001019802" },
});

describe("dev.laganda.fake-payments", () => {
  it("passes the conformance suite", async () => {
    expect(
      await checkConformance(fakePayments, {
        payments: {
          start: [
            input(),
            input({ paymentId: `${PAYMENT.slice(0, -1)}2`, payerPhone: "46701234513" }),
          ],
        },
        payouts: { start: [payoutInput(), payoutInput("46701234513", "2")] },
      }),
    ).toEqual([]);
  });

  it("is pending when started and paid at the first check", async () => {
    const ctx = testContext();
    expect((await pay.start(ctx, input())).status).toBe("pending");
    expect(await pay.status(ctx, PAYMENT)).toMatchObject({
      status: "paid",
      paidAmountMinor: 15_000,
      paymentReference: paymentReferenceOf(PAYMENT),
    });
  });

  it("declines a payer number ending in 13", async () => {
    const ctx = testContext();
    await pay.start(ctx, input({ payerPhone: "46701234513" }));
    expect(await pay.status(ctx, PAYMENT)).toMatchObject({
      status: "declined",
      errorCode: "fake.declined",
    });
  });

  it("refunds up to what was paid", async () => {
    const ctx = testContext();
    await pay.start(ctx, input());
    const refund = (id: string, amountMinor: number) =>
      pay.refund(ctx, {
        refundId: id,
        paymentReference: paymentReferenceOf(PAYMENT),
        providerReference: PAYMENT,
        amountMinor,
        currency: "SEK",
        message: "Återbetalning",
        callbackUrl: "https://laganda.localhost/x",
      });
    expect((await refund("r1", 10_000)).status).toBe("refunded");
    expect(await refund("r2", 10_000)).toMatchObject({
      status: "failed",
      errorCode: "fake.refund_too_large",
    });
    expect((await refund("r3", 5_000)).status).toBe("refunded");
    expect((await pay.refundStatus(ctx, "r3")).status).toBe("refunded");
    expect((await pay.refundStatus(ctx, "r2")).status).toBe("unknown");
  });

  it("cancels a pending payment", async () => {
    const ctx = testContext();
    await pay.start(ctx, input());
    expect((await pay.cancel!(ctx, PAYMENT)).status).toBe("cancelled");
    expect((await pay.status(ctx, PAYMENT)).status).toBe("cancelled");
  });

  it("pays out once per ID, and fails for a payee's number ending in 13", async () => {
    const ctx = testContext();
    const payouts = fakePayments.payouts!;
    const started = await payouts.start(ctx, payoutInput());
    expect(started.status).toBe("pending");
    expect(await payouts.start(ctx, payoutInput())).toEqual(started);
    expect(await payouts.status(ctx, started.reference)).toMatchObject({
      status: "paid",
      paidAmountMinor: 64_900,
    });
    const failing = await payouts.start(ctx, payoutInput("46701234513", "2"));
    expect(await payouts.status(ctx, failing.reference)).toMatchObject({
      status: "failed",
      errorCode: "fake.payout_failed",
    });
  });
});
