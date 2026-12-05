// SPDX-License-Identifier: AGPL-3.0-only
// A payment provider without money (P3.6): for development, the tests and
// the demo, never bundled in production (`apps/api/src/plugins.ts`). A
// payment is pending when started and paid at the first status check,
// unless the payer's phone number ends in 13: then it is declined, so the
// failure path can be tried by hand and in the end-to-end tests. Refunds
// succeed up to the amount paid. The attempts live in the plugin's state.

import {
  definePlugin,
  type PaymentState,
  type PluginContext,
  type RefundState,
} from "@clubadmin/plugin-api";

import { TEXTS } from "./texts.ts";

interface Attempt {
  amountMinor: number;
  declined: boolean;
  cancelled: boolean;
  refundedMinor: number;
}

const attemptKey = (reference: string) => `payment:${reference}`;
const refundKey = (reference: string) => `refund:${reference}`;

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
    id: "dev.clubadmin.fake-payments",
    version: "1.0.0",
    publisher: "ClubAdmin",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.1.0",
    capabilities: ["payments"],
    regions: ["SE", "NO"],
    data: ["payerPhone"],
    texts: TEXTS,
  },
  payments: {
    method: "fake",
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
      if (!attempt) return state(reference, "error", { errorCode: "fake.unknown" });
      if (attempt.cancelled) return state(reference, "cancelled", { errorCode: "fake.cancelled" });
      if (attempt.declined) return state(reference, "declined", { errorCode: "fake.declined" });
      return state(reference, "paid", {
        paymentReference: paymentReferenceOf(reference),
        paidAmountMinor: attempt.amountMinor,
      });
    },
    cancel: async (ctx, reference) => {
      const attempt = await attemptOf(ctx, reference);
      if (!attempt) return state(reference, "error", { errorCode: "fake.unknown" });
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
        : { reference, status: "failed", errorCode: "fake.unknown" };
    },
  },
});
