// SPDX-License-Identifier: AGPL-3.0-only
// The payments capability (plugin API 1.1.0, P3.6; 1.4.0 the answers below,
// ADR 0051 as amended by ADR 0064). A provider plugin speaks the provider's protocol; the host owns
// the requests, payments, refunds, the posting to the books, idempotency and
// who may do what. Amounts always come from the host's records: the plugin
// reports what the provider says, and the host refuses a paid amount that
// differs from its own. The plugin gets no names; the payer's phone number
// only when the manifest declares `payerPhone` and only for the call.
//
// What a call may say (1.4.0). Only a certain answer ends an attempt or a
// refund, so a plugin must keep three things apart:
// - refused (`declined`, `error`, `cancelled`; a refund `failed`): the
//   provider answered, and no money has moved or will move;
// - `unknown`: the provider answered that it has no attempt or refund with
//   this reference. The host decides what that means (it may still be on its
//   way, or belong to other settings);
// - could not be asked, or the answer cannot be understood (a timeout, a
//   5xx, a 429, a refused certificate, another body than expected): throw.
//   The host keeps the attempt pending and asks again.
// An outcome the provider itself does not know is `pending` with an
// `errorCode`. A provider is reached only through `ctx.http`: the host tells
// from it whether a failed `start` or `refund` can have left the server.

import { z } from "@laganda/shared";

import type { PluginContext } from "./context.ts";

/** How a payer pays with this plugin; the host offers it under this name. */
export const PAYMENT_PLUGIN_METHODS = ["swish", "fake"] as const;
export type PaymentPluginMethod = (typeof PAYMENT_PLUGIN_METHODS)[number];

const code = z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/);
const reference = z.string().min(1).max(200);

export interface StartPaymentInput {
  /** The host's ID of the attempt (the plugin may use it as its own reference). */
  paymentId: string;
  amountMinor: number;
  /** ISO 4217. */
  currency: string;
  /** What the payer sees in the provider's app: at most 50 characters, never a name. */
  message: string;
  /** Where the provider posts its (unsigned) callback; a hint only. */
  callbackUrl: string;
  /** The payer's phone number (467…), only for a plugin that declares `payerPhone`, from the web. */
  payerPhone?: string | null;
}

export const PaymentStateSchema = z
  .object({
    /** The provider's ID of the attempt (Swish's payment request ID). */
    reference,
    status: z.enum(["pending", "paid", "declined", "error", "cancelled", "unknown"]),
    /** The provider's reference of a paid payment (on the receipt). */
    paymentReference: reference.nullable(),
    /** What the provider says was paid (minor units); null until paid. */
    paidAmountMinor: z.number().int().nullable(),
    /** A text key of the manifest when declined, cancelled, failed, or pending for a reason. */
    errorCode: code.nullable(),
    /** While pending: the link that opens the provider's app (app switch), if any. */
    appSwitchUrl: z.string().max(500).nullable(),
  })
  .strict();
export type PaymentState = z.infer<typeof PaymentStateSchema>;

export interface StartRefundInput {
  /** The host's ID of the refund. */
  refundId: string;
  /** The payment's provider reference and payment reference. */
  paymentReference: string;
  providerReference: string;
  amountMinor: number;
  currency: string;
  /** At most 50 characters, never a name. */
  message: string;
  callbackUrl: string;
}

export const RefundStateSchema = z
  .object({
    reference,
    status: z.enum(["pending", "refunded", "failed", "unknown"]),
    errorCode: code.nullable(),
  })
  .strict();
export type RefundState = z.infer<typeof RefundStateSchema>;

export interface Payments {
  /** The method this plugin offers (one per plugin). */
  method: PaymentPluginMethod;
  /**
   * The provider's reference of the attempt or refund with this host ID, known
   * before the provider is called: `status` and `refundStatus` accept it also
   * when the answer to `start` or `refund` was lost.
   */
  reference: (hostId: string) => string;
  /** Starts a payment; the host stores the reference and asks `status` until it ends. */
  start: (ctx: PluginContext, input: StartPaymentInput) => Promise<PaymentState>;
  /** The provider's view of an attempt now (the host never trusts a callback's body). */
  status: (ctx: PluginContext, reference: string) => Promise<PaymentState>;
  /** Cancels a pending attempt, where the provider allows it. */
  cancel?: (ctx: PluginContext, reference: string) => Promise<PaymentState>;
  refund: (ctx: PluginContext, input: StartRefundInput) => Promise<RefundState>;
  refundStatus: (ctx: PluginContext, reference: string) => Promise<RefundState>;
}
