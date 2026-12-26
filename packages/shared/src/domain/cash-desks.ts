// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8, lagkassa): a group's money, kept in the club's
// name and books. A desk keeps its own ledger of entries with a running
// balance (a column, changed under the desk's row lock); entries are never
// edited or deleted, a mistake is reversed. Contributions (lagbidrag) are
// P3.6 payment requests (purpose `cash_desk_contribution`), one per
// person. Receipts are documents in the desk's receipt folder (ADR 0049).
// Amounts are integer minor units; people appear only as PersonSummary
// from the presenter (ADR 0022), never by name in entries or exports.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { AccountingObjectNameSchema } from "./accounting.ts";

/** Where the desk's money is (decision 3). The enum may grow (ADR 0029). */
export const CASH_DESK_HOLDINGS = ["club_account", "own_account", "cash"] as const;
export type CashDeskHolding = (typeof CASH_DESK_HOLDINGS)[number];

/** The enum may grow (ADR 0029). */
export const CASH_DESK_STATUSES = ["active", "closed"] as const;
export type CashDeskStatus = (typeof CASH_DESK_STATUSES)[number];

/**
 * An entry's kind (decision 4): money in or out recorded by a keeper, a
 * contribution paid through P3.6, a transfer (always in pairs), the
 * opening balance, or the reversal of another entry. The enum may grow.
 */
export const CASH_DESK_ENTRY_KINDS = [
  "deposit",
  "cost",
  "contribution",
  "transfer_in",
  "transfer_out",
  "opening",
  "reversal",
] as const;
export type CashDeskEntryKind = (typeof CASH_DESK_ENTRY_KINDS)[number];

/**
 * A receipt attached, an own voucher written instead (explained), none
 * needed (money in, contributions, transfers), or still missing (a cost
 * whose photo is on its way). The enum may grow (ADR 0029).
 */
export const CASH_DESK_RECEIPT_STATUSES = [
  "attached",
  "explained",
  "not_needed",
  "missing",
] as const;
export type CashDeskReceiptStatus = (typeof CASH_DESK_RECEIPT_STATUSES)[number];

/** The enum may grow (ADR 0029). */
export const CASH_DESK_CATEGORY_KINDS = ["income", "cost"] as const;
export type CashDeskCategoryKind = (typeof CASH_DESK_CATEGORY_KINDS)[number];

/** The enum may grow (ADR 0029). */
export const CASH_DESK_CONTRIBUTION_STATUSES = ["open", "closed", "cancelled"] as const;
export type CashDeskContributionStatus = (typeof CASH_DESK_CONTRIBUTION_STATUSES)[number];

/** The enum may grow (ADR 0029). */
export const CASH_DESK_SHARE_STATUSES = ["open", "paid", "cancelled", "refunded"] as const;
export type CashDeskShareStatus = (typeof CASH_DESK_SHARE_STATUSES)[number];

/** Receipts per entry. */
export const CASH_DESK_RECEIPTS_MAX = 5;
/** A contribution asks at most this many people. */
export const CASH_DESK_CONTRIBUTION_MAX_PEOPLE = 500;
/** The receipt file types (the app sends JPEG, the web JPEG, PNG or PDF). */
export const CASH_DESK_RECEIPT_EXTENSIONS = ["jpg", "jpeg", "png", "pdf"] as const;
/** A receipt's largest size (the app shrinks photos to at most 2048 px). */
export const CASH_DESK_RECEIPT_MAX_BYTES = 15 * 1024 * 1024;

/** The number keepers write on a receipt: L-1, L-2, … per desk. */
export const cashDeskEntryLabel = (number: number): string => `L-${number}`;

const time = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = z.number().int().min(1).max(100_000_000);
const accountNumber = z.string().regex(/^[0-9]{1,10}$/);
const names = z
  .object({
    sv: z.string().trim().min(1).max(60),
    en: z.string().trim().min(1).max(60),
    nb: z.string().trim().min(1).max(60),
  })
  .strict();

// --- Desks ---------------------------------------------------------------------------------

export const CreateCashDeskSchema = z
  .object({
    groupId: z.uuid(),
    /** Defaults to the group's name. */
    name: z.string().trim().min(1).max(100).optional(),
    holding: z.enum(CASH_DESK_HOLDINGS),
    /** The asset account in the chart (own account or till); none: the role's (bank, cash). */
    assetAccountNumber: accountNumber.nullable().optional(),
    /** The starting balance (an `opening` entry), on `openingDate` (default today). */
    openingBalanceMinor: z.number().int().min(-100_000_000).max(100_000_000).optional(),
    openingDate: isoDate.optional(),
    /** The families see the balance and the totals per category (question 5). */
    sharesSummary: z.boolean().optional(),
  })
  .strict()
  .openapi("CreateCashDeskRequest");
export type CreateCashDeskInput = z.input<typeof CreateCashDeskSchema>;

export const UpdateCashDeskSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    holding: z.enum(CASH_DESK_HOLDINGS).optional(),
    assetAccountNumber: accountNumber.nullable().optional(),
    sharesSummary: z.boolean().optional(),
    /** Closing needs a zero balance and nothing held or open (decision 11). */
    status: z.literal("closed").optional(),
  })
  .strict()
  .openapi("UpdateCashDeskRequest");
export type UpdateCashDeskInput = z.input<typeof UpdateCashDeskSchema>;

export const CashDeskSchema = z
  .object({
    id: z.uuid(),
    groupId: z.uuid(),
    groupName: z.string(),
    name: z.string(),
    status: z.enum(CASH_DESK_STATUSES),
    holding: z.enum(CASH_DESK_HOLDINGS),
    assetAccountNumber: z.string().nullable(),
    currency,
    balanceMinor: z.number().int(),
    /** Contributions in the club's account not yet moved to the desk's (own account or till). */
    heldMinor: z.number().int(),
    /** What the desk owes the club for claims paid from the club's account (own account or till). */
    owedMinor: z.number().int(),
    sharesSummary: z.boolean(),
    reconciledThrough: isoDate.nullable(),
    closedAt: time.nullable(),
    createdAt: time,
  })
  .openapi("CashDesk");
export type CashDesk = z.infer<typeof CashDeskSchema>;

/** A period's income and costs (`from`/`to` default: the group's season, else the year). */
export const CashDeskPeriodQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from after to", path: ["to"] });
export type CashDeskPeriodQuery = z.infer<typeof CashDeskPeriodQuerySchema>;

const PeriodSchema = z.object({ from: isoDate, to: isoDate }).openapi("CashDeskPeriod");

export const CashDeskOverviewQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type CashDeskOverviewQuery = z.infer<typeof CashDeskOverviewQuerySchema>;

export const CashDeskOverviewRowSchema = z
  .object({
    desk: CashDeskSchema,
    incomeMinor: z.number().int(),
    costsMinor: z.number().int(),
    /** Costs without a receipt or an explanation. */
    missingReceipts: z.number().int(),
    lastReconciliation: z
      .object({ throughDate: isoDate, differenceMinor: z.number().int() })
      .nullable(),
  })
  .openapi("CashDeskOverviewRow");

export const CashDeskOverviewSchema = z
  .object({
    period: PeriodSchema,
    items: z.array(CashDeskOverviewRowSchema),
    nextCursor: z.uuid().nullable(),
    /** Every desk of the club (not only the page), per currency. */
    totals: z.array(
      z.object({
        currency,
        balanceMinor: z.number().int(),
        heldMinor: z.number().int(),
        desks: z.number().int(),
      }),
    ),
  })
  .openapi("CashDeskOverview");
export type CashDeskOverview = z.infer<typeof CashDeskOverviewSchema>;

// --- Categories ----------------------------------------------------------------------------

export const CashDeskCategorySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(CASH_DESK_CATEGORY_KINDS),
    names,
    accountNumber: z.string().nullable(),
    postingRole: z.string().nullable(),
    vatCode: z.string(),
    active: z.boolean(),
    sortOrder: z.number().int(),
    /** The country pack's default it was seeded from. */
    packKey: z.string().nullable(),
  })
  .openapi("CashDeskCategory");
export type CashDeskCategory = z.infer<typeof CashDeskCategorySchema>;

export const CashDeskCategoryListSchema = z
  .object({ items: z.array(CashDeskCategorySchema) })
  .openapi("CashDeskCategoryList");
export type CashDeskCategoryList = z.infer<typeof CashDeskCategoryListSchema>;

export const CreateCashDeskCategorySchema = z
  .object({
    kind: z.enum(CASH_DESK_CATEGORY_KINDS),
    names,
    /** An account of the chart, or none: the kind's posting role. */
    accountNumber: accountNumber.nullable().optional(),
    /** Defaults to the pack's exempt code. */
    vatCode: z.string().max(40).optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .openapi("CreateCashDeskCategoryRequest");
export type CreateCashDeskCategoryInput = z.input<typeof CreateCashDeskCategorySchema>;

export const UpdateCashDeskCategorySchema = z
  .object({
    names: names.optional(),
    accountNumber: accountNumber.nullable().optional(),
    vatCode: z.string().max(40).optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .openapi("UpdateCashDeskCategoryRequest");
export type UpdateCashDeskCategoryInput = z.input<typeof UpdateCashDeskCategorySchema>;

// --- The group's desk ----------------------------------------------------------------------

export const CashDeskCategoryTotalSchema = z
  .object({
    categoryId: z.uuid().nullable(),
    kind: z.enum(CASH_DESK_CATEGORY_KINDS),
    names: names.nullable(),
    totalMinor: z.number().int(),
  })
  .openapi("CashDeskCategoryTotal");

export const CashDeskContributionSummarySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    amountMinor: z.number().int(),
    currency,
    dueDate: isoDate,
    status: z.enum(CASH_DESK_CONTRIBUTION_STATUSES),
    shares: z.number().int(),
    paid: z.number().int(),
    cancelled: z.number().int(),
    open: z.number().int(),
    lastRemindedOn: isoDate.nullable(),
    createdAt: time,
  })
  .openapi("CashDeskContributionSummary");
export type CashDeskContributionSummary = z.infer<typeof CashDeskContributionSummarySchema>;

export const GroupCashDeskSchema = z
  .object({
    desk: CashDeskSchema,
    period: PeriodSchema,
    totals: z.array(CashDeskCategoryTotalSchema),
    openContributions: z.array(CashDeskContributionSummarySchema),
    /** The active categories keepers choose from. */
    categories: z.array(CashDeskCategorySchema),
    /** The club's active projects, by name; none when it keeps no books here. */
    projects: z.array(AccountingObjectNameSchema),
    lastReconciliation: z
      .object({ throughDate: isoDate, differenceMinor: z.number().int() })
      .nullable(),
    /** What the caller may do (the app hides the rest). */
    canManage: z.boolean(),
  })
  .openapi("GroupCashDesk");
export type GroupCashDesk = z.infer<typeof GroupCashDeskSchema>;

/** The families' view (question 5): no names, no receipts, no per-person lines. */
export const CashDeskFamilySummarySchema = z
  .object({
    deskId: z.uuid(),
    name: z.string(),
    currency,
    balanceMinor: z.number().int(),
    period: PeriodSchema,
    totals: z.array(CashDeskCategoryTotalSchema),
  })
  .openapi("CashDeskFamilySummary");
export type CashDeskFamilySummary = z.infer<typeof CashDeskFamilySummarySchema>;

// --- Entries -------------------------------------------------------------------------------

export const CashDeskEntriesQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  kind: z.enum(CASH_DESK_ENTRY_KINDS).optional(),
  categoryId: z.uuid().optional(),
  /** Only costs without a receipt or an explanation. */
  missingReceipt: z.enum(["true", "false"]).optional(),
  /** Only this entry (a voucher's link to it, P3.9). */
  entryId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type CashDeskEntriesQuery = z.infer<typeof CashDeskEntriesQuerySchema>;

export const CreateCashDeskEntrySchema = z
  .object({
    kind: z.enum(["deposit", "cost"]),
    date: isoDate,
    /** Positive: the kind gives the direction. */
    amountMinor: amount,
    categoryId: z.uuid(),
    text: z.string().trim().min(1).max(200),
    /** An outside party (a shop, a cup organiser), never a member's name. */
    payee: z.string().trim().min(1).max(100).nullable().optional(),
    /** Receipts uploaded through the desk's receipt uploads. */
    receiptDocumentIds: z.array(z.uuid()).max(CASH_DESK_RECEIPTS_MAX).optional(),
    /** An own voucher instead of a receipt: what was bought, why there is none. */
    explanation: z.string().trim().min(1).max(1000).nullable().optional(),
    /** One of the club's active projects (`GroupCashDesk.projects`), if any. */
    projectId: z.uuid().nullable().optional(),
    /** From the app: a repeat with the same key returns the first entry. */
    idempotencyKey: z.uuid().optional(),
  })
  .strict()
  .openapi("CreateCashDeskEntryRequest");
export type CreateCashDeskEntryInput = z.input<typeof CreateCashDeskEntrySchema>;

export const ReverseCashDeskEntrySchema = z
  .object({ reason: z.string().trim().min(1).max(200) })
  .strict()
  .openapi("ReverseCashDeskEntryRequest");
export type ReverseCashDeskEntryInput = z.input<typeof ReverseCashDeskEntrySchema>;

export const AttachCashDeskReceiptsSchema = z
  .object({
    documentIds: z.array(z.uuid()).max(CASH_DESK_RECEIPTS_MAX).optional(),
    /** An own voucher instead (a cost whose receipt is lost). */
    explanation: z.string().trim().min(1).max(1000).optional(),
  })
  .strict()
  .refine((b) => (b.documentIds?.length ?? 0) > 0 || b.explanation !== undefined, {
    message: "a receipt or an explanation",
  })
  .openapi("AttachCashDeskReceiptsRequest");
export type AttachCashDeskReceiptsInput = z.input<typeof AttachCashDeskReceiptsSchema>;

export const CashDeskReceiptSchema = z
  .object({
    documentId: z.uuid(),
    name: z.string(),
    /** Scanned and readable. */
    ready: z.boolean(),
  })
  .openapi("CashDeskReceipt");

export const CashDeskEntrySchema = z
  .object({
    id: z.uuid(),
    deskId: z.uuid(),
    number: z.number().int(),
    /** L-1, L-2, …: written on the receipt. */
    label: z.string(),
    date: isoDate,
    kind: z.enum(CASH_DESK_ENTRY_KINDS),
    /** Signed: money in positive, out negative. */
    amountMinor: z.number().int(),
    currency,
    categoryId: z.uuid().nullable(),
    text: z.string(),
    payee: z.string().nullable(),
    /** A contribution's payer side: the person it was for (through the presenter; null when hidden). */
    person: PersonSummarySchema.nullable(),
    contributionId: z.uuid().nullable(),
    /** An expense claim charged to the desk, or a duty bought out (P3.9). */
    claimId: z.uuid().nullable(),
    buyoutId: z.uuid().nullable(),
    receiptStatus: z.enum(CASH_DESK_RECEIPT_STATUSES),
    explanation: z.string().nullable(),
    receipts: z.array(CashDeskReceiptSchema),
    voucherId: z.uuid().nullable(),
    /** The project it is booked on, if any (a claim's: the claim's). */
    project: AccountingObjectNameSchema.nullable(),
    reversesEntryId: z.uuid().nullable(),
    reversedByEntryId: z.uuid().nullable(),
    reversalReason: z.string().nullable(),
    recordedBy: PersonSummarySchema.nullable(),
    createdAt: time,
  })
  .openapi("CashDeskEntry");
export type CashDeskEntry = z.infer<typeof CashDeskEntrySchema>;

export const CashDeskEntryPageSchema = z
  .object({ items: z.array(CashDeskEntrySchema), nextCursor: z.uuid().nullable() })
  .openapi("CashDeskEntryPage");
export type CashDeskEntryPage = z.infer<typeof CashDeskEntryPageSchema>;

// --- Receipts ------------------------------------------------------------------------------

/**
 * Names an upload so that a retry continues with the same document (#38):
 * the entry's (or claim's) idempotency key and the photo's index.
 */
export const ReceiptUploadKeySchema = z
  .object({ idempotencyKey: z.uuid(), index: z.number().int().min(0).max(19) })
  .strict()
  .openapi("ReceiptUploadKey");
export const receiptUploadKey = (key: { idempotencyKey: string; index: number }): string =>
  `${key.idempotencyKey}:${key.index}`;

export const StartCashDeskReceiptUploadSchema = z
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
  .openapi("StartCashDeskReceiptUploadRequest");
export type StartCashDeskReceiptUploadInput = z.input<typeof StartCashDeskReceiptUploadSchema>;

export const CashDeskReceiptUploadSchema = z
  .object({
    documentId: z.uuid(),
    versionId: z.uuid(),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: time,
  })
  .openapi("CashDeskReceiptUpload");
export type CashDeskReceiptUpload = z.infer<typeof CashDeskReceiptUploadSchema>;

export const CashDeskReceiptLinkSchema = z
  .object({ url: z.string(), expiresAt: time })
  .openapi("CashDeskReceiptLink");
export type CashDeskReceiptLink = z.infer<typeof CashDeskReceiptLinkSchema>;

// --- Contributions -------------------------------------------------------------------------

export const CashDeskContributionInputSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(1000).nullable().optional(),
    amountMinor: z.number().int().min(1).max(10_000_000),
    dueDate: isoDate,
    /** Participants of the group's season left out by the keeper. */
    excludePersonIds: z.array(z.uuid()).max(CASH_DESK_CONTRIBUTION_MAX_PEOPLE).optional(),
    /** False: a preview (nothing written); true: the requests are opened. */
    confirm: z.boolean().default(false),
    /** Sent with the confirmation: a repeat returns the contribution already made. */
    idempotencyKey: z.uuid().optional(),
  })
  .strict()
  .openapi("CashDeskContributionRequest");
export type CashDeskContributionInput = z.input<typeof CashDeskContributionInputSchema>;

export const CashDeskContributionPreviewSchema = z
  .object({
    /** Null in a preview. */
    contributionId: z.uuid().nullable(),
    currency,
    amountMinor: z.number().int(),
    /** Those who get a request, with who pays (null: any guardian who acts for them, or themselves). */
    recipients: z.array(
      z.object({ person: PersonSummarySchema, payer: PersonSummarySchema.nullable() }),
    ),
    /** Participants nobody can pay for (no guardian who acts for them, a child). */
    withoutPayer: z.array(PersonSummarySchema),
    /** Recipients the caller may not see (protected identity), counted. */
    hidden: z.number().int(),
    totalMinor: z.number().int(),
  })
  .openapi("CashDeskContributionPreview");
export type CashDeskContributionPreview = z.infer<typeof CashDeskContributionPreviewSchema>;

export const CashDeskContributionPageSchema = z
  .object({ items: z.array(CashDeskContributionSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("CashDeskContributionPage");
export type CashDeskContributionPage = z.infer<typeof CashDeskContributionPageSchema>;

export const CashDeskShareSchema = z
  .object({
    id: z.uuid(),
    person: PersonSummarySchema,
    status: z.enum(CASH_DESK_SHARE_STATUSES),
    paidAt: time.nullable(),
    cancelledAt: time.nullable(),
    /** Only for the keepers and the treasurer (it may reveal hardship). */
    cancellationReason: z.string().nullable(),
  })
  .openapi("CashDeskShare");

export const CashDeskContributionSchema = CashDeskContributionSummarySchema.extend({
  deskId: z.uuid(),
  shareList: z.array(CashDeskShareSchema),
  /** Shares of people the caller may not see (protected identity), counted. */
  hidden: z.number().int(),
}).openapi("CashDeskContribution");
export type CashDeskContribution = z.infer<typeof CashDeskContributionSchema>;

export const CancelCashDeskContributionSchema = z
  .object({
    /** One person's share (with a reason); none: the whole contribution. */
    shareId: z.uuid().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((b) => !b.shareId || b.reason !== undefined, {
    message: "a share's cancellation needs a reason",
    path: ["reason"],
  })
  .openapi("CancelCashDeskContributionRequest");
export type CancelCashDeskContributionInput = z.input<typeof CancelCashDeskContributionSchema>;

export const CashDeskReminderResultSchema = z
  .object({ reminded: z.number().int() })
  .openapi("CashDeskReminderResult");
export type CashDeskReminderResult = z.infer<typeof CashDeskReminderResultSchema>;

// --- Transfers and reconciliations ---------------------------------------------------------

export const CreateCashDeskTransferSchema = z
  .object({
    /** Null: the club. */
    fromDeskId: z.uuid().nullable(),
    toDeskId: z.uuid().nullable(),
    amountMinor: amount,
    date: isoDate,
    text: z.string().trim().min(1).max(200),
    /**
     * Club to desk only: moves contributions held for the desk to its own
     * account or till (the desk's balance does not change, its held money does).
     */
    held: z.boolean().optional(),
    /**
     * Desk to club only: pays back what the desk owes for claims paid from
     * the club's account (the desk's balance does not change, what it owes does).
     */
    owed: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.fromDeskId !== null || b.toDeskId !== null, {
    message: "a desk on one side at least",
  })
  .refine((b) => b.fromDeskId !== b.toDeskId, { message: "two different sides" })
  .refine((b) => !b.held || (b.fromDeskId === null && b.toDeskId !== null), {
    message: "held money moves from the club to a desk",
    path: ["held"],
  })
  .refine((b) => !b.owed || (b.fromDeskId !== null && b.toDeskId === null && !b.held), {
    message: "what is owed moves from a desk to the club",
    path: ["owed"],
  })
  .openapi("CreateCashDeskTransferRequest");
export type CreateCashDeskTransferInput = z.input<typeof CreateCashDeskTransferSchema>;

export const CashDeskTransferSchema = z
  .object({
    id: z.uuid(),
    fromDeskId: z.uuid().nullable(),
    toDeskId: z.uuid().nullable(),
    amountMinor: z.number().int(),
    currency,
    date: isoDate,
    text: z.string(),
    held: z.boolean(),
    owed: z.boolean(),
    fromEntryId: z.uuid().nullable(),
    toEntryId: z.uuid().nullable(),
    voucherId: z.uuid().nullable(),
    createdAt: time,
  })
  .openapi("CashDeskTransfer");
export type CashDeskTransfer = z.infer<typeof CashDeskTransferSchema>;

export const CreateCashDeskReconciliationSchema = z
  .object({
    throughDate: isoDate,
    /** The bank statement's balance or the counted cash on that date. */
    statementMinor: z.number().int().min(-100_000_000).max(100_000_000),
    note: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .strict()
  .openapi("CreateCashDeskReconciliationRequest");
export type CreateCashDeskReconciliationInput = z.input<typeof CreateCashDeskReconciliationSchema>;

export const CashDeskReconciliationSchema = z
  .object({
    id: z.uuid(),
    deskId: z.uuid(),
    throughDate: isoDate,
    statementMinor: z.number().int(),
    deskBalanceMinor: z.number().int(),
    differenceMinor: z.number().int(),
    note: z.string().nullable(),
    by: PersonSummarySchema.nullable(),
    createdAt: time,
  })
  .openapi("CashDeskReconciliation");
export type CashDeskReconciliation = z.infer<typeof CashDeskReconciliationSchema>;

export const CashDeskReconciliationPageSchema = z
  .object({ items: z.array(CashDeskReconciliationSchema), nextCursor: z.uuid().nullable() })
  .openapi("CashDeskReconciliationPage");
export type CashDeskReconciliationPage = z.infer<typeof CashDeskReconciliationPageSchema>;

export const CashDeskExportQuerySchema = z
  .object({ from: isoDate, to: isoDate, deskId: z.uuid().optional() })
  .refine((q) => q.from <= q.to, { message: "from after to", path: ["to"] });
export type CashDeskExportQuery = z.infer<typeof CashDeskExportQuerySchema>;
