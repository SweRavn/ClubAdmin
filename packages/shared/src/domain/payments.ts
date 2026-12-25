// SPDX-License-Identifier: AGPL-3.0-only
// Payments (P3.6, ADR 0064): clubs charging their members with the club's
// own agreement (Swish first), so Laganda never holds the money. A payment
// request is what someone owes; a payment is one attempt with a provider; a
// refund gives back all or part of a paid payment. Amounts are integer minor
// units of the request's currency. People appear only as PersonSummary from
// the presenter (ADR 0022); the provider never gets names.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** What a request is for: an event place, or an invoice (P3.7). The enum may grow (ADR 0029). */
export const PAYMENT_PURPOSES = [
  "event_registration",
  "invoice",
  "cash_desk_contribution",
  "duty_buyout",
] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

/** The enum may grow (ADR 0029). */
export const PAYMENT_REQUEST_STATUSES = ["open", "paid", "cancelled", "refunded"] as const;
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number];

/** The enum may grow (ADR 0029). */
export const MEMBER_PAYMENT_STATUSES = [
  "pending",
  "paid",
  "declined",
  "error",
  "cancelled",
] as const;
export type MemberPaymentStatus = (typeof MEMBER_PAYMENT_STATUSES)[number];

/** The enum may grow (ADR 0029). */
export const REFUND_STATUSES = ["pending", "refunded", "failed"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * How the payer pays; each is offered by a payment plugin the club has
 * enabled (`fake` only outside production). The enum may grow (ADR 0029).
 */
export const MEMBER_PAYMENT_METHODS = ["swish", "fake"] as const;
export type MemberPaymentMethod = (typeof MEMBER_PAYMENT_METHODS)[number];

/**
 * A pending payment is asked about again this often. After the longest wait
 * it is cancelled at the provider; only the provider's answer ends it.
 */
export const PAYMENT_PENDING_POLL_SECONDS = 2;
export const PAYMENT_PENDING_MAX_MINUTES = 10;
/**
 * A refund the provider does not know, and never said it had, did not reach
 * it: decided after this long (a payment after PAYMENT_PENDING_MAX_MINUTES).
 */
export const REFUND_UNKNOWN_MINUTES = 60;
/** Without an answer for this long, the treasurers are told and may end it by hand. */
export const PAYMENT_ATTENTION_MINUTES = 30;

/** A Swedish mobile number as the Swish app has it: 07… or +467… (digits, spaces and hyphens allowed). */
export const PAYER_PHONE_PATTERN = /^(\+46|0046|0)7[\d\s-]{8,12}$/;

/** The phone number of the payer's Swish app in the form Swish expects (467xxxxxxxx), or null. */
export function swishPhone(input: string): string | null {
  const trimmed = input.trim();
  if (!PAYER_PHONE_PATTERN.test(trimmed)) return null;
  const digits = trimmed.replace(/[\s-]/g, "").replace(/^\+/, "").replace(/^00/, "");
  const national = digits.startsWith("46") ? digits.slice(2) : digits.replace(/^0/, "");
  return /^7\d{8}$/.test(national) ? `46${national}` : null;
}

const time = z.iso.datetime({ offset: true });
const currency = z.string().regex(/^[A-Z]{3}$/);

// --- Requests ------------------------------------------------------------------------------

export const StartPaymentSchema = z
  .object({
    method: z.enum(MEMBER_PAYMENT_METHODS),
    /** The phone number of the payer's Swish app (on the web); used for the call, never stored. */
    payerPhone: z
      .string()
      .trim()
      .max(20)
      .refine((v) => swishPhone(v) !== null, { message: "not a Swedish mobile number" })
      .nullish(),
  })
  .strict()
  .openapi("StartPaymentRequest");
export type StartPaymentInput = z.input<typeof StartPaymentSchema>;

export const RefundPaymentSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(100_000_000),
    reason: z.string().trim().min(1).max(200),
  })
  .strict()
  .openapi("RefundPaymentRequest");
export type RefundPaymentInput = z.input<typeof RefundPaymentSchema>;

/**
 * A treasurer's word about a payment the provider has not answered about
 * (`needsAttention`), after looking in the club's own Swish or bank account.
 */
export const SettlePaymentSchema = z
  .object({
    outcome: z.enum(["paid", "not_paid"]),
    /** The payment's reference from the bank or the provider, for the receipt. */
    paymentReference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .nullish(),
  })
  .strict()
  .openapi("SettlePaymentRequest");
export type SettlePaymentInput = z.input<typeof SettlePaymentSchema>;

export const SettleRefundSchema = z
  .object({ outcome: z.enum(["refunded", "not_refunded"]) })
  .strict()
  .openapi("SettleRefundRequest");
export type SettleRefundInput = z.input<typeof SettleRefundSchema>;

export const ClubPaymentsQuerySchema = z.object({
  status: z.enum(MEMBER_PAYMENT_STATUSES).optional(),
  method: z.enum(MEMBER_PAYMENT_METHODS).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ClubPaymentsQuery = z.infer<typeof ClubPaymentsQuerySchema>;

export const MyPaymentsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MyPaymentsQuery = z.infer<typeof MyPaymentsQuerySchema>;

// --- Responses -----------------------------------------------------------------------------

export const PaymentSchema = z
  .object({
    id: z.uuid(),
    requestId: z.uuid(),
    method: z.enum(MEMBER_PAYMENT_METHODS),
    status: z.enum(MEMBER_PAYMENT_STATUSES),
    amountMinor: z.number().int(),
    currency,
    createdAt: time,
    paidAt: time.nullable(),
    /** Why it was declined or failed, or why it still waits (a code with a text in the app). */
    errorCode: z.string().nullable(),
    /**
     * While pending, for the one who started it: the link that opens the
     * provider's app (Swish's app switch), or the fake provider's page.
     */
    appSwitchUrl: z.string().nullable(),
    receiptNumber: z.number().int().nullable(),
    /** The sum of its refunds (pending and done). */
    refundedMinor: z.number().int(),
  })
  .openapi("Payment");
export type Payment = z.infer<typeof PaymentSchema>;

export const ReceiptSchema = z
  .object({
    number: z.number().int(),
    clubName: z.string(),
    organisationNumber: z.string().nullable(),
    description: z.string(),
    amountMinor: z.number().int(),
    currency,
    /** VAT included (basis points; 0 when exempt) and whether the purpose is exempt. */
    vatRateBp: z.number().int(),
    vatExempt: z.boolean(),
    paidAt: time,
    method: z.enum(MEMBER_PAYMENT_METHODS),
    /** The provider's reference (Swish's payment reference). */
    providerReference: z.string(),
    paidBy: PersonSummarySchema.nullable(),
    /** The PDF is ready (GET …/receipt gives a link; P3.9). */
    pdfAvailable: z.boolean(),
  })
  .openapi("PaymentReceipt");
export type Receipt = z.infer<typeof ReceiptSchema>;

export const PaymentRequestSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    clubName: z.string(),
    purpose: z.enum(PAYMENT_PURPOSES),
    /** The registration (event_registration). */
    resourceId: z.uuid(),
    /** The event, for a link (event_registration). */
    eventId: z.uuid().nullable(),
    description: z.string(),
    person: PersonSummarySchema,
    payer: PersonSummarySchema.nullable(),
    amountMinor: z.number().int(),
    currency,
    dueAt: time.nullable(),
    status: z.enum(PAYMENT_REQUEST_STATUSES),
    paidAt: time.nullable(),
    createdAt: time,
    /** The latest attempt, if any. */
    payment: PaymentSchema.nullable(),
    /** The receipt of the paid attempt (on the request's own page; null in lists). */
    receipt: ReceiptSchema.nullable(),
    /** The caller may pay it now (open, no pending attempt). */
    canPay: z.boolean(),
    /** The methods the club offers now (on the request's own page; empty in lists). */
    methods: z.array(z.enum(MEMBER_PAYMENT_METHODS)),
  })
  .openapi("PaymentRequest");
export type PaymentRequest = z.infer<typeof PaymentRequestSchema>;

export const MyPaymentsSchema = z
  .object({ items: z.array(PaymentRequestSchema), nextCursor: z.uuid().nullable() })
  .openapi("MyPayments");
export type MyPayments = z.infer<typeof MyPaymentsSchema>;

export const RefundSchema = z
  .object({
    id: z.uuid(),
    paymentId: z.uuid(),
    amountMinor: z.number().int(),
    status: z.enum(REFUND_STATUSES),
    reason: z.string(),
    by: PersonSummarySchema.nullable(),
    createdAt: time,
    /** Why it failed, or why it still waits. */
    errorCode: z.string().nullable(),
    /** The provider has not answered: a treasurer should look, and may end it by hand. */
    needsAttention: z.boolean(),
  })
  .openapi("PaymentRefund");
export type Refund = z.infer<typeof RefundSchema>;

export const ClubPaymentSchema = PaymentSchema.extend({
  description: z.string(),
  person: PersonSummarySchema,
  paidBy: PersonSummarySchema.nullable(),
  /** The voucher it was posted on, when the club keeps its books here. */
  voucherId: z.uuid().nullable(),
  /** The provider's answer is missing or does not fit: a treasurer should look, and may end it. */
  needsAttention: z.boolean(),
  refunds: z.array(RefundSchema),
}).openapi("ClubPayment");
export type ClubPayment = z.infer<typeof ClubPaymentSchema>;

export const ClubPaymentPageSchema = z
  .object({ items: z.array(ClubPaymentSchema), nextCursor: z.uuid().nullable() })
  .openapi("ClubPaymentPage");
export type ClubPaymentPage = z.infer<typeof ClubPaymentPageSchema>;

/** Where a registration's fee stands, for the organiser (no amounts beyond the price). */
export const EVENT_FEE_STATES = ["paid", "pending", "open", "refunded", "none"] as const;
export type EventFeeState = (typeof EVENT_FEE_STATES)[number];

export const EventPaymentsSchema = z
  .object({
    priceMinor: z.number().int().nullable(),
    currency: currency.nullable(),
    items: z.array(z.object({ person: PersonSummarySchema, state: z.enum(EVENT_FEE_STATES) })),
    /** Every confirmed place, protected people the viewer may not see included. */
    counts: z.object({
      paid: z.number().int(),
      pending: z.number().int(),
      open: z.number().int(),
      refunded: z.number().int(),
    }),
  })
  .openapi("EventPayments");
export type EventPayments = z.infer<typeof EventPaymentsSchema>;

/** The PDF receipt (P3.9, #32): of the payment, or of its latest (or this) refund. */
export const PaymentReceiptQuerySchema = z.object({
  kind: z.enum(["payment", "refund"]).default("payment"),
  refundId: z.uuid().optional(),
});
export type PaymentReceiptQuery = z.infer<typeof PaymentReceiptQuerySchema>;

/** A short-lived link to the PDF in the object storage. */
export const PaymentReceiptLinkSchema = z
  .object({ url: z.url(), expiresAt: time })
  .openapi("PaymentReceiptLink");
export type PaymentReceiptLink = z.infer<typeof PaymentReceiptLinkSchema>;
