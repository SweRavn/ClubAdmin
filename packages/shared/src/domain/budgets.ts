// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10, ADR 0076). A budget covers whole calendar months
// (one to eighteen) and has versions: drafted, proposed, adopted, replaced
// (superseded). A line is an amount for a group (with books: its cost
// centre) or the club itself, on an account (with books) or a budget
// category (without). Income and costs are both positive amounts in minor
// units; what a line is follows its account's or category's kind. The
// follow-up compares with the latest adopted version, each amount once.
// Budgets and follow-ups never show people.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { ADOPTION_BODIES } from "./accounting.ts";

/** What the lines are about. The enum may grow (ADR 0029). */
export const BUDGET_MODES = ["accounts", "categories"] as const;
export type BudgetMode = (typeof BUDGET_MODES)[number];

/** Where the outcome comes from: the books, or the modules' own records. */
export const BUDGET_OUTCOMES = ["books", "modules"] as const;
export type BudgetOutcomeFrom = (typeof BUDGET_OUTCOMES)[number];

/** Without books: fees count when paid (cash) or when invoiced (accrual). */
export const BUDGET_METHODS = ["cash", "accrual"] as const;
export type BudgetMethod = (typeof BUDGET_METHODS)[number];

/** The enum may grow (ADR 0029). */
export const BUDGET_VERSION_STATUSES = ["draft", "proposed", "adopted", "superseded"] as const;
export type BudgetVersionStatus = (typeof BUDGET_VERSION_STATUSES)[number];

/** The enum may grow (ADR 0029). */
export const BUDGET_KINDS = ["income", "cost"] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

/**
 * What the modules know of a period without books. Each is reported by one
 * module and collected by at most one active category, so that no amount is
 * counted twice. The enum may grow (ADR 0029).
 */
export const BUDGET_SOURCES = [
  "fees_membership",
  "fees_training",
  "fees_other",
  "event_fees",
  "cash_desk_income",
  "cash_desk_costs",
  "claims",
  "buyouts",
] as const;
export type BudgetSource = (typeof BUDGET_SOURCES)[number];

/** Whether a source is money in or out: a category collects sources of its own kind. */
export const BUDGET_SOURCE_KINDS: Record<BudgetSource, BudgetKind> = {
  fees_membership: "income",
  fees_training: "income",
  fees_other: "income",
  event_fees: "income",
  cash_desk_income: "income",
  cash_desk_costs: "cost",
  claims: "cost",
  buyouts: "income",
};

/** The papers a meeting can get. The enum may grow (ADR 0029). */
export const BUDGET_PAPER_KINDS = [
  "proposal",
  "follow_up",
  "income_statement",
  "balance_sheet",
] as const;
export type BudgetPaperKind = (typeof BUDGET_PAPER_KINDS)[number];

export const BUDGET_MAX_MONTHS = 18;
/** Lines saved in one request. */
export const BUDGET_LINES_MAX_BATCH = 500;
/** Lines in a version (200 groups with 100 lines each). */
export const BUDGET_LINES_MAX = 20_000;

const time = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const minor = z.number().int();
const amount = z.number().int().min(-100_000_000_000).max(100_000_000_000);
const accountNumber = z.string().regex(/^[0-9]{1,10}$/);
const NamesSchema = z
  .object({
    sv: z.string().trim().min(1).max(60),
    en: z.string().trim().min(1).max(60),
    nb: z.string().trim().min(1).max(60),
  })
  .strict();
/** Display names: a category's, or an account's name in every language. */
const LabelsSchema = z.object({ sv: z.string(), en: z.string(), nb: z.string() });

export const BudgetMeetingSchema = z
  .object({ kind: z.enum(["activity", "event"]), id: z.uuid() })
  .openapi("BudgetMeeting");
export type BudgetMeeting = z.infer<typeof BudgetMeetingSchema>;

// --- Months ------------------------------------------------------------------------------

/** The first days of the calendar months of a period of whole months. */
export function budgetMonths(startsOn: string, endsOn: string): string[] {
  const months: string[] = [];
  let year = Number(startsOn.slice(0, 4));
  let month = Number(startsOn.slice(5, 7));
  const last = endsOn.slice(0, 7);
  while (months.length < 1200) {
    const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    if (key > last) break;
    months.push(`${key}-01`);
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return months;
}

/** The last day of a date's month. */
export const endOfMonth = (date: string): string =>
  new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

/**
 * An amount spread evenly over months, in whole minor units: the parts add
 * up to the amount, and the first n parts to the amount's share of n months.
 */
export function spreadEvenly(amountMinor: number, months: number): number[] {
  const upTo = (n: number) => Math.round((amountMinor * n) / months) + 0;
  return Array.from({ length: months }, (_, i) => upTo(i + 1) - upTo(i));
}

/**
 * Months in the same proportions with another sum, in whole minor units:
 * the parts add up to the amount.
 */
export function scaleMonths(months: readonly number[], amount: number): number[] | null {
  const total = months.reduce((sum, m) => sum + m, 0);
  if (total === 0) return null;
  let before = 0;
  let given = 0;
  return months.map((m) => {
    before += m;
    const upTo = Math.round((amount * before) / total);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/** What of a line falls in the first `count` months of its period of `months`. */
export function budgetToDate(
  line: { amountMinor: number; months: readonly number[] | null },
  count: number,
  months: number,
): number {
  if (count <= 0) return 0;
  if (count >= months) return line.amountMinor;
  return line.months
    ? line.months.slice(0, count).reduce((sum, m) => sum + m, 0)
    : Math.round((line.amountMinor * count) / months) + 0;
}

const wholeMonths = (p: { startsOn?: string | undefined; endsOn?: string | undefined }) => {
  if (p.startsOn && !p.startsOn.endsWith("-01")) return false;
  if (p.endsOn && p.endsOn !== endOfMonth(p.endsOn)) return false;
  if (!p.startsOn || !p.endsOn) return true;
  const count = budgetMonths(p.startsOn, p.endsOn).length;
  return count >= 1 && count <= BUDGET_MAX_MONTHS;
};
const WHOLE_MONTHS = "one to eighteen whole calendar months";

// --- Settings and categories --------------------------------------------------------------

export const BudgetSettingsSchema = z
  .object({
    /** Who adopts the club's budget (the country pack's default until changed). */
    adoptingBody: z.enum(ADOPTION_BODIES),
  })
  .openapi("BudgetSettings");
export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>;

export const UpdateBudgetSettingsSchema = z
  .object({ adoptingBody: z.enum(ADOPTION_BODIES) })
  .strict()
  .openapi("UpdateBudgetSettings");
export type UpdateBudgetSettingsInput = z.input<typeof UpdateBudgetSettingsSchema>;

export const BudgetCategorySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(BUDGET_KINDS),
    names: LabelsSchema,
    /** The modules' figures it collects; none: it has no outcome without books. */
    sources: z.array(z.enum(BUDGET_SOURCES)),
    /** The accounts it stands for when the club keeps books. */
    accountNumbers: z.array(z.string()),
    active: z.boolean(),
    sortOrder: z.number().int(),
  })
  .openapi("BudgetCategory");
export type BudgetCategory = z.infer<typeof BudgetCategorySchema>;

export const BudgetCategoryListSchema = z
  .object({
    /** Income first, then costs, in the club's order. Empty until the first budget is made. */
    items: z.array(BudgetCategorySchema),
  })
  .openapi("BudgetCategoryList");
export type BudgetCategoryList = z.infer<typeof BudgetCategoryListSchema>;

const sources = z.array(z.enum(BUDGET_SOURCES)).max(BUDGET_SOURCES.length);
const accountNumbers = z.array(accountNumber).max(100);
const sortOrder = z.number().int().min(0).max(10_000);

export const CreateBudgetCategorySchema = z
  .object({
    kind: z.enum(BUDGET_KINDS),
    names: NamesSchema,
    sources: sources.optional(),
    accountNumbers: accountNumbers.optional(),
    sortOrder: sortOrder.optional(),
  })
  .strict()
  .openapi("CreateBudgetCategory");
export type CreateBudgetCategoryInput = z.input<typeof CreateBudgetCategorySchema>;

export const UpdateBudgetCategorySchema = z
  .object({
    names: NamesSchema.optional(),
    sources: sources.optional(),
    accountNumbers: accountNumbers.optional(),
    active: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
  })
  .strict()
  .openapi("UpdateBudgetCategory");
export type UpdateBudgetCategoryInput = z.input<typeof UpdateBudgetCategorySchema>;

// --- Budgets and versions --------------------------------------------------------------------

export const BudgetVersionRefSchema = z
  .object({
    id: z.uuid(),
    number: z.number().int(),
    status: z.enum(BUDGET_VERSION_STATUSES),
    adoptedOn: isoDate.nullable(),
  })
  .openapi("BudgetVersionRef");
export type BudgetVersionRef = z.infer<typeof BudgetVersionRefSchema>;

export const BudgetSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    startsOn: isoDate,
    endsOn: isoDate,
    currency: z.string(),
    mode: z.enum(BUDGET_MODES),
    outcomeFrom: z.enum(BUDGET_OUTCOMES),
    method: z.enum(BUDGET_METHODS),
    fiscalYearId: z.uuid().nullable(),
    /** The versions, latest first. */
    versions: z.array(BudgetVersionRefSchema),
    createdAt: time,
  })
  .openapi("Budget");
export type Budget = z.infer<typeof BudgetSchema>;

export const BudgetPageSchema = z
  .object({ items: z.array(BudgetSchema), nextCursor: z.uuid().nullable() })
  .openapi("BudgetPage");
export type BudgetPage = z.infer<typeof BudgetPageSchema>;

/** Where a new budget's first draft starts. */
export const BudgetStartSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("empty") }).strict(),
    /** The outcome of the same months a year earlier, month by month. */
    z.object({ kind: z.literal("outcome") }).strict(),
    /** Another budget's version (the same kind of lines). */
    z.object({ kind: z.literal("version"), versionId: z.uuid() }).strict(),
  ])
  .openapi("BudgetStart");

export const CreateBudgetSchema = z
  .object({
    /** Defaults to the period: "Budget 2027", "Budget 2026/27". */
    name: z.string().trim().min(1).max(100).optional(),
    /**
     * Neither: the fiscal year when the club keeps books, else the season (the
     * one under way until half of it has passed, then the next), first without a budget.
     */
    startsOn: isoDate.optional(),
    endsOn: isoDate.optional(),
    /** Defaults to accounts when the club keeps books here, else categories. */
    mode: z.enum(BUDGET_MODES).optional(),
    method: z.enum(BUDGET_METHODS).optional(),
    startFrom: BudgetStartSchema.optional(),
  })
  .strict()
  .refine((b) => (b.startsOn === undefined) === (b.endsOn === undefined), "both dates or neither")
  .refine(wholeMonths, WHOLE_MONTHS)
  .openapi("CreateBudget");
export type CreateBudgetInput = z.input<typeof CreateBudgetSchema>;

export const UpdateBudgetSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    /** Only while its first version is a draft; monthly amounts are then spread evenly again. */
    startsOn: isoDate.optional(),
    endsOn: isoDate.optional(),
    method: z.enum(BUDGET_METHODS).optional(),
  })
  .strict()
  .refine(wholeMonths, WHOLE_MONTHS)
  .openapi("UpdateBudget");
export type UpdateBudgetInput = z.input<typeof UpdateBudgetSchema>;

export const BudgetVersionSchema = BudgetVersionRefSchema.extend({
  budgetId: z.uuid(),
  note: z.string().nullable(),
  proposedAt: time.nullable(),
  adoptedByBody: z.enum(ADOPTION_BODIES).nullable(),
  /** The meeting that adopted it and its decision, when recorded there. */
  meeting: BudgetMeetingSchema.nullable(),
  decisionId: z.uuid().nullable(),
  /** Who did what; none: not known, or hidden (protected identity). */
  createdBy: PersonSummarySchema.nullable(),
  proposedBy: PersonSummarySchema.nullable(),
  adoptionRecordedBy: PersonSummarySchema.nullable(),
  createdAt: time,
}).openapi("BudgetVersion");
export type BudgetVersion = z.infer<typeof BudgetVersionSchema>;

export const BudgetVersionListSchema = z
  .object({ items: z.array(BudgetVersionSchema) })
  .openapi("BudgetVersionList");
export type BudgetVersionList = z.infer<typeof BudgetVersionListSchema>;

const note = z.string().trim().min(1).max(2000);
export const CreateBudgetVersionSchema = z
  .object({ note: note.optional() })
  .strict()
  .openapi("CreateBudgetVersion");
export type CreateBudgetVersionInput = z.input<typeof CreateBudgetVersionSchema>;

export const ProposeBudgetSchema = z
  .object({ note: note.optional() })
  .strict()
  .openapi("ProposeBudget");
export type ProposeBudgetInput = z.input<typeof ProposeBudgetSchema>;

export const AdoptBudgetSchema = z
  .object({
    /** Defaults to the club's adopting body. */
    body: z.enum(ADOPTION_BODIES).optional(),
    adoptedOn: isoDate,
    meeting: BudgetMeetingSchema.nullable().optional(),
    /** The decision at that meeting (its meeting is used when none is given). */
    decisionId: z.uuid().nullable().optional(),
    /**
     * Writes the decision on an item of the meeting's agenda with the
     * adoption (the caller may edit the meeting), instead of `decisionId`.
     * The same text already on the item is that decision.
     */
    decision: z
      .object({ agendaItemId: z.uuid(), text: z.string().trim().min(1).max(5000) })
      .strict()
      .optional(),
  })
  .strict()
  .refine((a) => !a.decision || (a.meeting && !a.decisionId), "a decision needs its meeting")
  .openapi("AdoptBudget");
export type AdoptBudgetInput = z.input<typeof AdoptBudgetSchema>;

// --- Lines -------------------------------------------------------------------------------------

export const BudgetLineSchema = z
  .object({
    id: z.uuid(),
    /** The group whose line it is; no group and no cost centre: the club itself. */
    groupId: z.uuid().nullable(),
    costCentreId: z.uuid().nullable(),
    /** Exactly one of the two, by the budget's mode. */
    accountId: z.uuid().nullable(),
    categoryId: z.uuid().nullable(),
    amountMinor: minor,
    /** Per month of the period; null: spread evenly. */
    months: z.array(minor).nullable(),
    /** The treasurer accepted the group's lines. */
    locked: z.boolean(),
  })
  .openapi("BudgetLine");
export type BudgetLine = z.infer<typeof BudgetLineSchema>;

export const BudgetLinePageSchema = z
  .object({ items: z.array(BudgetLineSchema), nextCursor: z.uuid().nullable() })
  .openapi("BudgetLinePage");
export type BudgetLinePage = z.infer<typeof BudgetLinePageSchema>;

const lineInput = {
  accountId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  /** Null removes the line. */
  amountMinor: amount.nullable(),
  /** Per month of the period, adding up to the amount; none: spread evenly. */
  months: z.array(amount).min(1).max(BUDGET_MAX_MONTHS).nullable().optional(),
};

export const PutBudgetLinesSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            groupId: z.uuid().nullable().optional(),
            /** A cost centre that is not a group's (with books). */
            costCentreId: z.uuid().nullable().optional(),
            ...lineInput,
          })
          .strict(),
      )
      .min(1)
      .max(BUDGET_LINES_MAX_BATCH),
  })
  .strict()
  .openapi("PutBudgetLines");
export type PutBudgetLinesInput = z.input<typeof PutBudgetLinesSchema>;

export const PutGroupBudgetLinesSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            /** The group itself or one below it; none: the group itself. */
            groupId: z.uuid().optional(),
            ...lineInput,
          })
          .strict(),
      )
      .min(1)
      .max(BUDGET_LINES_MAX_BATCH),
  })
  .strict()
  .openapi("PutGroupBudgetLines");
export type PutGroupBudgetLinesInput = z.input<typeof PutGroupBudgetLinesSchema>;

export const SavedBudgetLinesSchema = z
  .object({
    /** The lines as saved; removed ones are left out. */
    lines: z.array(BudgetLineSchema),
    removed: z.number().int(),
  })
  .openapi("SavedBudgetLines");
export type SavedBudgetLines = z.infer<typeof SavedBudgetLinesSchema>;

export const LockBudgetGroupSchema = z
  .object({ groupId: z.uuid(), locked: z.boolean() })
  .strict()
  .openapi("LockBudgetGroup");
export type LockBudgetGroupInput = z.input<typeof LockBudgetGroupSchema>;

/** What a line can be about: an account or a category. */
export const BudgetItemSchema = z
  .object({
    accountId: z.uuid().nullable(),
    categoryId: z.uuid().nullable(),
    /** The account's number. */
    number: z.string().nullable(),
    names: LabelsSchema,
    kind: z.enum(BUDGET_KINDS),
  })
  .openapi("BudgetItem");
export type BudgetItem = z.infer<typeof BudgetItemSchema>;

/** A group's lines in a version, for those who fill them in. */
export const GroupBudgetLinesSchema = z
  .object({
    budget: BudgetSchema,
    version: BudgetVersionRefSchema,
    /** What a line can be about. */
    items: z.array(BudgetItemSchema),
    /** The group and those below it; `locked`: the treasurer accepted its lines. */
    groups: z.array(z.object({ id: z.uuid(), name: z.string(), locked: z.boolean() })),
    lines: z.array(BudgetLineSchema),
  })
  .openapi("GroupBudgetLines");
export type GroupBudgetLines = z.infer<typeof GroupBudgetLinesSchema>;

const kindSums = z.object({ incomeMinor: minor, costMinor: minor });

/** The club itself, a group or another cost centre in the budget's editor. */
export const BudgetUnitSchema = z
  .object({
    /** The group, or the cost centre when it is not a group's; null: the club itself. */
    id: z.uuid().nullable(),
    /** The unit above it; null: right under the club. */
    parentId: z.uuid().nullable(),
    groupId: z.uuid().nullable(),
    costCentreId: z.uuid().nullable(),
    /** Empty for the club itself. */
    name: z.string(),
    /** The treasurer accepted its lines. */
    locked: z.boolean(),
    /** How many lines it has of its own. */
    lineCount: z.number().int(),
    own: kindSums,
    /** Its own and everything below it, each amount once; the club itself: only its own. */
    total: kindSums,
  })
  .openapi("BudgetUnit");
export type BudgetUnit = z.infer<typeof BudgetUnitSchema>;

/** A version as its editor shows it: the tree, what lines can be about, one unit's lines. */
export const BudgetSheetSchema = z
  .object({
    budget: BudgetSchema,
    version: BudgetVersionRefSchema,
    /** What a line can be about, with the whole club's amount in this version. */
    items: z.array(BudgetItemSchema.extend({ amountMinor: minor })),
    /** The club itself first, then its groups and other cost centres by name. */
    units: z.array(BudgetUnitSchema),
    totals: kindSums,
    /** The asked unit's own lines (none asked: none). */
    lines: z.array(BudgetLineSchema),
  })
  .openapi("BudgetSheet");
export type BudgetSheet = z.infer<typeof BudgetSheetSchema>;

export const BudgetSheetQuerySchema = z.object({
  /** The unit whose own lines to include: its ID, or `club` for the club itself. */
  unit: z.union([z.uuid(), z.literal("club")]).optional(),
});
export type BudgetSheetQuery = z.infer<typeof BudgetSheetQuerySchema>;

// --- Follow-up -----------------------------------------------------------------------------------

export const BudgetFiguresSchema = z
  .object({
    budgetMinor: minor,
    /** The whole period's outcome so far; null: no module or book knows it. */
    outcomeMinor: minor.nullable(),
    /** Budget minus outcome. */
    differenceMinor: minor.nullable(),
    /** The outcome's share of the budget in percent; null without a budget or an outcome. */
    usedPercent: z.number().int().nullable(),
    /** Through the last whole month that has passed. */
    budgetToDateMinor: minor,
    outcomeToDateMinor: minor.nullable(),
    /** In the first adopted version, when the budget was revised since. */
    firstAdoptedMinor: minor.nullable(),
  })
  .openapi("BudgetFigures");
export type BudgetFigures = z.infer<typeof BudgetFiguresSchema>;

export const BudgetFollowUpLineSchema = BudgetFiguresSchema.extend({
  /** Null: outcome that no category collects. */
  item: BudgetItemSchema.nullable(),
  kind: z.enum(BUDGET_KINDS),
}).openapi("BudgetFollowUpLine");
export type BudgetFollowUpLine = z.infer<typeof BudgetFollowUpLineSchema>;

export const BudgetFollowUpNodeSchema = z
  .object({
    /** The cost centre with an accounts budget, the group with categories. */
    id: z.uuid(),
    /** The node above it in this answer; null: right under the scope. */
    parentId: z.uuid().nullable(),
    groupId: z.uuid().nullable(),
    costCentreId: z.uuid().nullable(),
    name: z.string(),
    /** Its own lines plus everything below it, each amount once. */
    income: BudgetFiguresSchema,
    cost: BudgetFiguresSchema,
  })
  .openapi("BudgetFollowUpNode");
export type BudgetFollowUpNode = z.infer<typeof BudgetFollowUpNodeSchema>;

export const BudgetFollowUpSchema = z
  .object({
    budgetId: z.uuid(),
    name: z.string(),
    startsOn: isoDate,
    endsOn: isoDate,
    currency: z.string(),
    mode: z.enum(BUDGET_MODES),
    outcomeFrom: z.enum(BUDGET_OUTCOMES),
    method: z.enum(BUDGET_METHODS),
    version: BudgetVersionRefSchema,
    /** The first adopted version, when it is another one. */
    firstAdopted: BudgetVersionRefSchema.nullable(),
    /** The last day of the last whole month of the period that has passed; null: none yet. */
    toDateThrough: isoDate.nullable(),
    /** Whose figures: the club's (both null), a cost centre's or a group's with those below it. */
    scope: z.object({
      groupId: z.uuid().nullable(),
      costCentreId: z.uuid().nullable(),
      name: z.string(),
    }),
    /** Income first, then costs; the scope's and everything below it. */
    lines: z.array(BudgetFollowUpLineSchema),
    /** The groups or cost centres below the scope that have a budget or an outcome. */
    nodes: z.array(BudgetFollowUpNodeSchema),
    totals: z.object({
      income: BudgetFiguresSchema,
      cost: BudgetFiguresSchema,
      /** Income minus costs. */
      result: BudgetFiguresSchema,
    }),
  })
  .openapi("BudgetFollowUp");
export type BudgetFollowUp = z.infer<typeof BudgetFollowUpSchema>;

export const BudgetFollowUpQuerySchema = z.object({
  /** Only this cost centre and those below it (with books). */
  costCentreId: z.uuid().optional(),
  /** Only this group and those below it. */
  groupId: z.uuid().optional(),
});
export type BudgetFollowUpQuery = z.infer<typeof BudgetFollowUpQuerySchema>;

export const GroupBudgetSchema = z
  .object({
    /** The adopted budget that covers today (else the latest adopted); null: none. */
    followUp: BudgetFollowUpSchema.nullable(),
    /** Drafts the caller may fill in the group's lines of (only for those who may). */
    drafts: z.array(
      z.object({
        budgetId: z.uuid(),
        versionId: z.uuid(),
        name: z.string(),
        startsOn: isoDate,
        endsOn: isoDate,
      }),
    ),
    canManage: z.boolean(),
  })
  .openapi("GroupBudget");
export type GroupBudget = z.infer<typeof GroupBudgetSchema>;

// --- Papers for a meeting ----------------------------------------------------------------------

export const RequestBudgetPapersSchema = z
  .object({
    meeting: BudgetMeetingSchema,
    kinds: z.array(z.enum(BUDGET_PAPER_KINDS)).min(1).max(BUDGET_PAPER_KINDS.length),
    /** Every group's own lines too, not only the club and its sections. */
    includeTeams: z.boolean().optional(),
    /** The club's folder for the files; none: a folder for the board and the auditors. */
    folderId: z.uuid().optional(),
    /** The adopted version to follow up; none: the budget before this one. */
    followUpVersionId: z.uuid().optional(),
    /** The closed year of the reports; none: the last one before the budget's period. */
    fiscalYearId: z.uuid().optional(),
  })
  .strict()
  .openapi("RequestBudgetPapers");
export type RequestBudgetPapersInput = z.input<typeof RequestBudgetPapersSchema>;

export const BudgetPaperSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(BUDGET_PAPER_KINDS),
    documentId: z.uuid(),
    documentName: z.string(),
    meeting: BudgetMeetingSchema.nullable(),
    requestedAt: time,
    /** Null: being made. */
    renderedAt: time.nullable(),
  })
  .openapi("BudgetPaper");
export type BudgetPaper = z.infer<typeof BudgetPaperSchema>;

export const BudgetPaperListSchema = z
  .object({ items: z.array(BudgetPaperSchema) })
  .openapi("BudgetPaperList");
export type BudgetPaperList = z.infer<typeof BudgetPaperListSchema>;
