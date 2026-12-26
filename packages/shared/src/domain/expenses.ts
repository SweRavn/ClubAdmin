// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims and attestation (P2.5 part B, ADR 0048 decisions 9–10): a
// driver turns their drives into a mileage claim at the rate the board
// decided; the claim is routed to the activity's creator if they may attest,
// otherwise to the group's attesters, then the club's; never one's own.
// Approved claims export to CSV. The `finance` feature. People appear only
// as PersonSummary from the presenter (ADR 0022).
//
// P3.9: purchase claims with receipts (for a group or the club), a person's
// payout account per club (masked everywhere but to them and in a batch's
// payment list), and paying claims in batches: a payment file (pain.001),
// by hand, or a plugin's payouts.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { AccountingObjectNameSchema } from "./accounting.ts";
import {
  CASH_DESK_RECEIPT_EXTENSIONS,
  CASH_DESK_RECEIPT_MAX_BYTES,
  ReceiptUploadKeySchema,
} from "./cash-desks.ts";

/** The enum may grow (ADR 0029). */
export const EXPENSE_CLAIM_KINDS = ["mileage", "purchase"] as const;
export type ExpenseClaimKind = (typeof EXPENSE_CLAIM_KINDS)[number];

export const EXPENSE_CLAIM_STATUSES = [
  "submitted",
  "approved",
  "rejected",
  "exported",
  "paid",
] as const;
export type ExpenseClaimStatus = (typeof EXPENSE_CLAIM_STATUSES)[number];

/** A claim has at most this many drives. */
export const EXPENSE_CLAIM_MAX_LINES = 100;
/** A purchase claim has at most this many lines and receipts. */
export const EXPENSE_PURCHASE_MAX_LINES = 20;
export const EXPENSE_CLAIM_MAX_RECEIPTS = 10;
/** The enum may grow (ADR 0029). */
export const EXPENSE_RECEIPT_STATUSES = ["attached", "explained", "not_needed"] as const;
export type ExpenseReceiptStatus = (typeof EXPENSE_RECEIPT_STATUSES)[number];
export const EXPENSE_LINE_KINDS = ["drive", "purchase"] as const;
export type ExpenseLineKind = (typeof EXPENSE_LINE_KINDS)[number];
/** The CSV export has at most this many claims (a narrower period otherwise). */
export const EXPENSE_EXPORT_MAX_ROWS = 5000;

export const CreateMileageClaimSchema = z
  .object({
    clubId: z.uuid(),
    /** The group the drives were for (each drive's activity is the group's). */
    groupId: z.uuid(),
    /** The caller's cars (carpool offers) of activities that have started. */
    offerIds: z.array(z.uuid()).min(1).max(EXPENSE_CLAIM_MAX_LINES),
  })
  .strict()
  .openapi("CreateMileageClaim");
export type CreateMileageClaimInput = z.infer<typeof CreateMileageClaimSchema>;

export const PurchaseLineSchema = z
  .object({
    /** The day it was bought (never in the future). */
    spentOn: z.iso.date(),
    description: z.string().trim().min(1).max(200),
    amountMinor: z.number().int().min(1).max(10_000_000),
    /** A cost category of the club (`ClaimableDrives.categories`). */
    categoryId: z.uuid(),
    /** VAT included in the amount, when the club accounts for VAT. */
    vatMinor: z.number().int().min(0).max(10_000_000).optional(),
  })
  .strict()
  .refine((l) => (l.vatMinor ?? 0) < l.amountMinor, {
    message: "more than the amount",
    path: ["vatMinor"],
  })
  .openapi("PurchaseLine");

/**
 * One claim of either kind: `mileage` (the default, `offerIds`) or
 * `purchase` (`lines` with receipts or an explanation; without `groupId`
 * it is for the club itself).
 */
export const CreateExpenseClaimSchema = z
  .object({
    kind: z.enum(EXPENSE_CLAIM_KINDS).default("mileage"),
    clubId: z.uuid(),
    groupId: z.uuid().nullish(),
    /** Mileage: as in CreateMileageClaim. */
    offerIds: z.array(z.uuid()).min(1).max(EXPENSE_CLAIM_MAX_LINES).optional(),
    /** Purchase. */
    lines: z.array(PurchaseLineSchema).min(1).max(EXPENSE_PURCHASE_MAX_LINES).optional(),
    /** Uploaded through the claims' receipt uploads. */
    receiptDocumentIds: z.array(z.uuid()).max(EXPENSE_CLAIM_MAX_RECEIPTS).optional(),
    /** An own voucher instead of a receipt: what was bought, why there is none. */
    explanation: z.string().trim().min(1).max(1000).nullish(),
    /** One of the club's active projects (`ClaimableDrives.projects`), if any. */
    projectId: z.uuid().nullish(),
    /** From the app: a repeat with the same key returns the claim already made. */
    idempotencyKey: z.uuid().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.kind === "mileage") {
      if (!v.groupId) issue("groupId", "a mileage claim is for a group");
      if (!v.offerIds) issue("offerIds", "a mileage claim needs drives");
      if (v.lines) issue("lines", "only for a purchase");
      if (v.receiptDocumentIds?.length) issue("receiptDocumentIds", "only for a purchase");
    } else {
      if (!v.lines) issue("lines", "a purchase claim needs a line");
      if (v.offerIds) issue("offerIds", "only for mileage");
      if (!v.receiptDocumentIds?.length && !v.explanation) {
        issue("receiptDocumentIds", "a receipt or an explanation");
      }
    }
  })
  .openapi("CreateExpenseClaim");
export type CreateExpenseClaimInput = z.input<typeof CreateExpenseClaimSchema>;

export const ExpenseClaimLineSchema = z
  .object({
    id: z.uuid(),
    /** `drive` (mileage) or `purchase`. */
    kind: z.enum(EXPENSE_LINE_KINDS),
    /** Purchases: the day, the cost category and the VAT included. */
    spentOn: z.iso.date().nullable(),
    categoryId: z.uuid().nullable(),
    categoryNames: z.object({ sv: z.string(), en: z.string(), nb: z.string() }).nullable(),
    vatMinor: z.number().int(),
    /** The drive it is for (none: the car pool was deleted since). */
    offerId: z.uuid().nullable(),
    description: z.string(),
    /** Kilometres (0 on a purchase line). */
    quantity: z.number(),
    /** Minor units per kilometre (0 on a purchase line). */
    unitAmountMinor: z.number().int(),
    amountMinor: z.number().int(),
  })
  .openapi("ExpenseClaimLine");

export const ExpenseClaimSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    clubName: z.string().optional(),
    kind: z.enum(EXPENSE_CLAIM_KINDS),
    /** None: hidden (protected identity) or no longer known. */
    claimant: PersonSummarySchema.nullable(),
    /** None: a claim for the club itself (P3.9). */
    groupId: z.uuid().nullable(),
    /** Empty for a claim for the club itself. */
    groupName: z.string(),
    activityId: z.uuid().nullable(),
    amountMinor: z.number().int(),
    currency: z.string(),
    status: z.enum(EXPENSE_CLAIM_STATUSES),
    /** Whom it was routed to (the activity's creator), if anyone. */
    routedTo: PersonSummarySchema.nullable(),
    decidedBy: PersonSummarySchema.nullable(),
    decidedAt: z.iso.datetime().nullable(),
    /** The attester's reason (a rejection always has one). */
    reason: z.string().nullable(),
    createdAt: z.iso.datetime(),
    lines: z.array(ExpenseClaimLineSchema),
    /** The caller may decide it now. */
    canDecide: z.boolean(),
    receiptStatus: z.enum(EXPENSE_RECEIPT_STATUSES),
    explanation: z.string().nullable(),
    /** Its receipts (documents; opened through the claim's download). */
    receipts: z.array(z.object({ documentId: z.uuid(), name: z.string(), ready: z.boolean() })),
    /** The group's cash desk bears (or will bear, once paid) the cost. */
    chargeCashDesk: z.boolean(),
    /**
     * For an attester's decision: the group has an active cash desk, and
     * whether to propose charging it (the claimant keeps or reads that desk).
     */
    cashDesk: z.object({ available: z.boolean(), suggested: z.boolean() }).nullable(),
    /** The payout batch it is in (UB-1, …), until paid. */
    payoutBatchId: z.uuid().nullable(),
    /** The day the bank paid (or it was paid by hand). */
    paidOn: z.iso.date().nullable(),
    /** The project it is booked on, if any. */
    project: AccountingObjectNameSchema.nullable(),
    /**
     * The cost centre chosen for it instead of its group's; none: the
     * group's. Only in the attesters' list.
     */
    costCentre: AccountingObjectNameSchema.nullable(),
    /** The caller may choose its project and cost centre now (until it is booked). */
    canSetAccounting: z.boolean(),
  })
  .openapi("ExpenseClaim");
export type ExpenseClaim = z.infer<typeof ExpenseClaimSchema>;

export const ExpenseClaimPageSchema = z
  .object({
    items: z.array(ExpenseClaimSchema),
    nextCursor: z.uuid().nullable(),
    /** In the attesters' list, when the club keeps its books here: what a claim may be booked on. */
    accounting: z
      .object({
        projects: z.array(AccountingObjectNameSchema),
        costCentres: z.array(AccountingObjectNameSchema),
      })
      .nullish(),
  })
  .openapi("ExpenseClaimPage");
export type ExpenseClaimPage = z.infer<typeof ExpenseClaimPageSchema>;

export const ExpenseClaimQuerySchema = z.object({
  /** Default: those waiting for a decision. */
  status: z.enum(EXPENSE_CLAIM_STATUSES).default("submitted"),
  /** Only claims of this project. */
  projectId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ExpenseClaimQuery = z.infer<typeof ExpenseClaimQuerySchema>;

export const MyExpenseClaimQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MyExpenseClaimQuery = z.infer<typeof MyExpenseClaimQuerySchema>;

export const ExpenseClaimParamsSchema = z.object({ clubId: z.uuid(), claimId: z.uuid() });

export const DecideExpenseClaimSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    /** Required to reject; told to the claimant. */
    reason: z.string().trim().min(1).max(500).nullish(),
    /** Charge the group's cash desk when the claim is paid (approvals only). */
    chargeCashDesk: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.decision === "approve" || Boolean(v.reason), {
    message: "a rejection needs a reason",
    path: ["reason"],
  })
  .openapi("DecideExpenseClaim");
export type DecideExpenseClaimInput = z.infer<typeof DecideExpenseClaimSchema>;

/** Changes what is named; null: no project, or the group's own cost centre. */
export const SetClaimAccountingSchema = z
  .object({ projectId: z.uuid().nullish(), costCentreId: z.uuid().nullish() })
  .strict()
  .refine((v) => v.projectId !== undefined || v.costCentreId !== undefined, {
    message: "a project or a cost centre",
  })
  .openapi("SetClaimAccounting");
export type SetClaimAccountingInput = z.infer<typeof SetClaimAccountingSchema>;

export const ExpenseExportQuerySchema = z.object({
  /** Claims decided in [from, to] (dates in the club's time zone). */
  from: z.iso.date(),
  to: z.iso.date(),
  /** Only claims of this project. */
  projectId: z.uuid().optional(),
});
export type ExpenseExportQuery = z.infer<typeof ExpenseExportQuerySchema>;

/** The drives the caller may still claim for, with the rate (P2.5). */
export const ClaimableDrivesSchema = z
  .object({
    clubId: z.uuid(),
    currency: z.string(),
    /** Minor units per km; none: reimbursement is off. */
    mileageRate: z.number().int().nullable(),
    /** The club's active cost categories, for purchase claims (P3.9). */
    categories: z.array(
      z.object({
        id: z.uuid(),
        names: z.object({ sv: z.string(), en: z.string(), nb: z.string() }),
      }),
    ),
    /** The club's active projects, by name; none when it keeps no books here. */
    projects: z.array(AccountingObjectNameSchema),
    drives: z.array(
      z.object({
        offerId: z.uuid(),
        activityId: z.uuid(),
        activityTitle: z.string(),
        startsAt: z.iso.datetime(),
        groupIds: z.array(z.uuid()),
        direction: z.enum(["out", "back"]),
        /** None: no distance yet (the driver or the place's). */
        distanceKm: z.number().nullable(),
      }),
    ),
  })
  .openapi("ClaimableDrives");
export type ClaimableDrives = z.infer<typeof ClaimableDrivesSchema>;

// --- Receipts (P3.9) -----------------------------------------------------------------------

export const StartExpenseReceiptUploadSchema = z
  .object({
    fileName: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine(
        (n) =>
          (CASH_DESK_RECEIPT_EXTENSIONS as readonly string[]).includes(
            n.slice(n.lastIndexOf(".") + 1).toLowerCase(),
          ),
        { message: "a JPEG, PNG or PDF" },
      ),
    size: z.number().int().min(1).max(CASH_DESK_RECEIPT_MAX_BYTES),
    /** A retry with the same key continues with the same document. */
    upload: ReceiptUploadKeySchema.optional(),
  })
  .strict()
  .openapi("StartExpenseReceiptUploadRequest");
export type StartExpenseReceiptUploadInput = z.input<typeof StartExpenseReceiptUploadSchema>;

export const ExpenseReceiptVersionParamsSchema = z.object({
  clubId: z.uuid(),
  documentId: z.uuid(),
  versionId: z.uuid(),
});
export const ExpenseClaimReceiptParamsSchema = ExpenseClaimParamsSchema.extend({
  documentId: z.uuid(),
});

// --- Payout accounts (P3.9) ----------------------------------------------------------------

/** The account kinds; the club's country pack says which apply. The enum may grow. */
export const PAYOUT_ACCOUNT_KINDS = [
  "se_account",
  "bankgiro",
  "plusgiro",
  "no_account",
  "iban",
] as const;
export type PayoutAccountKind = (typeof PAYOUT_ACCOUNT_KINDS)[number];

export const PayoutAccountParamsSchema = z.object({ clubId: z.uuid() });

export const PutPayoutAccountSchema = z
  .object({
    kind: z.enum(PAYOUT_ACCOUNT_KINDS),
    number: z.string().trim().min(2).max(50),
    /** The account holder's name as the bank should have it (it goes in the payment file). */
    holder: z.string().trim().min(1).max(70),
  })
  .strict()
  .openapi("PutPayoutAccountRequest");
export type PutPayoutAccountInput = z.input<typeof PutPayoutAccountSchema>;

/** An account as shown: the kind and the last characters ("•••• 1234"), never the number. */
export const MaskedPayoutAccountSchema = z
  .object({ kind: z.enum(PAYOUT_ACCOUNT_KINDS), lastDigits: z.string() })
  .openapi("MaskedPayoutAccount");

export const MyPayoutAccountSchema = z
  .object({
    clubId: z.uuid(),
    /** The kinds the club can pay to; empty: accounts are not used in its country. */
    kinds: z.array(z.enum(PAYOUT_ACCOUNT_KINDS)),
    /** None: no account yet. */
    account: MaskedPayoutAccountSchema.extend({
      holder: z.string(),
      changedAt: z.iso.datetime(),
    }).nullable(),
  })
  .openapi("MyPayoutAccount");
export type MyPayoutAccount = z.infer<typeof MyPayoutAccountSchema>;

// --- Paying (P3.9) -------------------------------------------------------------------------

/** The enum may grow (ADR 0029). */
export const PAYOUT_METHODS = ["bank_file", "manual", "swish"] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];
/** The enum may grow (ADR 0029). */
export const PAYOUT_BATCH_STATUSES = ["draft", "sent", "paid", "cancelled"] as const;
export type PayoutBatchStatus = (typeof PAYOUT_BATCH_STATUSES)[number];
/** The enum may grow (ADR 0029). */
export const PAYOUT_ITEM_STATUSES = ["pending", "paid", "failed", "cancelled"] as const;
export type PayoutItemStatus = (typeof PAYOUT_ITEM_STATUSES)[number];
/** A batch has at most this many claims. */
export const PAYOUT_BATCH_MAX_CLAIMS = 500;

/** The number of a batch as the bank and the members see it: UB-1, UB-2, … per club. */
export const payoutBatchLabel = (number: number): string => `UB-${number}`;

/**
 * What the treasurer should see before paying someone. `no_account`,
 * `no_phone` and `no_personal_id` stop the method that needs it;
 * `account_changed` (since the claim was approved) and `taxable` (a mileage
 * rate above the tax-free one) are warnings. The enum may grow.
 */
export const PAYOUT_NOTES = [
  "no_account",
  "no_phone",
  "no_personal_id",
  "account_changed",
  "taxable",
] as const;
export type PayoutNote = (typeof PAYOUT_NOTES)[number];

/** Marks one claim paid outside a batch (cash from the till, paid earlier). */
export const PayExpenseClaimSchema = z
  .object({
    paidOn: z.iso.date(),
    /** How it was paid (never an account number). */
    note: z.string().trim().min(1).max(200),
    /** The money came from the till (cash) instead of the bank account. */
    from: z.enum(["bank", "cash"]).default("bank"),
  })
  .strict()
  .openapi("PayExpenseClaimRequest");
export type PayExpenseClaimInput = z.input<typeof PayExpenseClaimSchema>;

export const PayoutBatchInputSchema = z
  .object({
    method: z.enum(PAYOUT_METHODS),
    /** The day the bank is asked to pay; today when left out. */
    payOn: z.iso.date().optional(),
    /** The claims to pay; none (a preview only): the first that match the filters. */
    claimIds: z.array(z.uuid()).min(1).max(PAYOUT_BATCH_MAX_CLAIMS).optional(),
    /** Filters of a preview without `claimIds`. */
    groupId: z.uuid().optional(),
    kind: z.enum(EXPENSE_CLAIM_KINDS).optional(),
    /** Decided before this date (the club's time zone). */
    decidedBefore: z.iso.date().optional(),
    /** False (the default): a preview, nothing is written. */
    confirm: z.boolean().default(false),
    /** Sent with the confirmation: a repeat returns the batch already made. */
    idempotencyKey: z.uuid().optional(),
  })
  .strict()
  .refine((v) => !v.confirm || v.claimIds !== undefined, {
    message: "a confirmation names its claims",
    path: ["claimIds"],
  })
  .openapi("PayoutBatchRequest");
export type PayoutBatchInput = z.input<typeof PayoutBatchInputSchema>;

export const PayoutBatchSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.number().int(),
    /** UB-1, UB-2, … */
    label: z.string(),
    method: z.enum(PAYOUT_METHODS),
    status: z.enum(PAYOUT_BATCH_STATUSES),
    payOn: z.iso.date(),
    currency: z.string(),
    totalMinor: z.number().int(),
    /** Payments: one per claimant. */
    paymentCount: z.number().int(),
    sentAt: z.iso.datetime().nullable(),
    paidOn: z.iso.date().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    voucherId: z.uuid().nullable(),
    createdBy: PersonSummarySchema.nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("PayoutBatchSummary");
export type PayoutBatchSummary = z.infer<typeof PayoutBatchSummarySchema>;

export const PayoutBatchPageSchema = z
  .object({ items: z.array(PayoutBatchSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("PayoutBatchPage");
export type PayoutBatchPage = z.infer<typeof PayoutBatchPageSchema>;

const payoutClaim = {
  claimId: z.uuid(),
  kind: z.enum(EXPENSE_CLAIM_KINDS),
  groupId: z.uuid().nullable(),
  groupName: z.string(),
  amountMinor: z.number().int(),
  decidedAt: z.iso.datetime(),
};

export const PayoutBatchPreviewSchema = z
  .object({
    /** The batch, once confirmed. */
    batch: PayoutBatchSummarySchema.nullable(),
    method: z.enum(PAYOUT_METHODS),
    payOn: z.iso.date(),
    currency: z.string(),
    totalMinor: z.number().int(),
    /** One payment per claimant. */
    payments: z.array(
      z.object({
        /** None: hidden (protected identity). */
        claimant: PersonSummarySchema.nullable(),
        amountMinor: z.number().int(),
        account: MaskedPayoutAccountSchema.nullable(),
        notes: z.array(z.enum(PAYOUT_NOTES)),
        claims: z.array(z.object(payoutClaim)),
      }),
    ),
    /** The caller's own claims, left out: another holder pays them. */
    ownClaims: z.number().int(),
    /** More claims match the filters than one batch holds. */
    more: z.boolean(),
  })
  .openapi("PayoutBatchPreview");
export type PayoutBatchPreview = z.infer<typeof PayoutBatchPreviewSchema>;

export const PayoutBatchSchema = PayoutBatchSummarySchema.extend({
  items: z.array(
    z.object({
      ...payoutClaim,
      id: z.uuid(),
      /** The same on one claimant's items: they are one payment. */
      payoutId: z.uuid(),
      claimant: PersonSummarySchema.nullable(),
      lastDigits: z.string().nullable(),
      status: z.enum(PAYOUT_ITEM_STATUSES),
      errorCode: z.string().nullable(),
      notes: z.array(z.enum(PAYOUT_NOTES)),
    }),
  ),
  /** The caller may pay it: a holder without a claim of their own in it. */
  canPay: z.boolean(),
}).openapi("PayoutBatch");
export type PayoutBatch = z.infer<typeof PayoutBatchSchema>;

export const PayoutBatchParamsSchema = z.object({ clubId: z.uuid(), batchId: z.uuid() });

/** The full accounts, for paying by hand in the internet bank: shown to the treasurer, each view audited. */
export const PayoutPaymentListSchema = z
  .object({
    batchId: z.uuid(),
    label: z.string(),
    payOn: z.iso.date(),
    currency: z.string(),
    totalMinor: z.number().int(),
    payments: z.array(
      z.object({
        payoutId: z.uuid(),
        claimant: PersonSummarySchema.nullable(),
        /** None: no account; agree with the person on how to pay. */
        account: z
          .object({
            kind: z.enum(PAYOUT_ACCOUNT_KINDS),
            number: z.string(),
            holder: z.string(),
          })
          .nullable(),
        amountMinor: z.number().int(),
        /** The text to the payee (UB-1). */
        reference: z.string(),
      }),
    ),
  })
  .openapi("PayoutPaymentList");
export type PayoutPaymentList = z.infer<typeof PayoutPaymentListSchema>;

export const PayPayoutBatchSchema = z
  .object({
    /** The day the bank paid. */
    paidOn: z.iso.date(),
  })
  .strict()
  .openapi("PayPayoutBatchRequest");
export type PayPayoutBatchInput = z.input<typeof PayPayoutBatchSchema>;

export const CancelPayoutBatchSchema = z
  .object({ reason: z.string().trim().min(1).max(200).nullish() })
  .strict()
  .openapi("CancelPayoutBatchRequest");
export type CancelPayoutBatchInput = z.input<typeof CancelPayoutBatchSchema>;
