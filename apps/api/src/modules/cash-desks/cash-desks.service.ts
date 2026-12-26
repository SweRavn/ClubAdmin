// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8, lagkassa).
// - A desk belongs to a group (one per group) and keeps its own ledger of
//   entries (L-1, L-2, …) with a running balance: a column changed only
//   under the desk's row lock in the entry's transaction, never a sum.
//   Entries are never edited or deleted; a mistake is reversed.
// - Where the club keeps its books here, each entry is posted in series K
//   (the desk's asset account against the category's account, with the
//   group's cost centre); contributions paid through P3.6 in series B
//   (bank against the contributions' income). The books never stop an
//   entry: without books, or in another currency, nothing is posted.
// - Contributions (lagbidrag) open one P3.6 payment request per person in
//   one statement; the payments module calls this module's handler when a
//   request is paid or refunded, in its transaction. A desk whose money is
//   in an own account or a till holds the paid contributions (they land in
//   the club's account) until the treasurer moves them.
// - Expense claims charged to a desk (P3.9) are its cost entries, written
//   when the claim is paid and posted by the claim's own voucher; a desk
//   with an own account or a till then owes the club (`owed_minor`) until a
//   transfer. Bought-out duties may be deposited in a desk.
// - Receipts are documents in the desk's receipt folder (documents module),
//   attached to the entry and to its voucher.
// IDs and amounts only in logs and audit events, never names.

import { ageOn, getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { audit, type Database, outbox, savepoint, type TenantContext, type Tx } from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import {
  type AttachCashDeskReceiptsInput,
  AttachCashDeskReceiptsSchema,
  type CancelCashDeskContributionInput,
  CancelCashDeskContributionSchema,
  type CashDeskContributionInput,
  CashDeskContributionInputSchema,
  type CashDeskEntriesQuery,
  type CashDeskExportQuery,
  type CashDeskOverviewQuery,
  type CashDeskPeriodQuery,
  type CreateCashDeskCategoryInput,
  CreateCashDeskCategorySchema,
  type CreateCashDeskEntryInput,
  CreateCashDeskEntrySchema,
  type CreateCashDeskInput,
  type CreateCashDeskReconciliationInput,
  CreateCashDeskReconciliationSchema,
  CreateCashDeskSchema,
  type CreateCashDeskTransferInput,
  CreateCashDeskTransferSchema,
  localDate,
  type PostingRole,
  type ReverseCashDeskEntryInput,
  ReverseCashDeskEntrySchema,
  type UpdateCashDeskCategoryInput,
  UpdateCashDeskCategorySchema,
  type UpdateCashDeskInput,
  UpdateCashDeskSchema,
  uuidv7,
  zonedTime,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import {
  type AccountingService,
  activeObjects,
  assertActiveObject,
  type PostingInput,
} from "../accounting/index.ts";
import type { DocumentsService } from "../documents/index.ts";
import type { FeesService } from "../fees/index.ts";
import type { PaymentsService } from "../payments/index.ts";
import * as repo from "./cash-desks.repository.ts";

/** The voucher series of entries (P3.8 decision 6) and of payments (P3.5 decision 7). */
const DESK_SERIES = "K";
const PAYMENT_SERIES = "B";
/** Contributions' shares asked about at once (one statement each). */
const EXPORT_PAGE = 1000;
const AUDIENCE_MAX = 50;
const GROUP_ROLES_MAX = 20;

/** The opening entry's text, in the pack's language. */
const OPENING_TEXT: Record<string, string> = {
  SE: "Ingående saldo",
  NO: "Inngående saldo",
};

export interface CashDesksDeps {
  accounting: AccountingService;
  payments: PaymentsService;
  documents: DocumentsService;
  fees: FeesService;
  logger?: Pick<Logger, "warn">;
}

export type Period = { from: string; to: string };

/** A section's or collection's money (P3.20). */
export interface MoneySummaryView {
  groups: (repo.ReachedDeskRow & {
    books: { costCentreId: string; code: string; incomeMinor: number; costMinor: number } | null;
  })[];
  deskTotals: { currency: string; balanceMinor: number }[];
  books: {
    year: { id: string; startsOn: string; endsOn: string; currency: string };
    incomeMinor: number;
    costMinor: number;
  } | null;
}

export interface OverviewView {
  period: Period;
  rows: {
    desk: repo.DeskRow;
    incomeMinor: number;
    costsMinor: number;
    missingReceipts: number;
    lastReconciliation: { throughDate: string; differenceMinor: number } | null;
  }[];
  nextCursor: string | null;
  totals: Awaited<ReturnType<typeof repo.clubTotals>>;
}

export interface CategoryTotal {
  categoryId: string | null;
  kind: "income" | "cost";
  names: repo.CategoryRow["names"] | null;
  totalMinor: number;
}

export interface GroupDeskView {
  desk: repo.DeskRow;
  period: Period;
  totals: CategoryTotal[];
  openContributions: repo.ContributionRow[];
  categories: repo.CategoryRow[];
  /** The club's active projects; none without books. */
  projects: { id: string; name: string }[];
  lastReconciliation: { throughDate: string; differenceMinor: number } | null;
}

export interface EntryView {
  entry: repo.EntryRow;
  receipts: { documentId: string; name: string; ready: boolean }[];
  project: { id: string; name: string } | null;
  reversedByEntryId: string | null;
}

export interface ContributionPreview {
  contributionId: string | null;
  currency: string;
  amountMinor: number;
  recipients: { personId: string; payerPersonId: string | null }[];
  withoutPayer: string[];
}

export interface ContributionView {
  contribution: repo.ContributionRow;
  shares: repo.ShareRow[];
}

export class CashDesksService {
  private readonly db: Database;
  private readonly deps: CashDesksDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: CashDesksDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  /** Contributions are paid through P3.6 requests (purpose `cash_desk_contribution`). */
  registerWithPayments(): void {
    this.deps.payments.registerPurpose("cash_desk_contribution", {
      paid: (tx, request, payment) =>
        this.contributionPaid(
          tx,
          request.resourceId,
          payment.id,
          payment.amountMinor,
          payment.paidAt,
        ),
      refunded: (tx, request, refund) => this.contributionRefunded(tx, request.resourceId, refund),
    });
  }

  // --- Desks -----------------------------------------------------------------------------------

  async createDesk(context: TenantContext, input: CreateCashDeskInput): Promise<repo.DeskRow> {
    const data = parseInput(CreateCashDeskSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const group = await repo.groupOf(tx, data.groupId);
      if (!group || group.archived) throw new DomainError("not_found");
      if (await repo.deskOfGroup(tx, data.groupId)) throw new DomainError("cash_desk_exists");
      const club = await repo.clubFacts(tx);
      const account = data.assetAccountNumber ?? null;
      if (account && !(await this.deps.accounting.accountKnownInTx(tx, account))) {
        throw new DomainError("cash_desk_account_unknown");
      }
      await this.seedCategories(tx, club.country);
      const id = uuidv7();
      const folderId = await this.deps.documents.createReceiptFolderInTx(tx, context.clubId, {
        name: `receipts-${id}`,
        audience: await this.receiptAudience(tx, data.groupId),
        by: personId,
      });
      const inserted = await repo.insertDesk(tx, {
        id,
        groupId: data.groupId,
        name: data.name ?? group.name.slice(0, 100),
        holding: data.holding,
        assetAccountNumber: account,
        currency: club.currency,
        receiptFolderId: folderId,
        sharesSummary: data.sharesSummary ?? false,
        by: personId,
      });
      if (!inserted) throw new DomainError("cash_desk_exists");
      await audit.record(tx, {
        action: "cash_desk.created",
        resourceType: "cash_desk",
        resourceId: id,
        changedFields: ["holding", "currency"],
      });
      const opening = data.openingBalanceMinor ?? 0;
      if (opening !== 0) {
        const desk = (await repo.desk(tx, id, true))!;
        await this.record(tx, desk, {
          kind: "opening",
          date: data.openingDate ?? localDate(this.now(), club.timeZone),
          amountMinor: opening,
          category: null,
          text: OPENING_TEXT[club.country] ?? "Opening balance",
          payee: null,
          receiptStatus: "not_needed",
          explanation: null,
          by: personId,
          post: false,
        });
      }
      return (await repo.desk(tx, id))!;
    });
  }

  async updateDesk(
    context: TenantContext,
    deskId: string,
    input: UpdateCashDeskInput,
  ): Promise<repo.DeskRow> {
    const data = parseInput(UpdateCashDeskSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId, true);
      const account = data.assetAccountNumber;
      if (account && !(await this.deps.accounting.accountKnownInTx(tx, account))) {
        throw new DomainError("cash_desk_account_unknown");
      }
      if (data.status === "closed") {
        const open = await repo.contributionsPage(tx, desk.id, null, 1, true);
        if (
          desk.balanceMinor !== 0 ||
          desk.heldMinor !== 0 ||
          desk.owedMinor !== 0 ||
          open.length > 0
        ) {
          throw new DomainError("cash_desk_not_empty");
        }
      }
      // Money held for a desk kept in the club's account is simply the desk's.
      if (data.holding === "club_account" && desk.heldMinor !== 0) {
        await repo.moveBalance(tx, desk.id, 0, -desk.heldMinor, 0);
      }
      // Nor does such a desk owe the club: the money is in one account.
      if (data.holding === "club_account" && desk.owedMinor !== 0) {
        await repo.moveOwed(tx, desk.id, -desk.owedMinor);
      }
      const patch = {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.holding !== undefined ? { holding: data.holding } : {}),
        ...(account !== undefined ? { assetAccountNumber: account } : {}),
        ...(data.sharesSummary !== undefined ? { sharesSummary: data.sharesSummary } : {}),
        ...(data.status === "closed" ? { closed: true } : {}),
      };
      await repo.updateDesk(tx, desk.id, patch);
      await audit.record(tx, {
        action: data.status === "closed" ? "cash_desk.closed" : "cash_desk.changed",
        resourceType: "cash_desk",
        resourceId: desk.id,
        changedFields: Object.keys(patch).map((k) =>
          k === "closed" ? "status" : k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
        ),
      });
      return (await repo.desk(tx, desk.id))!;
    });
  }

  /** The treasurer's overview: one row per desk with the period's figures. */
  overview(context: TenantContext, query: CashDeskOverviewQuery): Promise<OverviewView> {
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const year = localDate(this.now(), club.timeZone).slice(0, 4);
      const period = { from: query.from ?? `${year}-01-01`, to: query.to ?? `${year}-12-31` };
      const desks = await repo.desksPage(tx, query.cursor ?? null, query.limit + 1);
      const page = desks.slice(0, query.limit);
      const ids = page.map((d) => d.id);
      const kinds = new Map((await repo.categories(tx)).map((c) => [c.id, c.kind]));
      const totals = await repo.categoryTotals(tx, ids, period.from, period.to);
      const missing = await repo.missingReceipts(tx, ids);
      const reconciled = await repo.lastReconciliations(tx, ids);
      const sum = (deskId: string, kind: "income" | "cost") =>
        totals
          .filter((t) => t.deskId === deskId && kinds.get(t.categoryId) === kind)
          .reduce((s, t) => s + t.totalMinor, 0);
      return {
        period,
        rows: page.map((desk) => ({
          desk,
          incomeMinor: sum(desk.id, "income"),
          costsMinor: -sum(desk.id, "cost"),
          missingReceipts: missing.get(desk.id) ?? 0,
          lastReconciliation: reconciled.get(desk.id) ?? null,
        })),
        nextCursor: desks.length > query.limit ? page.at(-1)!.id : null,
        totals: await repo.clubTotals(tx),
      };
    });
  }

  /** One desk (a voucher's or an entry's link leads to it, #38). */
  desk(context: TenantContext, deskId: string): Promise<repo.DeskRow> {
    return this.db.withTenant(context, (tx) => this.deskOf(tx, deskId));
  }

  /** The group's desk: balance, the period's totals per category, open contributions. */
  groupDesk(
    context: TenantContext,
    deskId: string,
    query: CashDeskPeriodQuery,
  ): Promise<GroupDeskView> {
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.deskOf(tx, deskId);
      const period = await this.periodOf(tx, desk, query);
      const categories = await repo.categories(tx);
      return {
        desk,
        period,
        totals: await this.totalsOf(tx, desk.id, period, categories),
        openContributions: await repo.contributionsPage(tx, desk.id, null, 20, true),
        categories: categories.filter((c) => c.active),
        projects: activeObjects(await this.deps.accounting.objectsInTx(tx), "project"),
        lastReconciliation: (await repo.lastReconciliations(tx, [desk.id])).get(desk.id) ?? null,
      };
    });
  }

  /**
   * A section's or collection's money (P3.20, ADR 0069 decision 7), read
   * only: the groups it reaches with their desks and, for those who read
   * the books (`books`), their own cost centres' income and costs in the
   * year that covers today. Totals are the groups' sums (each amount once:
   * a desk and a cost centre belong to one group).
   */
  moneySummary(
    context: TenantContext,
    groupId: string,
    options: { books: boolean },
  ): Promise<MoneySummaryView> {
    return this.db.withTenant(context, async (tx) => {
      const groups = await repo.reachedDesks(tx, groupId);
      const books = options.books
        ? await this.deps.accounting.groupCentreSumsInTx(
            tx,
            groups.map((g) => g.groupId),
            this.now().toISOString().slice(0, 10),
          )
        : null;
      const sums = new Map((books?.sums ?? []).map((s) => [s.groupId, s]));
      const deskTotals = new Map<string, number>();
      for (const g of groups) {
        if (g.desk) {
          deskTotals.set(
            g.desk.currency,
            (deskTotals.get(g.desk.currency) ?? 0) + g.desk.balanceMinor,
          );
        }
      }
      return {
        groups: groups.map((g) => ({ ...g, books: sums.get(g.groupId) ?? null })),
        deskTotals: [...deskTotals].map(([currency, balanceMinor]) => ({ currency, balanceMinor })),
        books: books
          ? {
              year: books.year,
              incomeMinor: books.sums.reduce((n, s) => n + s.incomeMinor, 0),
              costMinor: books.sums.reduce((n, s) => n + s.costMinor, 0),
            }
          : null,
      };
    });
  }

  /** The families' view: the balance and the totals per category, no names. */
  familySummary(
    context: TenantContext,
    deskId: string,
    query: CashDeskPeriodQuery,
  ): Promise<{ desk: repo.DeskRow; period: Period; totals: CategoryTotal[] }> {
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.deskOf(tx, deskId);
      const period = await this.periodOf(tx, desk, query);
      return {
        desk,
        period,
        totals: await this.totalsOf(tx, desk.id, period, await repo.categories(tx)),
      };
    });
  }

  // --- Categories ------------------------------------------------------------------------------

  categories(context: TenantContext): Promise<repo.CategoryRow[]> {
    return this.db.withTenant(context, (tx) => repo.categories(tx));
  }

  async createCategory(
    context: TenantContext,
    input: CreateCashDeskCategoryInput,
  ): Promise<repo.CategoryRow> {
    const data = parseInput(CreateCashDeskCategorySchema, input);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      await this.seedCategories(tx, club.country);
      const vatCode = data.vatCode ?? this.exemptVatCode(club.country);
      this.checkVatCode(club.country, data.kind, vatCode);
      const account = data.accountNumber ?? null;
      if (account && !(await this.deps.accounting.accountKnownInTx(tx, account))) {
        throw new DomainError("cash_desk_account_unknown");
      }
      const id = uuidv7();
      await repo.insertCategories(tx, [
        {
          id,
          kind: data.kind,
          names: data.names,
          accountNumber: account,
          postingRole: data.kind === "income" ? "cash_desk_income" : "cash_desk_costs",
          vatCode,
          sortOrder: data.sortOrder ?? 100,
          packKey: null,
        },
      ]);
      await audit.record(tx, {
        action: "cash_desk_category.created",
        resourceType: "cash_desk_category",
        resourceId: id,
        changedFields: ["kind", "names", "account_number", "vat_code"],
      });
      return (await repo.category(tx, id))!;
    });
  }

  async updateCategory(
    context: TenantContext,
    categoryId: string,
    input: UpdateCashDeskCategoryInput,
  ): Promise<repo.CategoryRow> {
    const data = parseInput(UpdateCashDeskCategorySchema, input);
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.category(tx, categoryId);
      if (!current) throw new DomainError("not_found");
      const club = await repo.clubFacts(tx);
      if (data.vatCode !== undefined) this.checkVatCode(club.country, current.kind, data.vatCode);
      if (
        data.accountNumber &&
        !(await this.deps.accounting.accountKnownInTx(tx, data.accountNumber))
      ) {
        throw new DomainError("cash_desk_account_unknown");
      }
      if (data.accountNumber === null && current.postingRole === null) {
        throw new DomainError("cash_desk_account_unknown");
      }
      const patch = {
        ...(data.names !== undefined ? { names: data.names } : {}),
        ...(data.accountNumber !== undefined ? { accountNumber: data.accountNumber } : {}),
        ...(data.vatCode !== undefined ? { vatCode: data.vatCode } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      };
      await repo.updateCategory(tx, categoryId, patch);
      await audit.record(tx, {
        action: "cash_desk_category.changed",
        resourceType: "cash_desk_category",
        resourceId: categoryId,
        changedFields: Object.keys(patch).map((k) =>
          k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
        ),
      });
      return (await repo.category(tx, categoryId))!;
    });
  }

  // --- Entries ---------------------------------------------------------------------------------

  entries(
    context: TenantContext,
    deskId: string,
    query: CashDeskEntriesQuery,
  ): Promise<{ items: EntryView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.deskOf(tx, deskId);
      const rows = await repo.entriesPage(tx, desk.id, {
        from: query.from ?? null,
        to: query.to ?? null,
        kind: query.kind ?? null,
        categoryId: query.categoryId ?? null,
        missingReceipt: query.missingReceipt === "true",
        entryId: query.entryId ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: await this.entryViews(tx, desk, page),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  /** A deposit or a cost recorded by a keeper (a repeated idempotency key returns the first). */
  async recordEntry(
    context: TenantContext,
    deskId: string,
    input: CreateCashDeskEntryInput,
  ): Promise<EntryView> {
    const data = parseInput(CreateCashDeskEntrySchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId, true);
      if (data.idempotencyKey) {
        const existing = await repo.entryByKey(tx, desk.id, data.idempotencyKey);
        if (existing) return (await this.entryViews(tx, desk, [existing]))[0]!;
      }
      this.checkDate(desk, data.date);
      const category = await repo.category(tx, data.categoryId);
      const wanted = data.kind === "deposit" ? "income" : "cost";
      if (!category || !category.active || category.kind !== wanted) {
        throw new DomainError("cash_desk_category_invalid");
      }
      const projectId = data.projectId ?? null;
      if (projectId) {
        assertActiveObject(await this.deps.accounting.objectsInTx(tx), "project", projectId);
      }
      const documentIds = [...new Set(data.receiptDocumentIds ?? [])];
      await this.checkReceipts(tx, desk, documentIds);
      const explanation = data.explanation ?? null;
      const entry = await this.record(tx, desk, {
        kind: data.kind,
        date: data.date,
        amountMinor: data.kind === "deposit" ? data.amountMinor : -data.amountMinor,
        category,
        text: data.text,
        payee: data.payee ?? null,
        receiptStatus:
          documentIds.length > 0
            ? "attached"
            : explanation
              ? "explained"
              : data.kind === "deposit"
                ? "not_needed"
                : "missing",
        explanation,
        documentIds,
        projectId,
        idempotencyKey: data.idempotencyKey ?? null,
        by: personId,
        post: true,
      });
      return (await this.entryViews(tx, desk, [entry]))[0]!;
    });
  }

  /**
   * Reverses an entry with a new one of the opposite amount, dated today:
   * a keeper their own entry on the day they recorded it; anything else
   * the treasurer (club.cash_desks.manage) with a second factor.
   */
  async reverseEntry(
    context: TenantContext,
    deskId: string,
    entryId: string,
    input: ReverseCashDeskEntryInput,
    caller: { treasurer: boolean; mfa: boolean },
  ): Promise<EntryView> {
    const data = parseInput(ReverseCashDeskEntrySchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId, true);
      const original = await repo.entry(tx, entryId);
      if (!original || original.deskId !== desk.id) throw new DomainError("not_found");
      // A claim's cost and a buy-out's deposit follow the claim and the buy-out.
      if (
        !["deposit", "cost", "opening"].includes(original.kind) ||
        original.claimId ||
        original.buyoutId
      ) {
        throw new DomainError("cash_desk_entry_not_reversible");
      }
      if ((await repo.reversalsOf(tx, [original.id])).has(original.id)) {
        throw new DomainError("cash_desk_entry_not_reversible");
      }
      const club = await repo.clubFacts(tx);
      const today = localDate(this.now(), club.timeZone);
      const ownToday =
        original.recordedByPersonId === personId &&
        localDate(original.createdAt, club.timeZone) === today;
      if (!ownToday) {
        if (!caller.treasurer) throw new DomainError("cash_desk_reversal_not_allowed");
        if (!caller.mfa) throw new DomainError("mfa_required");
      }
      this.checkDate(desk, today);
      const category = original.categoryId ? await repo.category(tx, original.categoryId) : null;
      const entry = await this.record(tx, desk, {
        kind: "reversal",
        date: today,
        amountMinor: -original.amountMinor,
        category,
        text: original.text,
        payee: original.payee,
        receiptStatus: "not_needed",
        explanation: null,
        reverses: original,
        reason: data.reason,
        by: personId,
        post: original.voucherId !== null,
      });
      await audit.record(tx, {
        action: "cash_desk_entry.reversed",
        resourceType: "cash_desk_entry",
        resourceId: original.id,
        changedFields: ["reversed_by_entry_id"],
      });
      return (await this.entryViews(tx, desk, [entry]))[0]!;
    });
  }

  /** A receipt (or an explanation instead) added to an entry later. */
  async attachReceipts(
    context: TenantContext,
    deskId: string,
    entryId: string,
    input: AttachCashDeskReceiptsInput,
  ): Promise<EntryView> {
    const data = parseInput(AttachCashDeskReceiptsSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId);
      const entry = await repo.entry(tx, entryId);
      if (!entry || entry.deskId !== desk.id) throw new DomainError("not_found");
      if ((entry.kind !== "deposit" && entry.kind !== "cost") || entry.claimId || entry.buyoutId) {
        throw new DomainError("cash_desk_entry_not_reversible");
      }
      const documentIds = [...new Set(data.documentIds ?? [])];
      const existing = (await repo.receiptsOf(tx, [entry.id])).get(entry.id) ?? [];
      if (existing.length + documentIds.filter((d) => !existing.includes(d)).length > 5) {
        throw new DomainError("invalid_input");
      }
      if (documentIds.length > 0) {
        await this.checkReceipts(tx, desk, documentIds);
        await repo.insertReceipts(tx, entry.id, documentIds, personId);
        await repo.setEntryReceipt(tx, entry.id, "attached", data.explanation ?? null);
        if (entry.voucherId) {
          try {
            await savepoint(tx, () =>
              this.deps.accounting.attachInTx(tx, entry.voucherId!, documentIds),
            );
          } catch (error) {
            if (!isDomainError(error)) throw error;
          }
        }
      } else {
        if (entry.explanation !== null || entry.receiptStatus === "attached") {
          throw new DomainError("cash_desk_receipt_done");
        }
        await repo.setEntryReceipt(tx, entry.id, "explained", data.explanation ?? null);
      }
      await audit.record(tx, {
        action: "cash_desk_entry.receipt_attached",
        resourceType: "cash_desk_entry",
        resourceId: entry.id,
        changedFields: documentIds.length > 0 ? ["receipts", "receipt_status"] : ["explanation"],
      });
      return (await this.entryViews(tx, desk, [(await repo.entry(tx, entry.id))!]))[0]!;
    });
  }

  // --- Contributions ---------------------------------------------------------------------------

  /**
   * A contribution: a preview (nothing written) or, confirmed, one P3.6
   * request per person in one statement. The desk's row lock makes a
   * repeated confirmation (same idempotency key) return the first.
   */
  async contribute(
    context: TenantContext,
    deskId: string,
    input: CashDeskContributionInput,
  ): Promise<ContributionPreview> {
    const data = parseInput(CashDeskContributionInputSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId, data.confirm);
      const club = await repo.clubFacts(tx);
      if (data.confirm && data.idempotencyKey) {
        const existing = await repo.contributionByKey(tx, desk.id, data.idempotencyKey);
        if (existing) {
          const shares = await repo.sharesOf(tx, existing.id);
          return {
            contributionId: existing.id,
            currency: existing.currency,
            amountMinor: existing.amountMinor,
            recipients: shares.map((s) => ({ personId: s.personId, payerPersonId: null })),
            withoutPayer: [],
          };
        }
      }
      const excluded = new Set(data.excludePersonIds ?? []);
      const people = (await repo.groupParticipants(tx, desk.groupId)).filter(
        (p) => !excluded.has(p),
      );
      const facts = await this.deps.fees.payerFactsInTx(tx, people);
      const adultAge = isSupportedCountry(club.country)
        ? getCountryPack(club.country).ageRules.adultAge
        : 18;
      const recipients: ContributionPreview["recipients"] = [];
      const withoutPayer: string[] = [];
      for (const p of people) {
        const chosen = facts.chosen.get(p) ?? null;
        const guardians = facts.guardians.get(p) ?? [];
        const birth = facts.birthDates.get(p) ?? null;
        const adult = birth === null || ageOn(birth, this.now()) >= adultAge;
        if (!chosen && guardians.length === 0 && !adult) withoutPayer.push(p);
        else recipients.push({ personId: p, payerPersonId: chosen });
      }
      const preview: ContributionPreview = {
        contributionId: null,
        currency: desk.currency,
        amountMinor: data.amountMinor,
        recipients,
        withoutPayer,
      };
      if (!data.confirm) return preview;
      if (recipients.length === 0) throw new DomainError("cash_desk_contribution_empty");
      const id = uuidv7();
      const inserted = await repo.insertContribution(tx, {
        id,
        deskId: desk.id,
        title: data.title,
        description: data.description ?? null,
        amountMinor: data.amountMinor,
        currency: desk.currency,
        dueDate: data.dueDate,
        idempotencyKey: data.idempotencyKey ?? null,
        by: personId,
      });
      if (!inserted) throw new DomainError("cash_desk_contribution_closed");
      const dueAt = zonedTime(data.dueDate, "23:59", club.timeZone);
      const shares = recipients.map((r) => ({
        id: uuidv7(),
        contributionId: id,
        deskId: desk.id,
        personId: r.personId,
        paymentRequestId: uuidv7(),
        payerPersonId: r.payerPersonId,
      }));
      await this.deps.payments.openRequestsInTx(
        tx,
        "cash_desk_contribution",
        shares.map((s) => ({
          id: s.paymentRequestId,
          clubId: context.clubId,
          resourceId: s.id,
          personId: s.personId,
          payerPersonId: s.payerPersonId,
          amountMinor: data.amountMinor,
          currency: desk.currency,
          description: `${desk.name}: ${data.title}`.slice(0, 200),
          dueAt,
        })),
      );
      await repo.insertShares(tx, shares);
      await audit.record(tx, {
        action: "cash_desk_contribution.requested",
        resourceType: "cash_desk_contribution",
        resourceId: id,
        changedFields: ["amount_minor", "due_date", "shares"],
      });
      await outbox.publish(tx, "cash_desk.contribution_requested", {
        clubId: context.clubId,
        contributionId: id,
      });
      return { ...preview, contributionId: id };
    });
  }

  contributions(
    context: TenantContext,
    deskId: string,
    cursor: string | null,
    limit: number,
  ): Promise<{ items: repo.ContributionRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.deskOf(tx, deskId);
      const rows = await repo.contributionsPage(tx, desk.id, cursor, limit + 1);
      const page = rows.slice(0, limit);
      return { items: page, nextCursor: rows.length > limit ? page.at(-1)!.id : null };
    });
  }

  contribution(
    context: TenantContext,
    deskId: string,
    contributionId: string,
  ): Promise<ContributionView> {
    return this.db.withTenant(context, async (tx) => {
      const c = await repo.contribution(tx, contributionId);
      if (!c || c.deskId !== deskId) throw new DomainError("not_found");
      return { contribution: c, shares: await repo.sharesOf(tx, c.id) };
    });
  }

  /** Reminds the unpaid shares' payers, at most once a day. */
  async remind(context: TenantContext, deskId: string, contributionId: string): Promise<number> {
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId);
      const c = await repo.contribution(tx, contributionId, true);
      if (!c || c.deskId !== desk.id) throw new DomainError("not_found");
      if (c.status !== "open") throw new DomainError("cash_desk_contribution_closed");
      const club = await repo.clubFacts(tx);
      const open = (await repo.sharesOf(tx, c.id)).filter((s) => s.status === "open");
      if (open.length === 0) return 0;
      if (!(await repo.setReminded(tx, c.id, localDate(this.now(), club.timeZone)))) {
        throw new DomainError("cash_desk_reminded_today");
      }
      for (let i = 0; i < open.length; i += 1000) {
        await outbox.publish(tx, "cash_desk.contribution_reminded", {
          clubId: context.clubId,
          contributionId: c.id,
          shareIds: open.slice(i, i + 1000).map((s) => s.id),
        });
      }
      await audit.record(tx, {
        action: "cash_desk_contribution.reminded",
        resourceType: "cash_desk_contribution",
        resourceId: c.id,
        changedFields: ["last_reminded_on"],
      });
      return open.length;
    });
  }

  /**
   * Cancels one person's share (with a reason) or the whole contribution:
   * open requests are cancelled; paid shares stay until refunded, and a
   * share whose payment is under way cannot be cancelled.
   */
  async cancel(
    context: TenantContext,
    deskId: string,
    contributionId: string,
    input: CancelCashDeskContributionInput,
  ): Promise<ContributionView> {
    const data = parseInput(CancelCashDeskContributionSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId);
      const c = await repo.contribution(tx, contributionId, true);
      if (!c || c.deskId !== desk.id) throw new DomainError("not_found");
      if (c.status !== "open") throw new DomainError("cash_desk_contribution_closed");
      if (data.shareId) {
        const s = await repo.share(tx, data.shareId, true);
        if (!s || s.contributionId !== c.id) throw new DomainError("not_found");
        if (s.status !== "open") throw new DomainError("cash_desk_share_paid");
        if (!(await this.deps.payments.settleRequestInTx(tx, s.paymentRequestId, 0))) {
          throw new DomainError("cash_desk_share_paid");
        }
        await repo.updateShare(tx, s.id, {
          status: "cancelled",
          cancellationReason: data.reason ?? null,
          by: personId,
        });
        await audit.record(tx, {
          action: "cash_desk_contribution.share_cancelled",
          resourceType: "cash_desk_contribution",
          resourceId: c.id,
          changedFields: ["status", "cancellation_reason"],
        });
        await repo.closeIfSettled(tx, c.id);
      } else {
        for (const s of await repo.sharesOf(tx, c.id)) {
          if (s.status !== "open") continue;
          // A payment under way keeps its share; it is recorded when paid.
          if (!(await this.deps.payments.settleRequestInTx(tx, s.paymentRequestId, 0))) continue;
          await repo.updateShare(tx, s.id, { status: "cancelled", by: personId });
        }
        await repo.setContributionStatus(tx, c.id, "cancelled", personId);
        await audit.record(tx, {
          action: "cash_desk_contribution.cancelled",
          resourceType: "cash_desk_contribution",
          resourceId: c.id,
          changedFields: ["status"],
        });
      }
      return {
        contribution: (await repo.contribution(tx, c.id))!,
        shares: await repo.sharesOf(tx, c.id),
      };
    });
  }

  /** A participant who left the group before paying: their open shares are cancelled. */
  async participantLeft(clubId: string, personId: string): Promise<number> {
    return this.db.withSystem("cash-desks:left", { clubId }, async (tx) => {
      let cancelled = 0;
      for (const s of await repo.openSharesOutsideGroup(tx, personId)) {
        const locked = await repo.share(tx, s.id, true);
        if (locked?.status !== "open") continue;
        if (!(await this.deps.payments.settleRequestInTx(tx, s.paymentRequestId, 0))) continue;
        await repo.updateShare(tx, s.id, { status: "cancelled" });
        await audit.record(tx, {
          action: "cash_desk_contribution.share_cancelled",
          resourceType: "cash_desk_contribution",
          resourceId: s.contributionId,
          changedFields: ["status"],
        });
        await repo.closeIfSettled(tx, s.contributionId);
        cancelled++;
      }
      return cancelled;
    });
  }

  // --- Transfers and reconciliations -------------------------------------------------------------

  /**
   * Between desks, or a desk and the club; held money moved to a desk's own
   * account; or a desk paying back what it owes for claims.
   */
  async transfer(
    context: TenantContext,
    input: CreateCashDeskTransferInput,
  ): Promise<repo.TransferRow> {
    const data = parseInput(CreateCashDeskTransferSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      // Locks in ID order: two transfers between the same desks never deadlock.
      const ids = [data.fromDeskId, data.toDeskId].filter((d): d is string => d !== null).sort();
      const locked = new Map<string, repo.DeskRow>();
      for (const id of ids) locked.set(id, await this.activeDesk(tx, id, true));
      const from = data.fromDeskId ? locked.get(data.fromDeskId)! : null;
      const to = data.toDeskId ? locked.get(data.toDeskId)! : null;
      for (const desk of [from, to]) {
        if (desk && desk.currency !== club.currency) {
          throw new DomainError("cash_desk_transfer_invalid");
        }
        if (desk) this.checkDate(desk, data.date);
      }
      if (data.held && (!to || to.holding === "club_account" || to.heldMinor < data.amountMinor)) {
        throw new DomainError("cash_desk_transfer_invalid");
      }
      if (data.owed && (!from || from.owedMinor < data.amountMinor)) {
        throw new DomainError("cash_desk_transfer_invalid");
      }
      const id = uuidv7();
      await repo.insertTransfer(tx, {
        id,
        fromDeskId: from?.id ?? null,
        toDeskId: to?.id ?? null,
        amountMinor: data.amountMinor,
        currency: club.currency,
        date: data.date,
        text: data.text,
        held: data.held ?? false,
        owed: data.owed ?? false,
        by: personId,
      });
      let fromEntry: repo.EntryRow | null = null;
      let toEntry: repo.EntryRow | null = null;
      if (data.held) {
        await repo.moveBalance(tx, to!.id, 0, -data.amountMinor, 0);
      } else if (data.owed) {
        await repo.moveOwed(tx, from!.id, -data.amountMinor);
      } else {
        const common = {
          category: null,
          text: data.text,
          payee: null,
          receiptStatus: "not_needed" as const,
          explanation: null,
          transferId: id,
          by: personId,
          post: false,
        };
        if (from) {
          fromEntry = await this.record(tx, from, {
            ...common,
            kind: "transfer_out",
            date: data.date,
            amountMinor: -data.amountMinor,
          });
        }
        if (to) {
          toEntry = await this.record(tx, to, {
            ...common,
            kind: "transfer_in",
            date: data.date,
            amountMinor: data.amountMinor,
          });
        }
      }
      // One voucher: the receiving side's asset against the giving side's.
      const voucherId = await this.post(tx, data.date, club.currency, () => ({
        source: "cash_desk_transfer",
        sourceId: id,
        seriesCode: DESK_SERIES,
        date: data.date,
        text: data.text,
        lines: [
          { ...this.assetOf(to), amountMinor: data.amountMinor },
          {
            ...(data.held ? { role: "bank" as const } : this.assetOf(from)),
            amountMinor: -data.amountMinor,
          },
        ],
      }));
      await repo.setTransferFacts(tx, id, {
        fromEntryId: fromEntry?.id ?? null,
        toEntryId: toEntry?.id ?? null,
        voucherId,
      });
      for (const desk of [from, to]) {
        if (!desk) continue;
        await audit.record(tx, {
          action: "cash_desk.transferred",
          resourceType: "cash_desk",
          resourceId: desk.id,
          changedFields: data.held
            ? ["held_minor"]
            : data.owed
              ? ["owed_minor"]
              : ["balance_minor"],
        });
      }
      return (await repo.transfer(tx, id))!;
    });
  }

  /**
   * Reconciles a desk through a date against the bank statement or the
   * counted cash; never by someone who recorded entries in the period.
   */
  async reconcile(
    context: TenantContext,
    deskId: string,
    input: CreateCashDeskReconciliationInput,
  ): Promise<repo.ReconciliationRow> {
    const data = parseInput(CreateCashDeskReconciliationSchema, input);
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const desk = await this.activeDesk(tx, deskId, true);
      if (desk.reconciledThrough && data.throughDate < desk.reconciledThrough) {
        throw new DomainError("cash_desk_reconciled");
      }
      if (await repo.recordedIn(tx, desk.id, personId, desk.reconciledThrough, data.throughDate)) {
        throw new DomainError("cash_desk_reconciler_recorded");
      }
      const balance = await repo.balanceThrough(tx, desk.id, data.throughDate);
      const id = uuidv7();
      await repo.insertReconciliation(tx, {
        id,
        deskId: desk.id,
        throughDate: data.throughDate,
        statementMinor: data.statementMinor,
        deskBalanceMinor: balance,
        differenceMinor: data.statementMinor - balance,
        note: data.note ?? null,
        byPersonId: personId,
      });
      await repo.updateDesk(tx, desk.id, { reconciledThrough: data.throughDate });
      await audit.record(tx, {
        action: "cash_desk.reconciled",
        resourceType: "cash_desk",
        resourceId: desk.id,
        changedFields: ["reconciled_through"],
      });
      return (await repo.reconciliation(tx, id))!;
    });
  }

  reconciliations(
    context: TenantContext,
    deskId: string,
    cursor: string | null,
    limit: number,
  ): Promise<{ items: repo.ReconciliationRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.reconciliationsPage(tx, deskId, cursor, limit + 1);
      const page = rows.slice(0, limit);
      return { items: page, nextCursor: rows.length > limit ? page.at(-1)!.id : null };
    });
  }

  /** The entries of a period (one desk or all) for the CSV export, without names. */
  exportRows(
    context: TenantContext,
    query: CashDeskExportQuery,
  ): Promise<{
    rows: Awaited<ReturnType<typeof repo.entriesForExport>>;
    categories: repo.CategoryRow[];
    projects: Map<string, { id: string; name: string }>;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const out: Awaited<ReturnType<typeof repo.entriesForExport>> = [];
      let after: { deskId: string; date: string; id: string } | null = null;
      for (;;) {
        const page = await repo.entriesForExport(
          tx,
          query.deskId ?? null,
          query.from,
          query.to,
          after,
          EXPORT_PAGE,
        );
        out.push(...page);
        if (page.length < EXPORT_PAGE) break;
        const last = page.at(-1)!;
        after = { deskId: last.deskId, date: last.date, id: last.id };
      }
      return {
        rows: out,
        categories: await repo.categories(tx),
        projects: await this.projectNames(tx, out),
      };
    });
  }

  // --- Expense claims and bought-out duties (P3.9) ---------------------------------------------

  /**
   * The club's active cost categories, which purchase claims use too; a
   * club without any gets its country pack's defaults.
   */
  async costCategoriesInTx(tx: Tx): Promise<repo.CategoryRow[]> {
    let all = await repo.categories(tx);
    if (!all.some((c) => c.kind === "cost")) {
      await this.seedCategories(tx, (await repo.clubFacts(tx)).country);
      all = await repo.categories(tx);
    }
    return all.filter((c) => c.kind === "cost" && c.active);
  }

  /** The categories by ID, whatever their state (a claim's lines keep theirs). */
  async categoriesInTx(tx: Tx): Promise<Map<string, repo.CategoryRow>> {
    return new Map((await repo.categories(tx)).map((c) => [c.id, c]));
  }

  /**
   * For each claim (its group and claimant): whether the group's desk can
   * be charged, and whether to propose it (the claimant keeps or reads it).
   */
  async claimDesksInTx(
    tx: Tx,
    currency: string,
    claims: readonly { groupId: string | null; personId: string }[],
  ): Promise<
    (claim: { groupId: string | null; personId: string }) => {
      available: boolean;
      suggested: boolean;
    }
  > {
    const groupIds = [
      ...new Set(claims.map((c) => c.groupId).filter((id): id is string => id !== null)),
    ];
    const active = await repo.activeDesksOf(tx, groupIds, currency);
    const readers = await repo.deskReaders(
      tx,
      active.size > 0 ? [...new Set(claims.map((c) => c.personId))] : [],
      [...active],
    );
    return (c) => ({
      available: c.groupId !== null && active.has(c.groupId),
      suggested:
        c.groupId !== null && active.has(c.groupId) && readers.has(`${c.personId}:${c.groupId}`),
    });
  }

  /**
   * Charges a paid claim to its group's desk: one cost entry per category,
   * posted by the claim's own voucher (nothing here). The claim was paid
   * from the club's account, so a desk with an own account or a till owes
   * that. No active desk (closed since the approval): the club bears it.
   */
  async chargeClaimInTx(
    tx: Tx,
    claim: {
      claimId: string;
      groupId: string;
      personId: string;
      currency: string;
      date: string;
      by: string | null;
      receiptStatus: repo.EntryRow["receiptStatus"];
      explanation: string | null;
      /** Mileage lines have no category. */
      lines: readonly { categoryId: string | null; description: string; amountMinor: number }[];
      projectId: string | null;
    },
  ): Promise<boolean> {
    const desk = await repo.deskOfGroup(tx, claim.groupId, true);
    if (!desk || desk.status !== "active" || desk.currency !== claim.currency) return false;
    if ((await repo.entriesOfClaim(tx, claim.claimId)).length > 0) return true;
    const categories = await repo.categories(tx);
    const mileage =
      categories.find((c) => c.packKey === "cost.cups") ??
      categories.find((c) => c.kind === "cost" && c.active) ??
      null;
    const sums = new Map<string | null, { amountMinor: number; text: string; lines: number }>();
    for (const line of claim.lines) {
      const key = line.categoryId ?? mileage?.id ?? null;
      const sum = sums.get(key);
      if (sum) {
        sum.amountMinor += line.amountMinor;
        sum.lines++;
      } else {
        sums.set(key, { amountMinor: line.amountMinor, text: line.description, lines: 1 });
      }
    }
    let total = 0;
    for (const [categoryId, sum] of sums) {
      if (sum.amountMinor === 0) continue;
      total += sum.amountMinor;
      await this.record(tx, desk, {
        kind: "cost",
        date: this.openDate(desk, claim.date),
        amountMinor: -sum.amountMinor,
        category: categories.find((c) => c.id === categoryId) ?? null,
        text: sum.lines > 1 ? `${sum.text.slice(0, 190)} (+${sum.lines - 1})` : sum.text,
        payee: null,
        personId: claim.personId,
        claimId: claim.claimId,
        projectId: claim.projectId,
        receiptStatus: claim.receiptStatus,
        explanation: claim.explanation,
        by: claim.by,
        post: false,
      });
    }
    if (desk.holding !== "club_account" && total > 0) await repo.moveOwed(tx, desk.id, total);
    return true;
  }

  /**
   * A bought-out duty's money in the group's desk (a deposit): paid into
   * the club's account (held for a desk kept elsewhere, as contributions
   * are; series B), or handed to the desk's keepers (`atDesk`, series K).
   * False: the group has no active desk, and the club keeps the money.
   */
  async depositBuyoutInTx(
    tx: Tx,
    buyout: {
      buyoutId: string;
      groupId: string;
      personId: string;
      currency: string;
      amountMinor: number;
      date: string;
      text: string;
      paymentId: string | null;
      atDesk: boolean;
      by: string | null;
    },
  ): Promise<{ voucherId: string | null } | null> {
    const desk = await repo.deskOfGroup(tx, buyout.groupId, true);
    if (!desk || desk.status !== "active" || desk.currency !== buyout.currency) return null;
    const club = await repo.clubFacts(tx);
    let category = await repo.categoryOfPack(tx, "income.duty_buyouts");
    if (!category) {
      await this.seedCategories(tx, club.country);
      category =
        (await repo.categoryOfPack(tx, "income.duty_buyouts")) ??
        (await repo.contributionCategory(tx));
    }
    const date = this.openDate(desk, buyout.date);
    const entry = await this.record(tx, desk, {
      kind: "deposit",
      date,
      amountMinor: buyout.amountMinor,
      category,
      text: buyout.text,
      payee: null,
      personId: buyout.personId,
      buyoutId: buyout.buyoutId,
      paymentId: buyout.paymentId,
      receiptStatus: "not_needed",
      explanation: null,
      heldMinor: buyout.atDesk || desk.holding === "club_account" ? 0 : buyout.amountMinor,
      by: buyout.by,
      post: buyout.atDesk,
    });
    if (buyout.atDesk) return { voucherId: entry.voucherId };
    const voucherId = await this.post(tx, date, desk.currency, async () => ({
      source: "duty_buyout",
      sourceId: buyout.buyoutId,
      seriesCode: PAYMENT_SERIES,
      date,
      text: buyout.text,
      counterpartPersonId: buyout.personId,
      lines: [
        { role: "bank" as const, amountMinor: buyout.amountMinor },
        ...this.categoryLines(
          club.country,
          category,
          "duty_buyouts",
          -buyout.amountMinor,
          await this.deps.accounting.costCentreForGroupInTx(tx, desk.groupId),
        ),
      ],
    }));
    if (voucherId) await repo.setEntryVoucher(tx, entry.id, voucherId);
    return { voucherId };
  }

  /** A refunded buy-out that was deposited in a desk: taken out again. False: it was not. */
  async refundBuyoutInTx(
    tx: Tx,
    buyoutId: string,
    refund: { id: string; paymentId: string; amountMinor: number; date: string },
  ): Promise<boolean> {
    const original = await repo.entryOfBuyout(tx, buyoutId);
    if (!original) return false;
    const desk = (await repo.desk(tx, original.deskId, true))!;
    const club = await repo.clubFacts(tx);
    const date = this.openDate(desk, refund.date);
    const category = original.categoryId ? await repo.category(tx, original.categoryId) : null;
    const held = desk.holding === "club_account" ? 0 : Math.min(desk.heldMinor, refund.amountMinor);
    const entry = await this.record(tx, desk, {
      kind: "reversal",
      date,
      amountMinor: -refund.amountMinor,
      category,
      text: original.text,
      payee: null,
      personId: original.personId,
      buyoutId,
      paymentId: refund.paymentId,
      refundId: refund.id,
      reverses: original,
      reason: null,
      receiptStatus: "not_needed",
      explanation: null,
      heldMinor: -held,
      by: null,
      post: false,
    });
    if (original.voucherId) {
      const voucherId = await this.post(tx, date, desk.currency, async () => ({
        source: "duty_buyout_refund",
        sourceId: refund.id,
        seriesCode: PAYMENT_SERIES,
        date,
        text: original.text,
        counterpartPersonId: original.personId,
        lines: [
          { role: "bank" as const, amountMinor: -refund.amountMinor },
          ...this.categoryLines(
            club.country,
            category,
            "duty_buyouts",
            refund.amountMinor,
            await this.deps.accounting.costCentreForGroupInTx(tx, desk.groupId),
          ),
        ],
      }));
      if (voucherId) await repo.setEntryVoucher(tx, entry.id, voucherId);
    }
    return true;
  }

  // --- The payments module's handler -----------------------------------------------------------

  private async contributionPaid(
    tx: Tx,
    shareId: string,
    paymentId: string,
    amountMinor: number,
    paidAt: Date,
  ): Promise<void> {
    const s = await repo.share(tx, shareId, true);
    if (!s) return;
    if (await repo.entryOfPayment(tx, paymentId, null)) return;
    const desk = (await repo.desk(tx, s.deskId, true))!;
    const c = (await repo.contribution(tx, s.contributionId))!;
    const club = await repo.clubFacts(tx);
    const date = localDate(paidAt, club.timeZone);
    const category = await repo.contributionCategory(tx);
    // Paid into the club's account: held for a desk kept elsewhere until moved.
    const held = desk.holding === "club_account" ? 0 : amountMinor;
    const entry = await this.record(tx, desk, {
      kind: "contribution",
      date,
      amountMinor,
      category,
      text: c.title,
      payee: null,
      personId: s.personId,
      contributionId: c.id,
      shareId: s.id,
      paymentId,
      receiptStatus: "not_needed",
      explanation: null,
      heldMinor: held,
      by: null,
      post: false,
    });
    await repo.updateShare(tx, s.id, { status: "paid", paid: true });
    await repo.closeIfSettled(tx, c.id);
    const voucherId = await this.post(tx, date, desk.currency, async () => ({
      source: "cash_desk_contribution",
      sourceId: entry.id,
      seriesCode: PAYMENT_SERIES,
      date,
      text: c.title,
      counterpartPersonId: s.personId,
      lines: [
        { role: "bank" as const, amountMinor },
        ...this.categoryLines(
          club.country,
          category,
          "cash_desk_contributions",
          -amountMinor,
          await this.deps.accounting.costCentreForGroupInTx(tx, desk.groupId),
        ),
      ],
    }));
    if (voucherId) await repo.setEntryVoucher(tx, entry.id, voucherId);
    await audit.record(tx, {
      action: "cash_desk_contribution.paid",
      resourceType: "cash_desk_contribution",
      resourceId: c.id,
      changedFields: ["status"],
    });
    await outbox.publish(tx, "cash_desk.contribution_paid", {
      clubId: desk.clubId,
      contributionId: c.id,
      shareId: s.id,
    });
  }

  private async contributionRefunded(
    tx: Tx,
    shareId: string,
    refund: { id: string; paymentId: string; amountMinor: number; refundedAt: Date },
  ): Promise<void> {
    const s = await repo.share(tx, shareId, true);
    if (!s) return;
    if (await repo.entryOfPayment(tx, refund.paymentId, refund.id)) return;
    const original = await repo.entryOfPayment(tx, refund.paymentId, null);
    if (!original) return;
    const desk = (await repo.desk(tx, s.deskId, true))!;
    const club = await repo.clubFacts(tx);
    const date = localDate(refund.refundedAt, club.timeZone);
    const category = original.categoryId ? await repo.category(tx, original.categoryId) : null;
    const held = desk.holding === "club_account" ? 0 : Math.min(desk.heldMinor, refund.amountMinor);
    const entry = await this.record(tx, desk, {
      kind: "reversal",
      date,
      amountMinor: -refund.amountMinor,
      category,
      text: original.text,
      payee: null,
      personId: s.personId,
      contributionId: s.contributionId,
      shareId: s.id,
      paymentId: refund.paymentId,
      refundId: refund.id,
      reverses: original,
      reason: null,
      receiptStatus: "not_needed",
      explanation: null,
      heldMinor: -held,
      by: null,
      post: false,
    });
    await repo.updateShare(tx, s.id, { status: "refunded" });
    if (original.voucherId) {
      const voucherId = await this.post(tx, date, desk.currency, async () => ({
        source: "cash_desk_contribution_refund",
        sourceId: entry.id,
        seriesCode: PAYMENT_SERIES,
        date,
        text: original.text,
        counterpartPersonId: s.personId,
        lines: [
          { role: "bank" as const, amountMinor: -refund.amountMinor },
          ...this.categoryLines(
            club.country,
            category,
            "cash_desk_contributions",
            refund.amountMinor,
            await this.deps.accounting.costCentreForGroupInTx(tx, desk.groupId),
          ),
        ],
      }));
      if (voucherId) await repo.setEntryVoucher(tx, entry.id, voucherId);
    }
    await audit.record(tx, {
      action: "cash_desk_contribution.refunded",
      resourceType: "cash_desk_contribution",
      resourceId: s.contributionId,
      changedFields: ["status"],
    });
  }

  // --- Internals -------------------------------------------------------------------------------

  /**
   * Writes an entry: moves the desk's balance and takes its number (the
   * desk is locked by the caller), then the entry, its receipts, its
   * posting (series K) and the audit event and domain event.
   */
  private async record(
    tx: Tx,
    desk: repo.DeskRow,
    e: {
      kind: repo.EntryRow["kind"];
      date: string;
      amountMinor: number;
      category: repo.CategoryRow | null;
      text: string;
      payee: string | null;
      receiptStatus: repo.EntryRow["receiptStatus"];
      explanation: string | null;
      documentIds?: readonly string[];
      idempotencyKey?: string | null;
      personId?: string | null;
      contributionId?: string | null;
      shareId?: string | null;
      paymentId?: string | null;
      refundId?: string | null;
      transferId?: string | null;
      claimId?: string | null;
      buyoutId?: string | null;
      /** A reversal keeps the project of what it reverses. */
      projectId?: string | null;
      reverses?: repo.EntryRow;
      reason?: string | null;
      heldMinor?: number;
      by: string | null;
      post: boolean;
    },
  ): Promise<repo.EntryRow> {
    const number = await repo.moveBalance(tx, desk.id, e.amountMinor, e.heldMinor ?? 0);
    const id = uuidv7();
    const projectId = e.projectId ?? e.reverses?.projectId ?? null;
    await repo.insertEntry(tx, {
      id,
      deskId: desk.id,
      number,
      date: e.date,
      kind: e.kind,
      amountMinor: e.amountMinor,
      currency: desk.currency,
      categoryId: e.category?.id ?? null,
      text: e.text.slice(0, 200),
      payee: e.payee,
      personId: e.personId ?? null,
      contributionId: e.contributionId ?? null,
      shareId: e.shareId ?? null,
      paymentId: e.paymentId ?? null,
      refundId: e.refundId ?? null,
      transferId: e.transferId ?? null,
      claimId: e.claimId ?? null,
      buyoutId: e.buyoutId ?? null,
      reversesEntryId: e.reverses?.id ?? null,
      reversalReason: e.reason ?? null,
      receiptStatus: e.receiptStatus,
      explanation: e.explanation,
      projectId,
      idempotencyKey: e.idempotencyKey ?? null,
      recordedByPersonId: e.by,
    });
    const documentIds = e.documentIds ?? [];
    await repo.insertReceipts(tx, id, documentIds, e.by);
    if (e.post && e.category) {
      const category = e.category;
      const reverses = e.reverses;
      const voucherId = await this.post(tx, e.date, desk.currency, async () => {
        const club = await repo.clubFacts(tx);
        const centre = await this.deps.accounting.costCentreForGroupInTx(tx, desk.groupId);
        return {
          source: reverses ? "cash_desk_reversal" : "cash_desk_entry",
          sourceId: id,
          seriesCode: DESK_SERIES,
          date: e.date,
          text: `${desk.name} L-${number}: ${e.text}`,
          attachmentDocumentIds: documentIds,
          lines: [
            { ...this.assetOf(desk), amountMinor: e.amountMinor },
            ...this.categoryLines(
              club.country,
              category,
              category.kind === "income" ? "cash_desk_income" : "cash_desk_costs",
              -e.amountMinor,
              centre,
              projectId,
            ),
          ],
        };
      });
      if (voucherId) await repo.setEntryVoucher(tx, id, voucherId);
    }
    await audit.record(tx, {
      action: "cash_desk_entry.recorded",
      resourceType: "cash_desk_entry",
      resourceId: id,
      changedFields: ["amount_minor", "kind"],
    });
    await outbox.publish(tx, "cash_desk.entry_recorded", {
      clubId: desk.clubId,
      deskId: desk.id,
      entryId: id,
    });
    return (await repo.entry(tx, id))!;
  }

  /** The desk's asset account (or the club's bank account for the club's side). */
  private assetOf(desk: repo.DeskRow | null): { accountNumber: string } | { role: PostingRole } {
    if (!desk) return { role: "bank" };
    if (desk.assetAccountNumber) return { accountNumber: desk.assetAccountNumber };
    return { role: desk.holding === "cash" ? "cash" : "bank" };
  }

  /**
   * The category's line (credit negative), with the group's cost centre
   * and the entry's project;
   * a category with VAT splits the VAT out onto its own line.
   */
  private categoryLines(
    country: string,
    category: repo.CategoryRow | null,
    fallback: PostingRole,
    amountMinor: number,
    costCentreId: string | null,
    projectId: string | null = null,
  ): PostingInput["lines"] {
    const target = category?.accountNumber
      ? { accountNumber: category.accountNumber }
      : { role: category?.postingRole ?? fallback };
    const vatCode = category?.vatCode ?? null;
    const known = vatCode
      ? isSupportedCountry(country)
        ? getCountryPack(country).accounting.vatCodes.find((v) => v.code === vatCode)
        : undefined
      : undefined;
    const rate = known?.kind === "exempt" ? 0 : (known?.rate ?? 0);
    const vat = rate > 0 ? Math.round((amountMinor * rate) / (100 + rate)) : 0;
    const lines: PostingInput["lines"][number][] = [
      { ...target, amountMinor: amountMinor - vat, vatCode, costCentreId, projectId },
    ];
    if (vat !== 0 && known?.vatRole) {
      lines.push({ role: known.vatRole as PostingRole, amountMinor: vat, vatCode });
    }
    return lines;
  }

  /** Posts under a savepoint when the books are kept in the desk's currency; never fails. */
  private async post(
    tx: Tx,
    date: string,
    currency: string,
    build: () => PostingInput | Promise<PostingInput>,
  ): Promise<string | null> {
    const book = await this.deps.accounting.bookOnInTx(tx, date);
    if (!book || book.currency !== currency) return null;
    let input: PostingInput | null = null;
    try {
      return await savepoint(tx, async () => {
        input = await build();
        return this.deps.accounting.postInTx(tx, input);
      });
    } catch (error) {
      if (!isDomainError(error)) throw error;
      const failed = input as PostingInput | null;
      this.deps.logger?.warn(
        { source: failed?.source ?? null, sourceId: failed?.sourceId ?? null, code: error.code },
        "cash desk entry not posted",
      );
      return null;
    }
  }

  private async entryViews(
    tx: Tx,
    desk: repo.DeskRow,
    rows: readonly repo.EntryRow[],
  ): Promise<EntryView[]> {
    const ids = rows.map((r) => r.id);
    const receipts = await repo.receiptsOf(tx, ids);
    const documentIds = [...receipts.values()].flat();
    const documents = new Map(
      desk.receiptFolderId && documentIds.length > 0
        ? (await this.deps.documents.receiptsInTx(tx, desk.receiptFolderId, documentIds)).map(
            (d) => [d.id, d],
          )
        : [],
    );
    const reversals = await repo.reversalsOf(tx, ids);
    const projects = await this.projectNames(tx, rows);
    return rows.map((entry) => ({
      project: projects.get(entry.projectId ?? "") ?? null,
      entry,
      receipts: (receipts.get(entry.id) ?? []).flatMap((documentId) => {
        const d = documents.get(documentId);
        return d ? [{ documentId, name: d.name, ready: d.ready }] : [];
      }),
      reversedByEntryId: reversals.get(entry.id) ?? null,
    }));
  }

  /** The projects of these entries, by ID; asked for only when one has any. */
  private async projectNames(
    tx: Tx,
    rows: readonly { projectId: string | null }[],
  ): Promise<Map<string, { id: string; name: string }>> {
    if (!rows.some((r) => r.projectId)) return new Map();
    const objects = (await this.deps.accounting.objectsInTx(tx)) ?? [];
    return new Map(objects.map((o) => [o.id, { id: o.id, name: o.name }]));
  }

  private async checkReceipts(
    tx: Tx,
    desk: repo.DeskRow,
    documentIds: readonly string[],
  ): Promise<void> {
    if (documentIds.length === 0) return;
    const found = desk.receiptFolderId
      ? await this.deps.documents.receiptsInTx(tx, desk.receiptFolderId, documentIds)
      : [];
    if (found.length !== documentIds.length) throw new DomainError("cash_desk_receipt_invalid");
  }

  /** The date, or the day after the reconciliation when that period is closed. */
  private openDate(desk: repo.DeskRow, date: string): string {
    if (!desk.reconciledThrough || date > desk.reconciledThrough) return date;
    return new Date(Date.parse(`${desk.reconciledThrough}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
  }

  private checkDate(desk: repo.DeskRow, date: string): void {
    if (desk.reconciledThrough && date <= desk.reconciledThrough) {
      throw new DomainError("cash_desk_reconciled");
    }
  }

  private async deskOf(tx: Tx, deskId: string): Promise<repo.DeskRow> {
    const desk = await repo.desk(tx, deskId);
    if (!desk) throw new DomainError("not_found");
    return desk;
  }

  private async activeDesk(tx: Tx, deskId: string, lock = false): Promise<repo.DeskRow> {
    const desk = await repo.desk(tx, deskId, lock);
    if (!desk) throw new DomainError("not_found");
    if (desk.status === "closed") throw new DomainError("cash_desk_closed");
    return desk;
  }

  /** The query's period, else the group's season containing today, else the calendar year. */
  private async periodOf(tx: Tx, desk: repo.DeskRow, query: CashDeskPeriodQuery): Promise<Period> {
    if (query.from && query.to) return { from: query.from, to: query.to };
    const club = await repo.clubFacts(tx);
    const today = localDate(this.now(), club.timeZone);
    const season = await repo.groupSeasonOn(tx, desk.groupId, today);
    const year = today.slice(0, 4);
    const base = season ?? { from: `${year}-01-01`, to: `${year}-12-31` };
    return { from: query.from ?? base.from, to: query.to ?? base.to };
  }

  private async totalsOf(
    tx: Tx,
    deskId: string,
    period: Period,
    categories: readonly repo.CategoryRow[],
  ): Promise<CategoryTotal[]> {
    const byId = new Map(categories.map((c) => [c.id, c]));
    return (await repo.categoryTotals(tx, [deskId], period.from, period.to)).flatMap((t) => {
      const c = byId.get(t.categoryId);
      return c
        ? [
            {
              categoryId: c.id,
              kind: c.kind,
              names: c.names,
              totalMinor: c.kind === "cost" ? -t.totalMinor : t.totalMinor,
            },
          ]
        : [];
    });
  }

  /** The country pack's default categories (once per club; renamed ones stay as they are). */
  private async seedCategories(tx: Tx, country: string): Promise<void> {
    const pack = isSupportedCountry(country) ? getCountryPack(country).cashDesks : undefined;
    if (!pack) return;
    await repo.insertCategories(
      tx,
      pack.categories.map((c, i) => ({
        id: uuidv7(),
        kind: c.kind,
        names: c.names,
        accountNumber: c.accountNumber ?? null,
        postingRole: c.role,
        vatCode: pack.exemptVatCode,
        sortOrder: (i + 1) * 10,
        packKey: c.key,
      })),
    );
  }

  private exemptVatCode(country: string): string {
    const pack = isSupportedCountry(country) ? getCountryPack(country) : undefined;
    const code =
      pack?.cashDesks?.exemptVatCode ??
      pack?.accounting.vatCodes.find((v) => v.kind === "exempt")?.code;
    if (!code) throw new DomainError("vat_code_unknown");
    return code;
  }

  private checkVatCode(country: string, kind: "income" | "cost", code: string): void {
    const known = isSupportedCountry(country)
      ? getCountryPack(country).accounting.vatCodes.find((v) => v.code === code)
      : undefined;
    const fits =
      known && (known.kind === "exempt" || known.kind === (kind === "income" ? "output" : "input"));
    if (!fits) throw new DomainError("vat_code_unknown");
  }

  /**
   * The receipt folder's audience: the group's roles holding a cash desk
   * permission and the club's roles holding one (never the whole group).
   */
  private async receiptAudience(
    tx: Tx,
    groupId: string,
  ): Promise<
    (
      | { kind: "group_roles"; groupId: string; roleIds: string[] }
      | { kind: "club_role"; roleId: string }
    )[]
  > {
    const roles = await repo.receiptRoles(tx);
    const groupRoles = roles.filter((r) => r.scope === "group").map((r) => r.id);
    const entries: (
      | { kind: "group_roles"; groupId: string; roleIds: string[] }
      | { kind: "club_role"; roleId: string }
    )[] = [];
    for (let i = 0; i < groupRoles.length; i += GROUP_ROLES_MAX) {
      entries.push({
        kind: "group_roles",
        groupId,
        roleIds: groupRoles.slice(i, i + GROUP_ROLES_MAX),
      });
    }
    for (const r of roles.filter((x) => x.scope === "club")) {
      entries.push({ kind: "club_role", roleId: r.id });
    }
    return entries.slice(0, AUDIENCE_MAX);
  }
}
