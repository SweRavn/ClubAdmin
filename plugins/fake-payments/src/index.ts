// SPDX-License-Identifier: AGPL-3.0-only
// A payment provider without money (P3.6): for development, the tests and
// the demo, never bundled in production (`apps/api/src/plugins.ts`). A
// payment is pending when started and paid at the first status check,
// unless the payer's phone number ends in 13: then it is declined, so the
// failure path can be tried by hand and in the end-to-end tests. Refunds
// succeed up to the amount paid. A payout (P3.9) is pending when started and
// paid at the first status check, unless the payee's number ends in 13. The attempts live in the plugin's state.

import {
  definePlugin,
  type PaymentState,
  type PayoutState,
  type PluginContext,
  type RefundState,
} from "@laganda/plugin-api";

import { TEXTS } from "./texts.ts";

interface Attempt {
  amountMinor: number;
  declined: boolean;
  cancelled: boolean;
  refundedMinor: number;
}

const attemptKey = (reference: string) => `payment:${reference}`;
const refundKey = (reference: string) => `refund:${reference}`;

const payoutKey = (reference: string) => `payout:${reference}`;
const payout = (
  reference: string,
  status: PayoutState["status"],
  paidAmountMinor: number | null = null,
  errorCode: string | null = null,
): PayoutState => ({ reference, status, paidAmountMinor, errorCode });

async function attemptOf(ctx: PluginContext, reference: string): Promise<Attempt | null> {
  const value = await ctx.state.get(attemptKey(reference));
  return typeof value === "object" && value !== null && "amountMinor" in value
    ? (value as unknown as Attempt)
    : null;
}

/** The reference a paid attempt shows on the receipt. */
export function paymentReferenceOf(reference: string): string {
  return `FAKE${reference.replace(/-/g, "").slice(-16).toUpperCase()}`;
}

const state = (
  reference: string,
  status: PaymentState["status"],
  over: Partial<PaymentState> = {},
): PaymentState => ({
  reference,
  status,
  paymentReference: null,
  paidAmountMinor: null,
  errorCode: null,
  appSwitchUrl: null,
  ...over,
});

export const fakePayments = definePlugin({
  manifest: {
    id: "dev.laganda.fake-payments",
    version: "1.1.0",
    publisher: "Laganda",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.4.0",
    capabilities: ["payments", "payouts"],
    regions: ["SE", "NO"],
    data: ["payerPhone", "payeeIdentity"],
    texts: TEXTS,
  },
  payments: {
    method: "fake",
    reference: (hostId) => hostId,
    start: async (ctx, input) => {
      if (input.amountMinor <= 0)
        return state(input.paymentId, "error", { errorCode: "fake.amount" });
      const attempt: Attempt = {
        amountMinor: input.amountMinor,
        declined: Boolean(input.payerPhone?.endsWith("13")),
        cancelled: false,
        refundedMinor: 0,
      };
      await ctx.state.set(attemptKey(input.paymentId), { ...attempt });
      return state(input.paymentId, "pending");
    },
    status: async (ctx, reference) => {
      const attempt = await attemptOf(ctx, reference);
      if (!attempt) return state(reference, "unknown", { errorCode: "fake.unknown" });
      if (attempt.cancelled) return state(reference, "cancelled", { errorCode: "fake.cancelled" });
      if (attempt.declined) return state(reference, "declined", { errorCode: "fake.declined" });
      return state(reference, "paid", {
        paymentReference: paymentReferenceOf(reference),
        paidAmountMinor: attempt.amountMinor,
      });
    },
    cancel: async (ctx, reference) => {
      const attempt = await attemptOf(ctx, reference);
      if (!attempt) return state(reference, "unknown", { errorCode: "fake.unknown" });
      await ctx.state.set(attemptKey(reference), { ...attempt, cancelled: true });
      return state(reference, "cancelled", { errorCode: "fake.cancelled" });
    },
    refund: async (ctx, input): Promise<RefundState> => {
      const attempt = await attemptOf(ctx, input.providerReference);
      if (!attempt || attempt.declined || attempt.cancelled) {
        return { reference: input.refundId, status: "failed", errorCode: "fake.unknown" };
      }
      if (attempt.refundedMinor + input.amountMinor > attempt.amountMinor) {
        return { reference: input.refundId, status: "failed", errorCode: "fake.refund_too_large" };
      }
      await ctx.state.set(attemptKey(input.providerReference), {
        ...attempt,
        refundedMinor: attempt.refundedMinor + input.amountMinor,
      });
      await ctx.state.set(refundKey(input.refundId), input.amountMinor);
      return { reference: input.refundId, status: "refunded", errorCode: null };
    },
    refundStatus: async (ctx, reference): Promise<RefundState> => {
      const refund = await ctx.state.get(refundKey(reference));
      return typeof refund === "number"
        ? { reference, status: "refunded", errorCode: null }
        : { reference, status: "unknown", errorCode: "fake.unknown" };
    },
  },
  payouts: {
    method: "fake",
    start: async (ctx, input): Promise<PayoutState> => {
      if (input.amountMinor <= 0) return payout(input.payoutId, "failed", null, "fake.amount");
      const known = await ctx.state.get(payoutKey(input.payoutId));
      // Only the amount and the outcome are kept, never the payee.
      if (known === null || known === undefined) {
        await ctx.state.set(payoutKey(input.payoutId), {
          amountMinor: input.amountMinor,
          fails: input.payee.phone.endsWith("13"),
        });
      }
      return payout(input.payoutId, "pending");
    },
    status: async (ctx, reference): Promise<PayoutState> => {
      const known = await ctx.state.get(payoutKey(reference));
      if (typeof known !== "object" || known === null || !("amountMinor" in known)) {
        return payout(reference, "failed", null, "fake.unknown");
      }
      const { amountMinor, fails } = known as unknown as { amountMinor: number; fails: boolean };
      return fails
        ? payout(reference, "failed", null, "fake.payout_failed")
        : payout(reference, "paid", amountMinor);
    },
  },
});
