// SPDX-License-Identifier: AGPL-3.0-only
// Bookkeeping (P3.5, ADR 0063): the club's complete double-entry books.
// The chart of accounts is the club's (from the country pack's template,
// imported or its own); vouchers (verifikationer) are numbered gaplessly per
// series when posted and never change afterwards (a correction is a
// reversing voucher); fiscal years have a book currency and a method and
// are locked when adopted. Amounts are integer minor units of the year's
// book currency. People appear only as PersonSummary from the presenter
// (ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

export const ACCOUNT_KINDS = ["asset", "liability", "equity", "income", "expense"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const ACCOUNTING_METHODS = ["cash", "accrual"] as const;
export type AccountingMethod = (typeof ACCOUNTING_METHODS)[number];

export const FISCAL_YEAR_STATUSES = ["open", "closed", "adopted"] as const;
export type FiscalYearStatus = (typeof FISCAL_YEAR_STATUSES)[number];

/** When a year is locked: when adopted (the annual meeting) or when closed (ADR 0063). */
export const YEAR_LOCK_RULES = ["adoption", "closing"] as const;
export type YearLockRule = (typeof YEAR_LOCK_RULES)[number];

export const VAT_PERIODS = ["monthly", "quarterly", "yearly"] as const;
export type VatPeriod = (typeof VAT_PERIODS)[number];

/**
 * draft → posted. Attestation (ADR 0063 decision 17) will add `submitted`
 * and `attested` between them; clients treat unknown statuses as drafts.
 */
export const VOUCHER_STATUSES = ["draft", "posted"] as const;
export type VoucherStatus = (typeof VOUCHER_STATUSES)[number];

/** Attestation of vouchers: prepared, only `off` today (ADR 0063 decision 17). */
export const ATTESTATION_MODES = ["off"] as const;
export type AttestationMode = (typeof ATTESTATION_MODES)[number];

/**
 * Posting roles (P3.5 decision 7): the accounts other modules post to by
 * name; the club's posting rules map each to an account of its chart
 * (defaults from the country pack's template).
 */
export const POSTING_ROLES = [
  "cash",
  "bank",
  "receivables",
  "payables",
  "member_payables",
  "prepaid_income",
  "output_vat_25",
  "output_vat_15",
  "output_vat_12",
  "output_vat_6",
  "input_vat",
  "vat_settlement",
  "retained_result",
  "year_result",
  /** The result account of class 8 the year-end closing books the result on (8999, 8800). */
  "result_transfer",
  "membership_fees",
  "training_fees",
  "event_fees",
  "other_income",
  "exchange_gain",
  "exchange_loss",
  "bank_charges",
  "mileage",
  "other_costs",
  /** Team cash desks (P3.8): money in, contributions (lagbidrag) and costs. */
  "cash_desk_income",
  "cash_desk_contributions",
  "cash_desk_costs",
  /** Duties bought out, and what the club owes those who pay (P3.9). */
  "duty_buyouts",
  "payer_credits",
] as const;
export type PostingRole = (typeof POSTING_ROLES)[number];
export const isPostingRole = (value: string): value is PostingRole =>
  (POSTING_ROLES as readonly string[]).includes(value);

/** Who adopts a year's accounts (ADR 0063 decision 15). */
export const ADOPTION_BODIES = ["annual_meeting", "extraordinary_meeting", "board"] as const;
export type AdoptionBody = (typeof ADOPTION_BODIES)[number];
export const DISCHARGE_DECISIONS = ["granted", "refused", "deferred"] as const;
export type DischargeDecision = (typeof DISCHARGE_DECISIONS)[number];

export const REOPENING_STATUSES = [
  "pending",
  "reopened",
  "refused",
  "withdrawn",
  "expired",
] as const;
export type ReopeningStatus = (typeof REOPENING_STATUSES)[number];
export const REOPENING_SIGNER_ROLES = [
  "treasurer",
  "chair",
  "club_manager",
  "auditor",
  "board_member",
  "other",
] as const;
export type ReopeningSignerRole = (typeof REOPENING_SIGNER_ROLES)[number];

/**
 * Why a person signs a reopening, from what they hold in the club
 * (permissions decide, ADR 0046; the locked roles may be named):
 * club.accounting.audit makes them the auditor, the chair is the chair,
 * club.accounting.close the treasurer, the club manager the club manager.
 */
export function reopeningSignerRole(held: {
  audits: boolean;
  closes: boolean;
  chair: boolean;
  clubManager: boolean;
}): ReopeningSignerRole {
  if (held.audits) return "auditor";
  if (held.chair) return "chair";
  if (held.closes) return "treasurer";
  if (held.clubManager) return "club_manager";
  return "other";
}

/** Whether a signer counts for the rule that an auditor signs. */
export const signsAsAuditor = (role: ReopeningSignerRole): boolean => role === "auditor";

/** A voucher has at most this many lines. */
export const VOUCHER_MAX_LINES = 500;
/** A chart has at most this many accounts. */
export const CHART_MAX_ACCOUNTS = 3000;

const minor = z.number().int().min(-9_000_000_000_000).max(9_000_000_000_000);
const currency = z.string().regex(/^[A-Z]{3}$/);
const accountNumber = z.string().regex(/^[0-9]{1,10}$/);
const isoDate = z.iso.date();
/** An exchange rate as a decimal string (book currency per unit), never a float. */
const rate = z
  .string()
  .regex(/^[0-9]{1,10}(\.[0-9]{1,10})?$/)
  .refine((v) => Number(v) > 0, "rate must be positive");

export const PostingRulesSchema = z
  .partialRecord(z.enum(POSTING_ROLES), accountNumber)
  .openapi("PostingRules");
export type PostingRules = z.infer<typeof PostingRulesSchema>;

export const AttestationSettingsSchema = z
  .object({ mode: z.enum(ATTESTATION_MODES) })
  .openapi("AttestationSettings");
export type AttestationSettings = z.infer<typeof AttestationSettingsSchema>;

export const AccountingSettingsSchema = z
  .object({
    enabled: z.boolean(),
    template: z.string().nullable(),
    vatEnabled: z.boolean(),
    vatPeriod: z.enum(VAT_PERIODS),
    lockRule: z.enum(YEAR_LOCK_RULES),
    reopenSignatures: z.number().int(),
    reopenRequiresAuditor: z.boolean(),
    postingRules: PostingRulesSchema,
    attestation: AttestationSettingsSchema,
    /** What the club's country pack offers. */
    country: z.object({
      code: z.string(),
      bookCurrencies: z.array(z.string()),
      defaultMethod: z.enum(ACCOUNTING_METHODS),
      defaultLockRule: z.enum(YEAR_LOCK_RULES),
      templates: z.array(z.object({ key: z.string(), name: z.string(), accounts: z.number() })),
      vatCodes: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          rate: z.number(),
          kind: z.enum(["output", "input", "exempt"]),
        }),
      ),
    }),
  })
  .openapi("AccountingSettings");
export type AccountingSettings = z.infer<typeof AccountingSettingsSchema>;

const fiscalYearFields = {
  startsOn: isoDate,
  endsOn: isoDate,
  currency,
  method: z.enum(ACCOUNTING_METHODS),
};

export const EnableAccountingSchema = z
  .object({
    /** A template of the club's country pack; null: an empty chart (import or build your own). */
    template: z.string().min(1).max(60).nullable(),
    fiscalYear: z.object(fiscalYearFields),
  })
  .openapi("EnableAccounting");
export type EnableAccountingInput = z.infer<typeof EnableAccountingSchema>;

export const UpdateAccountingSettingsSchema = z
  .object({
    vatEnabled: z.boolean(),
    vatPeriod: z.enum(VAT_PERIODS),
    lockRule: z.enum(YEAR_LOCK_RULES),
    reopenSignatures: z.number().int().min(2).max(5),
    reopenRequiresAuditor: z.boolean(),
    /** Replaces the given roles; a role set to the template's account may be left out. */
    postingRules: PostingRulesSchema,
    attestation: AttestationSettingsSchema,
  })
  .partial()
  .openapi("UpdateAccountingSettings");
export type UpdateAccountingSettingsInput = z.infer<typeof UpdateAccountingSettingsSchema>;

export const FiscalYearSchema = z
  .object({
    id: z.uuid(),
    ...fiscalYearFields,
    status: z.enum(FISCAL_YEAR_STATUSES),
    lockedThrough: isoDate.nullable(),
    closedAt: z.iso.datetime().nullable(),
    /** The book currency and method are fixed once a voucher is posted. */
    hasPostedVouchers: z.boolean(),
  })
  .openapi("FiscalYear");
export type FiscalYear = z.infer<typeof FiscalYearSchema>;

export const FiscalYearListSchema = z
  .object({ items: z.array(FiscalYearSchema) })
  .openapi("FiscalYearList");
export type FiscalYearList = z.infer<typeof FiscalYearListSchema>;

export const CreateFiscalYearSchema = z.object(fiscalYearFields).openapi("CreateFiscalYear");
export type CreateFiscalYearInput = z.infer<typeof CreateFiscalYearSchema>;

export const UpdateFiscalYearSchema = z
  .object({ currency, method: z.enum(ACCOUNTING_METHODS) })
  .partial()
  .openapi("UpdateFiscalYear");
export type UpdateFiscalYearInput = z.infer<typeof UpdateFiscalYearSchema>;

export const LedgerAccountSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    name: z.string(),
    kind: z.enum(ACCOUNT_KINDS),
    vatCode: z.string().nullable(),
    sruCode: z.string().nullable(),
    currency: z.string().nullable(),
    active: z.boolean(),
    /** Used on a voucher or an opening balance: cannot be deleted or change kind. */
    used: z.boolean(),
  })
  .openapi("LedgerAccount");
export type LedgerAccount = z.infer<typeof LedgerAccountSchema>;

export const LedgerAccountPageSchema = z
  .object({ items: z.array(LedgerAccountSchema), nextCursor: z.uuid().nullable() })
  .openapi("LedgerAccountPage");
export type LedgerAccountPage = z.infer<typeof LedgerAccountPageSchema>;

export const AccountListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(CHART_MAX_ACCOUNTS).default(500),
  /** Only active accounts (choosing one for a line). */
  active: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  /** Accounts whose number starts with it or whose name contains it. */
  q: z.string().trim().max(100).optional(),
});
export type AccountListQuery = z.infer<typeof AccountListQuerySchema>;

const accountFields = {
  name: z.string().trim().min(1).max(100),
  kind: z.enum(ACCOUNT_KINDS),
  vatCode: z.string().min(1).max(20).nullable(),
  sruCode: z
    .string()
    .regex(/^[0-9]{1,10}$/)
    .nullable(),
  currency: currency.nullable(),
};

/** Without a kind the account gets the one its number has in the country's chart. */
export const CreateLedgerAccountSchema = z
  .object({ number: accountNumber, ...accountFields })
  .partial({ kind: true, vatCode: true, sruCode: true, currency: true })
  .openapi("CreateLedgerAccount");
export type CreateLedgerAccountInput = z.infer<typeof CreateLedgerAccountSchema>;

export const UpdateLedgerAccountSchema = z
  .object({ ...accountFields, active: z.boolean() })
  .partial()
  .openapi("UpdateLedgerAccount");
export type UpdateLedgerAccountInput = z.infer<typeof UpdateLedgerAccountSchema>;

export const ACCOUNTING_DIMENSIONS = ["cost_centre", "project"] as const;
export type AccountingDimension = (typeof ACCOUNTING_DIMENSIONS)[number];

/** A cost centre (optionally a group's) or a project (optionally an event's). */
/**
 * A project or cost centre by name, for those who choose one without reading
 * the books. Inline in OpenAPI: as a component it would be nullable everywhere
 * because it is in some fields.
 */
export const AccountingObjectNameSchema = z.object({ id: z.uuid(), name: z.string() });
export type AccountingObjectName = z.infer<typeof AccountingObjectNameSchema>;

export const AccountingObjectSchema = z
  .object({
    id: z.uuid(),
    dimension: z.enum(ACCOUNTING_DIMENSIONS),
    code: z.string(),
    name: z.string(),
    groupId: z.uuid().nullable(),
    eventId: z.uuid().nullable(),
    /**
     * The cost centre above it: a group's cost centre has its parent
     * group's (P3.20, ADR 0069 decision 7); a report on a cost centre
     * totals those below it too.
     */
    parentId: z.uuid().nullable(),
    active: z.boolean(),
  })
  .openapi("AccountingObject");
export type AccountingObject = z.infer<typeof AccountingObjectSchema>;

export const AccountingObjectListSchema = z
  .object({ items: z.array(AccountingObjectSchema) })
  .openapi("AccountingObjectList");
export type AccountingObjectList = z.infer<typeof AccountingObjectListSchema>;

const objectCode = z.string().regex(/^[A-Za-z0-9_-]{1,20}$/);
const objectName = z.string().trim().min(1).max(100);

export const CreateAccountingObjectSchema = z
  .object({
    dimension: z.enum(ACCOUNTING_DIMENSIONS),
    code: objectCode,
    name: objectName,
    /** A cost centre may be a group's; a project may be an event's. */
    groupId: z.uuid().nullable().optional(),
    eventId: z.uuid().nullable().optional(),
  })
  .refine((o) => !(o.dimension === "cost_centre" && o.eventId), {
    message: "a cost centre is a group's, never an event's",
  })
  .refine((o) => !(o.dimension === "project" && o.groupId), {
    message: "a project is an event's, never a group's",
  })
  .openapi("CreateAccountingObject");
export type CreateAccountingObjectInput = z.infer<typeof CreateAccountingObjectSchema>;

/** Cost centres for these groups (and the groups above them) that have none. */
export const CreateGroupCostCentresSchema = z
  .object({ groupIds: z.array(z.uuid()).min(1).max(200) })
  .openapi("CreateGroupCostCentres");
export type CreateGroupCostCentresInput = z.infer<typeof CreateGroupCostCentresSchema>;

export const UpdateAccountingObjectSchema = z
  .object({ code: objectCode, name: objectName, active: z.boolean() })
  .partial()
  .openapi("UpdateAccountingObject");
export type UpdateAccountingObjectInput = z.infer<typeof UpdateAccountingObjectSchema>;

/** Locks the year's dates up to and including `through`; null unlocks the whole year. */
export const LockPeriodSchema = z.object({ through: isoDate.nullable() }).openapi("LockPeriod");
export type LockPeriodInput = z.infer<typeof LockPeriodSchema>;

export const VoucherSeriesSchema = z
  .object({
    id: z.uuid(),
    fiscalYearId: z.uuid(),
    code: z.string(),
    name: z.string(),
    nextNumber: z.number().int(),
  })
  .openapi("VoucherSeries");
export type VoucherSeries = z.infer<typeof VoucherSeriesSchema>;

export const VoucherSeriesListSchema = z
  .object({ items: z.array(VoucherSeriesSchema) })
  .openapi("VoucherSeriesList");
export type VoucherSeriesList = z.infer<typeof VoucherSeriesListSchema>;

export const CreateVoucherSeriesSchema = z
  .object({ code: z.string().regex(/^[A-Z0-9]{1,4}$/), name: z.string().trim().min(1).max(60) })
  .openapi("CreateVoucherSeries");
export type CreateVoucherSeriesInput = z.infer<typeof CreateVoucherSeriesSchema>;

export const UpdateVoucherSeriesSchema = z
  .object({ name: z.string().trim().min(1).max(60) })
  .openapi("UpdateVoucherSeries");
export type UpdateVoucherSeriesInput = z.infer<typeof UpdateVoucherSeriesSchema>;

/** An amount in another currency: the original, its currency and the rate used. */
export const ForeignAmountSchema = z
  .object({
    amountMinor: minor,
    currency,
    /** Book currency per unit; omitted: the Riksbank's rate of the date (P3.5 part B). */
    rate: rate.optional(),
    rateDate: isoDate.optional(),
  })
  .openapi("ForeignAmount");
export type ForeignAmount = z.infer<typeof ForeignAmountSchema>;

export const VoucherLineInputSchema = z
  .object({
    accountId: z.uuid(),
    /** One of debit and credit, in minor units of the book currency. */
    debitMinor: z.number().int().min(0).max(9_000_000_000_000).default(0),
    creditMinor: z.number().int().min(0).max(9_000_000_000_000).default(0),
    foreign: ForeignAmountSchema.optional(),
    vatCode: z.string().min(1).max(20).nullable().optional(),
    costCentreId: z.uuid().nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    text: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .refine((l) => l.debitMinor > 0 !== l.creditMinor > 0, {
    message: "a line has either a debit or a credit amount",
  })
  .openapi("VoucherLineInput");
export type VoucherLineInput = z.input<typeof VoucherLineInputSchema>;

export const VoucherInputSchema = z
  .object({
    seriesId: z.uuid(),
    date: isoDate,
    text: z.string().trim().min(1).max(200),
    counterpartPersonId: z.uuid().nullable().optional(),
    counterpartName: z.string().trim().min(1).max(120).nullable().optional(),
    lines: z.array(VoucherLineInputSchema).min(1).max(VOUCHER_MAX_LINES),
  })
  .refine((v) => !(v.counterpartPersonId && v.counterpartName), {
    message: "a counterpart is a person or a name",
  })
  .openapi("VoucherInput");
export type VoucherInput = z.input<typeof VoucherInputSchema>;

export const VoucherLineSchema = z
  .object({
    id: z.uuid(),
    position: z.number().int(),
    account: z.object({ id: z.uuid(), number: z.string(), name: z.string() }),
    debitMinor: z.number().int(),
    creditMinor: z.number().int(),
    foreign: z
      .object({
        amountMinor: z.number().int(),
        currency: z.string(),
        rate: z.string(),
        rateDate: isoDate,
        rateSource: z.enum(["riksbank", "manual"]),
      })
      .nullable(),
    vatCode: z.string().nullable(),
    costCentreId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    text: z.string().nullable(),
  })
  .openapi("VoucherLine");
export type VoucherLine = z.infer<typeof VoucherLineSchema>;

const voucherCommon = {
  id: z.uuid(),
  fiscalYearId: z.uuid(),
  series: z.object({ id: z.uuid(), code: z.string() }),
  /** Set when posted. */
  number: z.number().int().nullable(),
  date: isoDate,
  text: z.string(),
  status: z.enum(VOUCHER_STATUSES),
  /** The debit (= credit) total. */
  totalMinor: z.number().int(),
};

export const VoucherSummarySchema = z
  .object({ ...voucherCommon, attachments: z.number().int() })
  .openapi("VoucherSummary");
export type VoucherSummary = z.infer<typeof VoucherSummarySchema>;

export const VoucherPageSchema = z
  .object({ items: z.array(VoucherSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("VoucherPage");
export type VoucherPage = z.infer<typeof VoucherPageSchema>;

export const VoucherListQuerySchema = z.object({
  fiscalYearId: z.uuid(),
  status: z.enum(VOUCHER_STATUSES).optional(),
  seriesId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type VoucherListQuery = z.infer<typeof VoucherListQuerySchema>;

export const VoucherSchema = z
  .object({
    ...voucherCommon,
    /** A person (null when hidden from the caller) or a name; none. */
    counterpart: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("person"), person: PersonSummarySchema.nullable() }),
        z.object({ kind: z.literal("name"), name: z.string() }),
      ])
      .nullable(),
    source: z.string().nullable(),
    sourceId: z.uuid().nullable(),
    reversesVoucherId: z.uuid().nullable(),
    /** The voucher that reverses this one, if any. */
    reversedByVoucherId: z.uuid().nullable(),
    balanced: z.boolean(),
    registeredBy: PersonSummarySchema.nullable(),
    registeredAt: z.iso.datetime(),
    postedBy: PersonSummarySchema.nullable(),
    postedAt: z.iso.datetime().nullable(),
    lines: z.array(VoucherLineSchema),
    attachments: z.array(z.object({ documentId: z.uuid(), name: z.string() })),
  })
  .openapi("Voucher");
export type Voucher = z.infer<typeof VoucherSchema>;

export const ReverseVoucherSchema = z
  .object({
    /** Default: today, or the first open date after the locked period. */
    date: isoDate.optional(),
    text: z.string().trim().min(1).max(200).optional(),
  })
  .openapi("ReverseVoucher");
export type ReverseVoucherInput = z.infer<typeof ReverseVoucherSchema>;

export const AttachVoucherDocumentSchema = z
  .object({ documentId: z.uuid() })
  .openapi("AttachVoucherDocument");
export type AttachVoucherDocumentInput = z.infer<typeof AttachVoucherDocumentSchema>;

/** Splits a signed amount (debit positive) into debit and credit. */
export function debitCredit(amountMinor: number): { debitMinor: number; creditMinor: number } {
  return amountMinor >= 0
    ? { debitMinor: amountMinor, creditMinor: 0 }
    : { debitMinor: 0, creditMinor: -amountMinor };
}

// --- Reports (P3.5 decision 9) -----------------------------------------------------------

export const ACCOUNTING_REPORTS = [
  "journal",
  "ledger",
  "trial-balance",
  "income-statement",
  "balance-sheet",
  "vat",
] as const;
export type AccountingReport = (typeof ACCOUNTING_REPORTS)[number];

/** A period of a fiscal year (default: the whole year) and the dimension filters. */
export const ReportQuerySchema = z.object({
  fiscalYearId: z.uuid(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** Only the lines of a cost centre or project (opening balances have no dimensions). */
  costCentreId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});
export type ReportQuery = z.infer<typeof ReportQuerySchema>;

const REPORT_PAGE_MAX = 500;

export const JournalQuerySchema = ReportQuerySchema.omit({
  costCentreId: true,
  projectId: true,
}).extend({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(REPORT_PAGE_MAX).default(100),
});
export type JournalQuery = z.infer<typeof JournalQuerySchema>;

export const LedgerQuerySchema = ReportQuerySchema.extend({
  accountId: z.uuid(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(REPORT_PAGE_MAX).default(200),
});
export type LedgerQuery = z.infer<typeof LedgerQuerySchema>;

export const BalanceSheetQuerySchema = z.object({
  fiscalYearId: z.uuid(),
  /** The balance at the end of this day (default: the year's last day). */
  date: isoDate.optional(),
});
export type BalanceSheetQuery = z.infer<typeof BalanceSheetQuerySchema>;

/** CSV of a report: the report's own query (all rows, no pages). */
export const ReportExportQuerySchema = ReportQuerySchema.extend({
  report: z.enum(ACCOUNTING_REPORTS),
  accountId: z.uuid().optional(),
  date: isoDate.optional(),
});
export type ReportExportQuery = z.infer<typeof ReportExportQuerySchema>;

const reportAccount = z.object({ id: z.uuid(), number: z.string(), name: z.string() });

export const TrialBalanceSchema = z
  .object({
    fiscalYearId: z.uuid(),
    from: isoDate,
    to: isoDate,
    currency: z.string(),
    rows: z.array(
      z.object({
        account: reportAccount,
        kind: z.enum(ACCOUNT_KINDS),
        /** The balance before the period (the opening balance and earlier lines of the year). */
        openingMinor: z.number().int(),
        debitMinor: z.number().int(),
        creditMinor: z.number().int(),
        closingMinor: z.number().int(),
      }),
    ),
    debitMinor: z.number().int(),
    creditMinor: z.number().int(),
  })
  .openapi("TrialBalance");
export type TrialBalance = z.infer<typeof TrialBalanceSchema>;

const ReportSectionSchema = z.object({
  key: z.string(),
  name: z.string(),
  accounts: z.array(
    z.object({
      account: reportAccount,
      /** Income, assets, equity and liabilities positive; costs negative in the income statement. */
      amountMinor: z.number().int(),
      comparisonMinor: z.number().int().nullable(),
    }),
  ),
  totalMinor: z.number().int(),
  comparisonMinor: z.number().int().nullable(),
});

export const IncomeStatementSchema = z
  .object({
    fiscalYearId: z.uuid(),
    from: isoDate,
    to: isoDate,
    currency: z.string(),
    /** The same period a year earlier, in the previous fiscal year; null without one. */
    comparison: z.object({ from: isoDate, to: isoDate }).nullable(),
    sections: z.array(ReportSectionSchema),
    resultMinor: z.number().int(),
    comparisonResultMinor: z.number().int().nullable(),
  })
  .openapi("IncomeStatement");
export type IncomeStatement = z.infer<typeof IncomeStatementSchema>;

export const BalanceSheetSchema = z
  .object({
    fiscalYearId: z.uuid(),
    date: isoDate,
    currency: z.string(),
    /** The year's opening balances (the previous year's closing). */
    comparisonDate: isoDate,
    sections: z.array(
      ReportSectionSchema.extend({ side: z.enum(["assets", "equity_liabilities"]) }),
    ),
    /** The result of the year so far, not yet closed to equity. */
    yearResultMinor: z.number().int(),
    assetsMinor: z.number().int(),
    equityLiabilitiesMinor: z.number().int(),
  })
  .openapi("BalanceSheet");
export type BalanceSheet = z.infer<typeof BalanceSheetSchema>;

export const JournalSchema = z
  .object({
    fiscalYearId: z.uuid(),
    currency: z.string(),
    items: z.array(
      z.object({
        voucherId: z.uuid(),
        series: z.string(),
        number: z.number().int(),
        date: isoDate,
        text: z.string(),
        registeredAt: z.iso.datetime(),
        postedAt: z.iso.datetime(),
        reversesVoucherId: z.uuid().nullable(),
        lines: z.array(
          z.object({
            account: reportAccount,
            debitMinor: z.number().int(),
            creditMinor: z.number().int(),
            costCentre: z.string().nullable(),
            project: z.string().nullable(),
            text: z.string().nullable(),
          }),
        ),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("Journal");
export type Journal = z.infer<typeof JournalSchema>;

export const LedgerSchema = z
  .object({
    fiscalYearId: z.uuid(),
    currency: z.string(),
    account: reportAccount,
    /** The balance before this page's first line. */
    openingMinor: z.number().int(),
    items: z.array(
      z.object({
        lineId: z.uuid(),
        voucherId: z.uuid(),
        series: z.string(),
        number: z.number().int(),
        date: isoDate,
        text: z.string(),
        debitMinor: z.number().int(),
        creditMinor: z.number().int(),
        balanceMinor: z.number().int(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("Ledger");
export type Ledger = z.infer<typeof LedgerSchema>;

// --- VAT (P3.5 decision 8) ---------------------------------------------------------------

export const VatQuerySchema = z.object({
  fiscalYearId: z.uuid(),
  /** The VAT period (default: the whole year). */
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type VatQuery = z.infer<typeof VatQuerySchema>;

export const VatReportSchema = z
  .object({
    fiscalYearId: z.uuid(),
    from: isoDate,
    to: isoDate,
    currency: z.string(),
    /** Per VAT code: the base (lines with the code) and the VAT (on its VAT account). */
    codes: z.array(
      z.object({
        code: z.string(),
        name: z.string(),
        kind: z.enum(["output", "input", "exempt"]),
        rate: z.number(),
        baseMinor: z.number().int(),
        vatMinor: z.number().int(),
      }),
    ),
    /** The boxes of the country's VAT return (rutor, mva-koder) and their amounts. */
    boxes: z.array(z.object({ box: z.string(), amountMinor: z.number().int() })),
    /** VAT on VAT accounts that no code could be found for (lines without a code). */
    unassignedMinor: z.number().int(),
    outputMinor: z.number().int(),
    inputMinor: z.number().int(),
    /** Output minus input VAT: positive is to pay, negative is to get back. */
    netMinor: z.number().int(),
  })
  .openapi("VatReport");
export type VatReport = z.infer<typeof VatReportSchema>;

export const CreateVatSettlementSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    /** The voucher's date (default: the period's last day). */
    date: isoDate.optional(),
  })
  .refine((v) => v.from <= v.to, { path: ["to"] })
  .openapi("CreateVatSettlement");
export type CreateVatSettlementInput = z.infer<typeof CreateVatSettlementSchema>;

export const CreateRevaluationSchema = z
  .object({
    /** The rate's date (default: the year's last day). */
    date: isoDate.optional(),
  })
  .openapi("CreateRevaluation");
export type CreateRevaluationInput = z.infer<typeof CreateRevaluationSchema>;

// --- Adoption and reopening (P3.5 decisions 15 and 16) --------------------------------

export const AdoptFiscalYearSchema = z
  .object({
    body: z.enum(ADOPTION_BODIES),
    adoptedOn: isoDate,
    /** The meeting (an event) and its decision, when recorded in the meetings module. */
    eventId: z.uuid().nullable().optional(),
    decisionId: z.uuid().nullable().optional(),
    /** The minutes and the auditors' report (documents of the club). */
    minutesDocumentId: z.uuid().nullable().optional(),
    auditReportDocumentId: z.uuid().nullable().optional(),
    /** Discharge of the board, where the country uses it. */
    discharge: z.enum(DISCHARGE_DECISIONS).nullable().optional(),
  })
  .strict()
  .openapi("AdoptFiscalYear");
export type AdoptFiscalYearInput = z.infer<typeof AdoptFiscalYearSchema>;

export const FiscalYearAdoptionSchema = z
  .object({
    id: z.uuid(),
    fiscalYearId: z.uuid(),
    body: z.enum(ADOPTION_BODIES),
    adoptedOn: isoDate,
    eventId: z.uuid().nullable(),
    decisionId: z.uuid().nullable(),
    minutesDocumentId: z.uuid().nullable(),
    auditReportDocumentId: z.uuid().nullable(),
    discharge: z.enum(DISCHARGE_DECISIONS).nullable(),
    /** None: not known or hidden (protected identity). */
    recordedBy: PersonSummarySchema.nullable(),
    recordedAt: z.iso.datetime(),
    /** Set when the year was reopened (the adoption stays as the record). */
    supersededAt: z.iso.datetime().nullable(),
  })
  .openapi("FiscalYearAdoption");
export type FiscalYearAdoption = z.infer<typeof FiscalYearAdoptionSchema>;

export const FiscalYearAdoptionListSchema = z
  .object({ items: z.array(FiscalYearAdoptionSchema) })
  .openapi("FiscalYearAdoptionList");
export type FiscalYearAdoptionList = z.infer<typeof FiscalYearAdoptionListSchema>;

/** Days a reopening request waits for its signatures. */
export const REOPENING_EXPIRY_DAYS = 30;

export const CreateReopeningSchema = z
  .object({
    /** Why (a serious error): shown to the signers. */
    reason: z.string().trim().min(10).max(2000),
    /** The other signers (the requester signs when asking and counts as one). */
    signers: z.array(z.uuid()).min(1).max(4),
  })
  .strict()
  .openapi("CreateReopening");
export type CreateReopeningInput = z.infer<typeof CreateReopeningSchema>;

export const SignReopeningSchema = z
  .object({ decision: z.enum(["approve", "refuse"]) })
  .strict()
  .openapi("SignReopening");
export type SignReopeningInput = z.infer<typeof SignReopeningSchema>;

export const ReopeningSignatureSchema = z
  .object({
    /** None: hidden (protected identity). */
    person: PersonSummarySchema.nullable(),
    role: z.enum(REOPENING_SIGNER_ROLES),
    decision: z.enum(["approve", "refuse"]).nullable(),
    signedAt: z.iso.datetime().nullable(),
    level: z.enum(["simple"]).nullable(),
    provider: z.string().nullable(),
    /** The caller is this signer. */
    mine: z.boolean(),
  })
  .openapi("ReopeningSignature");
export type ReopeningSignature = z.infer<typeof ReopeningSignatureSchema>;

export const ReopeningSchema = z
  .object({
    id: z.uuid(),
    fiscalYearId: z.uuid(),
    startsOn: isoDate,
    endsOn: isoDate,
    reason: z.string(),
    status: z.enum(REOPENING_STATUSES),
    requiredSignatures: z.number().int(),
    requiresAuditor: z.boolean(),
    /** Approving signatures so far (the requester's included). */
    approvals: z.number().int(),
    requestedBy: PersonSummarySchema.nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
    /** SHA-256 (hex) of the request that the signers sign. */
    sha256: z.string(),
    signatures: z.array(ReopeningSignatureSchema),
    /** The caller is a named signer who has not answered and the request is pending. */
    canSign: z.boolean(),
  })
  .openapi("Reopening");
export type Reopening = z.infer<typeof ReopeningSchema>;

export const ReopeningListSchema = z
  .object({ items: z.array(ReopeningSchema) })
  .openapi("ReopeningList");
export type ReopeningList = z.infer<typeof ReopeningListSchema>;

export const MyReopeningRequestSchema = z
  .object({
    reopeningId: z.uuid(),
    clubId: z.uuid(),
    clubName: z.string(),
    fiscalYearId: z.uuid(),
    startsOn: isoDate,
    endsOn: isoDate,
    role: z.enum(REOPENING_SIGNER_ROLES),
    requestedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .openapi("MyReopeningRequest");
export type MyReopeningRequest = z.infer<typeof MyReopeningRequestSchema>;

export const MyReopeningRequestListSchema = z
  .object({ items: z.array(MyReopeningRequestSchema) })
  .openapi("MyReopeningRequestList");
export type MyReopeningRequestList = z.infer<typeof MyReopeningRequestListSchema>;

/** Who may sign a reopening (club.accounting.sign_reopening), with the role they sign as. */
export const ReopeningSignerListSchema = z
  .object({
    items: z.array(z.object({ person: PersonSummarySchema, role: z.enum(REOPENING_SIGNER_ROLES) })),
    /** Whether a request needs one of them to sign as the auditor. */
    requiresAuditor: z.boolean(),
    /** Signatures a request needs (the requester's included). */
    requiredSignatures: z.number().int(),
  })
  .openapi("ReopeningSignerList");
export type ReopeningSignerList = z.infer<typeof ReopeningSignerListSchema>;

// --- Exchange rates (P3.5 decision 5) --------------------------------------------------

export const ExchangeRateQuerySchema = z.object({
  /** The currency to convert from. */
  currency,
  /** The currency to convert to (default SEK); other pairs are cross rates through SEK. */
  in: currency.default("SEK"),
  date: isoDate,
});
export type ExchangeRateQuery = z.infer<typeof ExchangeRateQuerySchema>;

export const ExchangeRateSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    date: isoDate,
    /** Units of `to` per unit of `from`, as a decimal string. */
    rate: z.string(),
    /** The banking day of the rate (the latest one on or before the date). */
    observedOn: isoDate,
    source: z.enum(["riksbank"]),
  })
  .openapi("ExchangeRate");
export type ExchangeRate = z.infer<typeof ExchangeRateSchema>;

// --- SIE 4 (P3.5 decision 11) -----------------------------------------------------------

/** The largest SIE file an import takes (the request body carries it as base64). */
export const SIE_IMPORT_MAX_BYTES = 700_000;

export const SieImportSchema = z
  .object({
    /** The year the opening balances and vouchers go into (its dates must match the file's). */
    fiscalYearId: z.uuid(),
    /** The file, base64 (SIE 4 in PC8). */
    content: z
      .string()
      .min(1)
      .max(Math.ceil(SIE_IMPORT_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    /** What to import: the chart is always merged (new accounts only). */
    openingBalances: z.boolean().default(true),
    vouchers: z.boolean().default(true),
    /** Only validate and report (default); false applies it all in one transaction. */
    dryRun: z.boolean().default(true),
  })
  .openapi("SieImport");
export type SieImportInput = z.input<typeof SieImportSchema>;

export const SieImportReportSchema = z
  .object({
    dryRun: z.boolean(),
    applied: z.boolean(),
    program: z.string().nullable(),
    year: z.object({ startsOn: isoDate, endsOn: isoDate }).nullable(),
    accounts: z.object({
      /** In the file and not in the chart: added. */
      added: z.number().int(),
      /** In the chart already (names are kept). */
      existing: z.number().int(),
    }),
    objects: z.object({ added: z.number().int(), existing: z.number().int() }),
    openingBalances: z.number().int(),
    vouchers: z.number().int(),
    lines: z.number().int(),
    /** Vouchers numbered again because the file's numbers were not 1, 2, 3, … per series. */
    renumbered: z.number().int(),
    /** What stops the import (nothing is applied while any remain), by line of the file. */
    errors: z.array(z.object({ line: z.number().int(), code: z.string() })),
    /** What was left out (other dimensions, …). */
    warnings: z.array(z.object({ line: z.number().int(), code: z.string() })),
  })
  .openapi("SieImportReport");
export type SieImportReport = z.infer<typeof SieImportReportSchema>;
