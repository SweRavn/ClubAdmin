// SPDX-License-Identifier: AGPL-3.0-only
// The payouts capability (plugin API 1.3.0, P3.9, ADR 0051 as amended): a
// provider pays a person from the club's account (Swish payouts). The host
// owns the batch, the amounts, idempotency, the posting and who may; the
// plugin starts one payout and reports what the provider says. The payee
// (mobile and personal identity number, which the provider requires) is
// given only for the call, only to a plugin whose manifest declares
// `payeeIdentity`, and must never be stored or logged by the plugin.

import { z } from "@laganda/shared";

import type { PluginContext } from "./context.ts";
import type { PaymentPluginMethod } from "./payments.ts";

const code = z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/);
const reference = z.string().min(1).max(200);

export interface StartPayoutInput {
  /**
   * The host's ID of the payout. Starting the same ID again must never pay
   * twice: the plugin uses it as the provider's own instruction ID and
   * returns the state of the payout already started.
   */
  payoutId: string;
  amountMinor: number;
  /** ISO 4217. */
  currency: string;
  /** At most 50 characters, never a name. */
  message: string;
  payee: {
    /** International form without plus (467…). */
    phone: string;
    personalIdentityNumber: string;
  };
}

export const PayoutStateSchema = z
  .object({
    /** The provider's ID of the payout. */
    reference,
    status: z.enum(["pending", "paid", "failed"]),
    /** What the provider says was paid (minor units); null until paid. */
    paidAmountMinor: z.number().int().nullable(),
    /** A text key of the manifest when failed. */
    errorCode: code.nullable(),
  })
  .strict();
export type PayoutState = z.infer<typeof PayoutStateSchema>;

export interface Payouts {
  /** The method the payouts go by. */
  method: PaymentPluginMethod;
  start: (ctx: PluginContext, input: StartPayoutInput) => Promise<PayoutState>;
  /** The provider's view of a payout now. */
  status: (ctx: PluginContext, reference: string) => Promise<PayoutState>;
}
