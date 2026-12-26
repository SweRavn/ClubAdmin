// SPDX-License-Identifier: AGPL-3.0-only
// Member fees and invoices (P3.7, ADR 0065): clubs charging their members
// membership, training and other fees. How a club invoices is its own
// choice (decision 1): the period each fee covers, instalments and how a
// run puts invoices together. An invoice is paid through a P3.6 payment
// request (purpose `invoice`) or by bank transfer with the country pack's
// reference (OCR, KID), registered by the treasurer. Mistakes are fixed
// with credit notes, never by editing. Amounts are integer minor units.
// People appear only as PersonSummary from the presenter (ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { MEMBERSHIP_TYPES } from "./core.ts";
import { PageQuerySchema } from "./responses.ts";

/** What a fee is for; decides its default income account. The enum may grow (ADR 0029). */
export const FEE_KINDS = ["membership", "training", "other"] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

/**
 * The period a fee covers: the calendar year, the club's fiscal year (its
 * books), the club's season, the group's season (the season the group
 * takes part in) or dates the club sets. The enum may grow (ADR 0029).
 */
export const FEE_PERIOD_KINDS = [
  "calendar_year",
  "fiscal_year",
  "season",
  "group_season",
  "dates",
] as const;
export type FeePeriodKind = (typeof FEE_PERIOD_KINDS)[number];

/** The whole period at once, half-years, quarters or months. */
export const FEE_INSTALMENTS = [1, 2, 4, 12] as const;
export type FeeInstalments = (typeof FEE_INSTALMENTS)[number];

/**
 * How a run puts invoices together: one per payer (every fee and child on
 * it), one per payer and fee kind, or one per person. The enum may grow.
 */
export const FEE_INVOICE_GROUPINGS = ["per_payer", "per_payer_and_kind", "per_person"] as const;
export type FeeInvoiceGrouping = (typeof FEE_INVOICE_GROUPINGS)[number];

/**
 * An invoice run (P3.10, ADR 0065): computed by a job, waiting to be
 * confirmed, being sent in batches, sent, or failed. The enum may grow.
 */
export const FEE_INVOICE_RUN_STATUSES = [
  "previewing",
  "previewed",
  "confirming",
  "confirmed",
  "failed",
] as const;
export type FeeInvoiceRunStatus = (typeof FEE_INVOICE_RUN_STATUSES)[number];

/** Runs a club may have computed or under way at once. */
export const FEE_OPEN_RUNS_MAX = 10;
/** Days an unconfirmed run is kept. */
export const FEE_RUN_DRAFT_DAYS = 7;

/** What the fee export lists: invoices and credit notes, or payments. */
export const FEE_EXPORT_KINDS = ["invoices", "payments"] as const;
export type FeeExportKind = (typeof FEE_EXPORT_KINDS)[number];

/** The enum may grow (ADR 0029). */
export const FEE_INVOICE_KINDS = ["invoice", "credit_note"] as const;
export type FeeInvoiceKind = (typeof FEE_INVOICE_KINDS)[number];

/**
 * An invoice's state (a credit note is always `credited`). Overdue is not a
 * status: an open or partly paid invoice past its due date is overdue.
 * The enum may grow (ADR 0029).
 */
export const FEE_INVOICE_STATUSES = ["open", "partly_paid", "paid", "credited"] as const;
export type FeeInvoiceStatus = (typeof FEE_INVOICE_STATUSES)[number];

/**
 * Where a payment of an invoice came from; `credit` (P3.9): the payer's
 * credit used on it (positive), or money left over moved from it to the
 * payer's credit (negative). The enum may grow (ADR 0029).
 */
export const FEE_INVOICE_PAYMENT_SOURCES = ["provider", "manual", "bank_file", "credit"] as const;
export type FeeInvoicePaymentSource = (typeof FEE_INVOICE_PAYMENT_SOURCES)[number];

/** Why a line costs less than the fee. The enum may grow (ADR 0029). */
export const FEE_DISCOUNT_KINDS = ["part_year", "sibling", "family_cap"] as const;
export type FeeDiscountKind = (typeof FEE_DISCOUNT_KINDS)[number];

/** A leader's view of a player's training fee (no amounts). */
export const GROUP_FEE_STATES = ["paid", "open", "overdue", "none"] as const;
export type GroupFeeState = (typeof GROUP_FEE_STATES)[number];

/** The bank account kinds a club can be paid into (the pack says which apply). */
export const FEE_BANK_ACCOUNT_KINDS = ["bankgiro", "plusgiro", "iban", "no_account"] as const;

/** A preview lists at most this many invoices (the counts and totals cover all). */
export const FEE_INVOICE_RUN_PREVIEW_MAX = 500;

/** At most this many reminder steps per invoice. */
export const FEE_REMINDER_STEPS_MAX = 3;
/** Days a reminder gives to pay. */
export const FEE_REMINDER_DUE_DAYS = 10;
/** The friendly notice's default: days before the due date. */
export const FEE_DUE_NOTICE_DAYS = 3;
/** At most this many invoices are reminded at once. */
export const FEE_REMINDER_BATCH_MAX = 500;

const time = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = z.number().int().min(0).max(10_000_000);
const monthDay = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);

// --- Plans ---------------------------------------------------------------------------------

export const FeePeriodSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("calendar_year") }).strict(),
    z.object({ kind: z.literal("fiscal_year") }).strict(),
    z.object({ kind: z.literal("season") }).strict(),
    z.object({ kind: z.literal("group_season") }).strict(),
    z
      .object({ kind: z.literal("dates"), startsOn: isoDate, endsOn: isoDate })
      .strict()
      .refine((p) => p.endsOn >= p.startsOn, {
        message: "ends before it starts",
        path: ["endsOn"],
      }),
  ])
  .openapi("FeePeriod");
export type FeePeriod = z.infer<typeof FeePeriodSchema>;

/** Days after the invoice date, or a fixed date (only for a fee paid at once). */
export const FeeDueRuleSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("days"), days: z.number().int().min(0).max(365) }).strict(),
    z.object({ kind: z.literal("date"), date: isoDate }).strict(),
  ])
  .openapi("FeeDueRule");
export type FeeDueRule = z.infer<typeof FeeDueRuleSchema>;

/**
 * Joining after the period started: the full fee, half from a day of the
 * period (month and day), or per started month.
 */
export const FeePartYearSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("full") }).strict(),
    z.object({ kind: z.literal("halved_after"), monthDay }).strict(),
    z.object({ kind: z.literal("per_started_month") }).strict(),
  ])
  .openapi("FeePartYear");
export type FeePartYear = z.infer<typeof FeePartYearSchema>;

/** Who a fee applies to: members of these types, and/or participants of these groups. */
export const FeeTargetsSchema = z
  .object({
    membershipTypes: z.array(z.enum(MEMBERSHIP_TYPES)).max(MEMBERSHIP_TYPES.length).default([]),
    groupIds: z.array(z.uuid()).max(200).default([]),
  })
  .strict()
  .refine((t) => t.membershipTypes.length + t.groupIds.length > 0, {
    message: "a fee needs someone to apply to",
  })
  .openapi("FeeTargets");
export type FeeTargets = z.infer<typeof FeeTargetsSchema>;

const planFields = {
  name: z.string().trim().min(1).max(100),
  kind: z.enum(FEE_KINDS),
  targets: FeeTargetsSchema,
  period: FeePeriodSchema,
  instalments: z.union(FEE_INSTALMENTS.map((n) => z.literal(n))).default(1),
  amountMinor: amount,
  /** The country pack's VAT code; null: the pack's exemption (a non-profit's fees). */
  vatCode: z.string().max(40).nullable().default(null),
  /** An account of the chart; null: the kind's posting role (membership_fees, …). */
  accountNumber: z
    .string()
    .regex(/^[0-9]{1,10}$/)
    .nullable()
    .default(null),
  dueRule: FeeDueRuleSchema.default({ kind: "days", days: 30 }),
  partYear: FeePartYearSchema.default({ kind: "full" }),
  /** Off the second and further child of the same payer on this fee (percent). */
  siblingDiscountPercent: z.number().int().min(1).max(100).nullable().default(null),
  /** The most one payer pays for this fee per period. */
  familyCapMinor: amount.nullable().default(null),
  active: z.boolean().default(true),
};

/** A fixed due date only for a fee paid at once. */
const dueDateRule = (p: { instalments?: number | undefined; dueRule?: FeeDueRule | undefined }) =>
  !(p.dueRule?.kind === "date" && (p.instalments ?? 1) > 1);
const dueDateIssue = {
  message: "a fixed due date needs a fee paid at once",
  path: ["dueRule"],
};

export const CreateFeePlanSchema = z
  .object(planFields)
  .strict()
  .refine(dueDateRule, dueDateIssue)
  .openapi("CreateFeePlanRequest");
export type CreateFeePlanInput = z.input<typeof CreateFeePlanSchema>;

/** Changing a plan that has invoices needs a second factor (decision: MFA). */
export const UpdateFeePlanSchema = z
  .object({
    name: planFields.name.optional(),
    targets: FeeTargetsSchema.optional(),
    period: FeePeriodSchema.optional(),
    instalments: z.union(FEE_INSTALMENTS.map((n) => z.literal(n))).optional(),
    amountMinor: amount.optional(),
    vatCode: z.string().max(40).nullable().optional(),
    accountNumber: z
      .string()
      .regex(/^[0-9]{1,10}$/)
      .nullable()
      .optional(),
    dueRule: FeeDueRuleSchema.optional(),
    partYear: FeePartYearSchema.optional(),
    siblingDiscountPercent: z.number().int().min(1).max(100).nullable().optional(),
    familyCapMinor: amount.nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(dueDateRule, dueDateIssue)
  .openapi("UpdateFeePlanRequest");
export type UpdateFeePlanInput = z.input<typeof UpdateFeePlanSchema>;

export const FeePlanSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(FEE_KINDS),
    targets: z.object({
      membershipTypes: z.array(z.enum(MEMBERSHIP_TYPES)),
      groupIds: z.array(z.uuid()),
    }),
    period: FeePeriodSchema,
    instalments: z.number().int(),
    amountMinor: z.number().int(),
    currency,
    vatCode: z.string(),
    accountNumber: z.string().nullable(),
    dueRule: FeeDueRuleSchema,
    partYear: FeePartYearSchema,
    siblingDiscountPercent: z.number().int().nullable(),
    familyCapMinor: z.number().int().nullable(),
    active: z.boolean(),
    /** Invoices were raised by it: changes need a second factor. */
    invoiced: z.boolean(),
    createdAt: time,
    updatedAt: time,
  })
  .openapi("FeePlan");
export type FeePlan = z.infer<typeof FeePlanSchema>;

export const FeePlanListSchema = z.object({ items: z.array(FeePlanSchema) }).openapi("FeePlanList");
export type FeePlanList = z.infer<typeof FeePlanListSchema>;

// --- Exemptions and payers -----------------------------------------------------------------

export const CreateFeeExemptionSchema = z
  .object({
    personId: z.uuid(),
    planId: z.uuid(),
    /** The period's first day; null: every period of the plan. */
    periodStart: isoDate.nullable().default(null),
    /** Shown only to those who manage fees (it can be sensitive). */
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .openapi("CreateFeeExemptionRequest");
export type CreateFeeExemptionInput = z.input<typeof CreateFeeExemptionSchema>;

export const FeeExemptionSchema = z
  .object({
    id: z.uuid(),
    planId: z.uuid(),
    person: PersonSummarySchema,
    periodStart: isoDate.nullable(),
    reason: z.string(),
    by: PersonSummarySchema.nullable(),
    createdAt: time,
  })
  .openapi("FeeExemption");
export type FeeExemption = z.infer<typeof FeeExemptionSchema>;

export const FeeExemptionListSchema = z
  .object({ items: z.array(FeeExemptionSchema), nextCursor: z.uuid().nullable() })
  .openapi("FeeExemptionList");
export type FeeExemptionList = z.infer<typeof FeeExemptionListSchema>;

/** Who pays a child's fees: one of their guardians who acts for them (decision 1). */
export const SetFeePayerSchema = z
  .object({ payerPersonId: z.uuid() })
  .strict()
  .openapi("SetFeePayerRequest");
export type SetFeePayerInput = z.input<typeof SetFeePayerSchema>;

export const FeePayerSchema = z
  .object({
    person: PersonSummarySchema,
    /** Null: nobody can pay (no guardian who acts for them). */
    payer: PersonSummarySchema.nullable(),
    /** Chosen by the family (or the treasurer), not the default. */
    chosen: z.boolean(),
    /** The guardians who could pay instead. */
    candidates: z.array(PersonSummarySchema),
  })
  .openapi("FeePayer");
export type FeePayer = z.infer<typeof FeePayerSchema>;

// --- Settings ------------------------------------------------------------------------------

export const FeeSettingsInputSchema = z
  .object({
    /** The account invoices are paid into (checked by the country pack). */
    bankAccount: z
      .object({ kind: z.enum(FEE_BANK_ACCOUNT_KINDS), number: z.string().trim().min(1).max(40) })
      .strict()
      .nullable(),
    /** A reminder fee, off by default and capped by the pack (decision 5). */
    reminderFeeMinor: z.number().int().min(1).max(100_000).nullable(),
    /** The club's fee terms (stated before a reminder fee may be charged). */
    terms: z.string().trim().max(4000).nullable(),
    /** Leaders with group.fees.read see whether their players' fees are paid (off by default). */
    leaderView: z.boolean().default(false),
    /** Reminder steps: days after the due date (null: the country pack's). */
    reminderDays: z
      .array(z.number().int().min(1).max(120))
      .min(1)
      .max(FEE_REMINDER_STEPS_MAX)
      .refine((d) => d.every((v, i) => i === 0 || v > d[i - 1]!), "increasing")
      .nullable()
      .default(null),
    /** A friendly notice this many days before the due date (null: none). */
    dueNoticeDays: z.number().int().min(1).max(30).nullable().default(FEE_DUE_NOTICE_DAYS),
  })
  .strict()
  .openapi("FeeSettingsRequest");
export type FeeSettingsInput = z.input<typeof FeeSettingsInputSchema>;

export const FeeSettingsSchema = z
  .object({
    /** The pack lets the club invoice (it has invoicing rules). */
    available: z.boolean(),
    currency,
    bankAccount: z
      .object({
        kind: z.enum(FEE_BANK_ACCOUNT_KINDS),
        /** The number as the pack writes it (e.g. 1234-5678). */
        display: z.string(),
      })
      .nullable(),
    bankAccountKinds: z.array(z.enum(FEE_BANK_ACCOUNT_KINDS)),
    reminderFeeMinor: z.number().int().nullable(),
    maxReminderFeeMinor: z.number().int().nullable(),
    terms: z.string().nullable(),
    leaderView: z.boolean(),
    /** The club's reminder steps, or null for the pack's. */
    reminderDays: z.array(z.number().int()).nullable(),
    /** The steps in force (the club's or the pack's). */
    reminderSteps: z.array(z.number().int()),
    dueNoticeDays: z.number().int().nullable(),
    referenceKind: z.enum(["ocr", "kid"]).nullable(),
    defaultDueDays: z.number().int().nullable(),
  })
  .openapi("FeeSettings");
export type FeeSettings = z.infer<typeof FeeSettingsSchema>;

// --- Runs ----------------------------------------------------------------------------------

export const FeeInvoiceRunInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    planIds: z.array(z.uuid()).min(1).max(50),
    /** The periods of the plans are those that contain this date. */
    onDate: isoDate,
    grouping: z.enum(FEE_INVOICE_GROUPINGS).default("per_payer"),
    /** The invoice date; today when left out. */
    issueDate: isoDate.optional(),
    /** False (the default): a preview, nothing is written. */
    confirm: z.boolean().default(false),
  })
  .strict()
  .openapi("FeeInvoiceRunRequest");
export type FeeInvoiceRunInput = z.input<typeof FeeInvoiceRunInputSchema>;

export const FeeInvoiceLineDraftSchema = z
  .object({
    person: PersonSummarySchema,
    planId: z.uuid(),
    description: z.string(),
    periodStart: isoDate,
    periodEnd: isoDate,
    /** 1-based instalment of the period, and how many there are. */
    instalment: z.number().int(),
    instalments: z.number().int(),
    /** The fee before discounts, the discounts, and what is charged. */
    baseMinor: z.number().int(),
    discountMinor: z.number().int(),
    amountMinor: z.number().int(),
    discounts: z.array(z.enum(FEE_DISCOUNT_KINDS)),
  })
  .openapi("FeeInvoiceLineDraft");
export type FeeInvoiceLineDraft = z.infer<typeof FeeInvoiceLineDraftSchema>;

export const FeeInvoiceRunPreviewSchema = z
  .object({
    /** Set when confirmed: the run that was written. */
    runId: z.uuid().nullable(),
    currency,
    invoiceCount: z.number().int(),
    lineCount: z.number().int(),
    totalMinor: z.number().int(),
    /** Deducted from the payers' credits on these invoices. */
    creditMinor: z.number().int(),
    /** Lines already invoiced (a re-run only adds what is missing). */
    alreadyInvoiced: z.number().int(),
    /** Lines left out by an exemption. */
    exempted: z.number().int(),
    /** At most FEE_INVOICE_RUN_PREVIEW_MAX invoices; `truncated` when there are more. */
    invoices: z.array(
      z.object({
        payer: PersonSummarySchema,
        dueDate: isoDate,
        totalMinor: z.number().int(),
        /** Deducted from the payer's credit; the rest is what they pay. */
        creditMinor: z.number().int(),
        lines: z.array(FeeInvoiceLineDraftSchema),
      }),
    ),
    truncated: z.boolean(),
    /** People with a fee but nobody to pay it (a child without a guardian who acts for them). */
    withoutPayer: z.array(z.object({ person: PersonSummarySchema, planId: z.uuid() })),
  })
  .openapi("FeeInvoiceRunPreview");
export type FeeInvoiceRunPreview = z.infer<typeof FeeInvoiceRunPreviewSchema>;

export const FeeInvoiceRunSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    planIds: z.array(z.uuid()),
    onDate: isoDate,
    grouping: z.enum(FEE_INVOICE_GROUPINGS),
    invoiceCount: z.number().int(),
    totalMinor: z.number().int(),
    currency,
    by: PersonSummarySchema.nullable(),
    createdAt: time,
    /** The invoice date. */
    issueDate: isoDate,
    status: z.enum(FEE_INVOICE_RUN_STATUSES),
    /** Invoices written so far, of `invoiceCount`. */
    progress: z.number().int(),
    /**
     * Why a run failed (a problem code), or `fee_run_changed`: the fees or
     * the members had changed since the preview, so it was made again.
     */
    errorCode: z.string().nullable(),
    /** Failed while it was being sent: confirming it again goes on where it stopped. */
    resumable: z.boolean(),
    /** Lines already invoiced (a run only adds what is missing). */
    alreadyInvoiced: z.number().int(),
    /** Lines left out by an exemption. */
    exempted: z.number().int(),
  })
  .openapi("FeeInvoiceRun");
export type FeeInvoiceRun = z.infer<typeof FeeInvoiceRunSchema>;

export const FeeInvoiceRunListSchema = z
  .object({ items: z.array(FeeInvoiceRunSchema), nextCursor: z.uuid().nullable() })
  .openapi("FeeInvoiceRunList");
export type FeeInvoiceRunList = z.infer<typeof FeeInvoiceRunListSchema>;

/** Runs sent (the default), or those being computed, waiting to be confirmed or under way. */
export const FeeInvoiceRunsQuerySchema = PageQuerySchema.extend({
  state: z.enum(["sent", "open"]).default("sent"),
});
export type FeeInvoiceRunsQuery = z.infer<typeof FeeInvoiceRunsQuerySchema>;

/** A run computed by the server's job; nothing is sent until it is confirmed. */
export const CreateFeeInvoiceRunSchema = FeeInvoiceRunInputSchema.omit({ confirm: true }).openapi(
  "CreateFeeInvoiceRun",
);
export type CreateFeeInvoiceRunInput = z.input<typeof CreateFeeInvoiceRunSchema>;

/** The invoices of an unconfirmed run, or the people nobody can pay for. */
export const FeeRunDraftsQuerySchema = PageQuerySchema.extend({
  kind: z.enum(["invoices", "without_payer"]).default("invoices"),
});
export type FeeRunDraftsQuery = z.infer<typeof FeeRunDraftsQuerySchema>;

export const FeeRunDraftPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        /** Null: nobody can pay, or a payer the caller may not see. */
        payer: PersonSummarySchema.nullable(),
        dueDate: isoDate.nullable(),
        totalMinor: z.number().int(),
        /** Deducted from the payer's credit, as it was when the run was computed. */
        creditMinor: z.number().int(),
        lines: z.array(
          FeeInvoiceLineDraftSchema.extend({
            /** Null: someone the caller may not see. */
            person: PersonSummarySchema.nullable(),
            /** Null when nobody can pay: no amounts are computed. */
            periodStart: isoDate.nullable(),
            periodEnd: isoDate.nullable(),
          }),
        ),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("FeeRunDraftPage");
export type FeeRunDraftPage = z.infer<typeof FeeRunDraftPageSchema>;

/** The longest period of one fee export: two years. */
export const FEE_EXPORT_MAX_DAYS = 731;

export const FeeExportQuerySchema = z
  .object({ from: isoDate, to: isoDate, kind: z.enum(FEE_EXPORT_KINDS) })
  .refine((q) => q.from <= q.to, { message: "from after to", path: ["to"] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < FEE_EXPORT_MAX_DAYS, {
    message: "period too long",
    path: ["to"],
  });
export type FeeExportQuery = z.infer<typeof FeeExportQuerySchema>;

// --- Invoices ------------------------------------------------------------------------------

export const FeeInvoiceLineSchema = z
  .object({
    id: z.uuid(),
    person: PersonSummarySchema,
    planId: z.uuid().nullable(),
    description: z.string(),
    periodStart: isoDate.nullable(),
    periodEnd: isoDate.nullable(),
    baseMinor: z.number().int(),
    discountMinor: z.number().int(),
    amountMinor: z.number().int(),
    discounts: z.array(z.enum(FEE_DISCOUNT_KINDS)),
    vatCode: z.string(),
    /** VAT included in the amount (0 when exempt). */
    vatMinor: z.number().int(),
    /** What credit notes have taken off this line. */
    creditedMinor: z.number().int(),
  })
  .openapi("FeeInvoiceLine");
export type FeeInvoiceLine = z.infer<typeof FeeInvoiceLineSchema>;

export const FeeInvoicePaymentSchema = z
  .object({
    id: z.uuid(),
    amountMinor: z.number().int(),
    paidOn: isoDate,
    source: z.enum(FEE_INVOICE_PAYMENT_SOURCES),
    /** The P3.6 payment when paid through a provider. */
    paymentId: z.uuid().nullable(),
    /** `credit`, used here: the number of the invoice the credit comes from. */
    creditInvoiceNumber: z.number().int().nullable(),
    by: PersonSummarySchema.nullable(),
    createdAt: time,
  })
  .openapi("FeeInvoicePayment");
export type FeeInvoicePayment = z.infer<typeof FeeInvoicePaymentSchema>;

export const FeeInvoiceReminderSchema = z
  .object({
    id: z.uuid(),
    step: z.number().int(),
    sentOn: isoDate,
    /** The new last day to pay. */
    dueDate: isoDate,
    balanceMinor: z.number().int(),
    feeMinor: z.number().int(),
    pdfAvailable: z.boolean(),
  })
  .openapi("FeeInvoiceReminder");
export type FeeInvoiceReminder = z.infer<typeof FeeInvoiceReminderSchema>;

const invoiceFields = {
  id: z.uuid(),
  clubId: z.uuid(),
  clubName: z.string(),
  kind: z.enum(FEE_INVOICE_KINDS),
  number: z.number().int(),
  status: z.enum(FEE_INVOICE_STATUSES),
  payer: PersonSummarySchema,
  /** The people the lines are for (the payer's family). */
  people: z.array(PersonSummarySchema),
  issueDate: isoDate,
  dueDate: isoDate,
  /** The payment reference (OCR, KID); null on a credit note. */
  reference: z.string().nullable(),
  currency,
  /** Negative on a credit note. */
  totalMinor: z.number().int(),
  paidMinor: z.number().int(),
  creditedMinor: z.number().int(),
  /** A charged reminder fee still owed (part of the balance). */
  reminderFeeMinor: z.number().int(),
  /** What is left to pay (negative: paid too much). */
  balanceMinor: z.number().int(),
  overdue: z.boolean(),
  /** The P3.6 request to pay it with (Swish, …); null when not payable that way. */
  paymentRequestId: z.uuid().nullable(),
  createdAt: time,
};

export const FeeInvoiceSummarySchema = z.object(invoiceFields).openapi("FeeInvoiceSummary");
export type FeeInvoiceSummary = z.infer<typeof FeeInvoiceSummarySchema>;

export const FeeInvoiceSchema = z
  .object({
    ...invoiceFields,
    lines: z.array(FeeInvoiceLineSchema),
    payments: z.array(FeeInvoicePaymentSchema),
    /** The invoice a credit note credits; the credit notes of an invoice. */
    credits: z.object({ id: z.uuid(), number: z.number().int() }).nullable(),
    creditNotes: z.array(z.object({ id: z.uuid(), number: z.number().int() })),
    /** Why it was credited (a credit note). */
    reason: z.string().nullable(),
    bankAccount: z.object({ kind: z.enum(FEE_BANK_ACCOUNT_KINDS), display: z.string() }).nullable(),
    organisationNumber: z.string().nullable(),
    runId: z.uuid().nullable(),
    /** The voucher it was posted on, for those who keep the books. */
    voucherId: z.uuid().nullable(),
    reminders: z.array(FeeInvoiceReminderSchema),
    /** The PDF is ready (GET …/pdf gives a link). */
    pdfAvailable: z.boolean(),
  })
  .openapi("FeeInvoice");
export type FeeInvoice = z.infer<typeof FeeInvoiceSchema>;

/** What a club owes a payer (P3.9, #31): deducted from their next invoice, or refunded. */
export const MyFeeCreditSchema = z
  .object({
    clubId: z.uuid(),
    clubName: z.string(),
    payer: PersonSummarySchema,
    amountMinor: z.number().int(),
    currency,
  })
  .openapi("MyFeeCredit");

/** "Avgifter och betalningar": the invoices, and on the first page the credits. */
export const MyFeesSchema = z
  .object({
    items: z.array(FeeInvoiceSummarySchema),
    nextCursor: z.uuid().nullable(),
    credits: z.array(MyFeeCreditSchema),
  })
  .openapi("MyFees");
export type MyFees = z.infer<typeof MyFeesSchema>;

/** Where a kept credit comes from. The enum may grow (ADR 0029). */
export const FEE_CREDIT_SOURCES = ["credit_note", "overpayment"] as const;
export type FeeCreditSource = (typeof FEE_CREDIT_SOURCES)[number];

export const FeeCreditSchema = z
  .object({
    id: z.uuid(),
    /** None: hidden (protected identity). */
    payer: PersonSummarySchema.nullable(),
    source: z.enum(FEE_CREDIT_SOURCES),
    amountMinor: z.number().int(),
    /** What is left: neither used nor refunded. */
    remainingMinor: z.number().int(),
    currency,
    invoiceId: z.uuid(),
    invoiceNumber: z.number().int(),
    /** The payer pays for nobody in the club any more: refund it. */
    payerLeft: z.boolean(),
    createdAt: time,
  })
  .openapi("FeeCredit");
export type FeeCredit = z.infer<typeof FeeCreditSchema>;

export const FeeCreditPageSchema = z
  .object({ items: z.array(FeeCreditSchema), nextCursor: z.uuid().nullable() })
  .openapi("FeeCreditPage");
export type FeeCreditPage = z.infer<typeof FeeCreditPageSchema>;

/** What is left of a credit was paid out to the payer. */
export const RefundFeeCreditSchema = z
  .object({ refundedOn: isoDate })
  .strict()
  .openapi("RefundFeeCreditRequest");
export type RefundFeeCreditInput = z.input<typeof RefundFeeCreditSchema>;

export const FeeInvoicePageSchema = z
  .object({ items: z.array(FeeInvoiceSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("FeeInvoicePage");
export type FeeInvoicePage = z.infer<typeof FeeInvoicePageSchema>;

export const ClubFeeInvoicesQuerySchema = z.object({
  status: z.enum(FEE_INVOICE_STATUSES).optional(),
  kind: z.enum(FEE_INVOICE_KINDS).optional(),
  overdue: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  payerPersonId: z.uuid().optional(),
  runId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ClubFeeInvoicesQuery = z.input<typeof ClubFeeInvoicesQuerySchema>;

export const MyFeesQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MyFeesQuery = z.infer<typeof MyFeesQuerySchema>;

export const RegisterFeeInvoicePaymentSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(100_000_000),
    paidOn: isoDate,
    /** What is paid too much is kept as a credit (the default); false: it waits for a refund. */
    keepAsCredit: z.boolean().default(true),
  })
  .strict()
  .openapi("RegisterFeeInvoicePaymentRequest");
export type RegisterFeeInvoicePaymentInput = z.input<typeof RegisterFeeInvoicePaymentSchema>;

/** A credit note for the whole invoice (no lines) or for parts of lines. */
export const CreateFeeCreditNoteSchema = z
  .object({
    reason: z.string().trim().min(1).max(200),
    /** What was already paid is kept for the payer's next invoice instead of refunded. */
    keepAsCredit: z.boolean().default(false),
    lines: z
      .array(
        z
          .object({
            lineId: z.uuid(),
            /** What to take off; the rest of the line when left out. */
            amountMinor: z.number().int().min(1).max(100_000_000).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500)
      .optional(),
  })
  .strict()
  .openapi("CreateFeeCreditNoteRequest");
export type CreateFeeCreditNoteInput = z.input<typeof CreateFeeCreditNoteSchema>;

// --- Reminders and documents -----------------------------------------------------------------

/**
 * Reminders of overdue invoices: a preview (send false) lists what would be
 * sent; the invoices left out are every invoice due for its next step.
 */
export const FeeReminderRunInputSchema = z
  .object({
    invoiceIds: z.array(z.uuid()).min(1).max(FEE_REMINDER_BATCH_MAX).optional(),
    send: z.boolean().default(false),
  })
  .strict()
  .openapi("FeeReminderRunRequest");
export type FeeReminderRunInput = z.input<typeof FeeReminderRunInputSchema>;

export const FeeReminderRunSchema = z
  .object({
    sent: z.boolean(),
    currency,
    items: z.array(
      z.object({
        invoiceId: z.uuid(),
        number: z.number().int(),
        payer: PersonSummarySchema,
        step: z.number().int(),
        balanceMinor: z.number().int(),
        feeMinor: z.number().int(),
        dueDate: isoDate,
        /** The reminder (null in a preview). */
        reminderId: z.uuid().nullable(),
      }),
    ),
    /** Due for a reminder but more than one batch: send again for the rest. */
    more: z.boolean(),
  })
  .openapi("FeeReminderRun");
export type FeeReminderRun = z.infer<typeof FeeReminderRunSchema>;

/** A short-lived link to a document (a PDF in the object storage). */
export const FeeDocumentLinkSchema = z
  .object({ url: z.url(), expiresAt: time })
  .openapi("FeeDocumentLink");
export type FeeDocumentLink = z.infer<typeof FeeDocumentLinkSchema>;

// --- Overviews -----------------------------------------------------------------------------

export const GroupFeesSchema = z
  .object({
    items: z.array(z.object({ person: PersonSummarySchema, state: z.enum(GROUP_FEE_STATES) })),
    /** Every participant, protected people the viewer may not see included. */
    counts: z.object({
      paid: z.number().int(),
      open: z.number().int(),
      overdue: z.number().int(),
      none: z.number().int(),
    }),
  })
  .openapi("GroupFees");
export type GroupFees = z.infer<typeof GroupFeesSchema>;

export const FeeSummaryQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type FeeSummaryQuery = z.infer<typeof FeeSummaryQuerySchema>;

export const FeeSummarySchema = z
  .object({
    currency,
    invoicedMinor: z.number().int(),
    creditedMinor: z.number().int(),
    paidMinor: z.number().int(),
    openMinor: z.number().int(),
    overdueMinor: z.number().int(),
    counts: z.object({
      open: z.number().int(),
      partlyPaid: z.number().int(),
      paid: z.number().int(),
      credited: z.number().int(),
      overdue: z.number().int(),
    }),
  })
  .openapi("FeeSummary");
export type FeeSummary = z.infer<typeof FeeSummarySchema>;
