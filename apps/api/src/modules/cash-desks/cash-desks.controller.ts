// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8): the treasurer's overview, desks, categories,
// transfers, reconciliations and export; the group's desk for its keepers
// and readers (entries, receipts, contributions, reminders); the families'
// summary when the desk shares it. Behind `finance` (contributions also
// `payments`). People only through the PersonPresenter (ADR 0022); the
// families' summary and the export carry no names, and a cancelled share's
// reason only reaches the keepers and the treasurer.

import {
  type AttachCashDeskReceiptsInput,
  AttachCashDeskReceiptsSchema,
  type CancelCashDeskContributionInput,
  CancelCashDeskContributionSchema,
  type CashDesk,
  type CashDeskCategory,
  type CashDeskCategoryList,
  CashDeskCategoryListSchema,
  CashDeskCategorySchema,
  type CashDeskContribution,
  type CashDeskContributionInput,
  CashDeskContributionInputSchema,
  type CashDeskContributionPage,
  CashDeskContributionPageSchema,
  type CashDeskContributionPreview,
  CashDeskContributionPreviewSchema,
  CashDeskContributionSchema,
  type CashDeskContributionSummary,
  type CashDeskEntriesQuery,
  CashDeskEntriesQuerySchema,
  type CashDeskEntry,
  cashDeskEntryLabel,
  type CashDeskEntryPage,
  CashDeskEntryPageSchema,
  CashDeskEntrySchema,
  type CashDeskExportQuery,
  CashDeskExportQuerySchema,
  type CashDeskFamilySummary,
  CashDeskFamilySummarySchema,
  type CashDeskOverview,
  type CashDeskOverviewQuery,
  CashDeskOverviewQuerySchema,
  CashDeskOverviewSchema,
  type CashDeskPeriodQuery,
  CashDeskPeriodQuerySchema,
  type CashDeskReceiptLink,
  CashDeskReceiptLinkSchema,
  type CashDeskReceiptUpload,
  CashDeskReceiptUploadSchema,
  type CashDeskReconciliation,
  type CashDeskReconciliationPage,
  CashDeskReconciliationPageSchema,
  CashDeskReconciliationSchema,
  type CashDeskReminderResult,
  CashDeskReminderResultSchema,
  CashDeskSchema,
  type CashDeskTransfer,
  CashDeskTransferSchema,
  ClubParamsSchema,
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
  GROUP_KINDS_WITH_REACH,
  type GroupCashDesk,
  GroupCashDeskSchema,
  GroupParamsSchema,
  type MoneySummary,
  MoneySummarySchema,
  type PageQuery,
  PageQuerySchema,
  type PersonSummary,
  type ReverseCashDeskEntryInput,
  ReverseCashDeskEntrySchema,
  type StartCashDeskReceiptUploadInput,
  StartCashDeskReceiptUploadSchema,
  type UpdateCashDeskCategoryInput,
  UpdateCashDeskCategorySchema,
  type UpdateCashDeskInput,
  UpdateCashDeskSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  canManageCashDesk,
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { DocumentsService } from "../documents/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type * as repo from "./cash-desks.repository.ts";
import { CashDesksService, type EntryView } from "./cash-desks.service.ts";

const TAGS = ["cash-desks"];

const DeskParamsSchema = z.object({ clubId: z.uuid(), deskId: z.uuid() });
const GroupDeskParamsSchema = z.object({ clubId: z.uuid(), groupId: z.uuid() });
const EntryParamsSchema = DeskParamsSchema.extend({ entryId: z.uuid() });
const ContributionParamsSchema = DeskParamsSchema.extend({ contributionId: z.uuid() });
const ReceiptParamsSchema = DeskParamsSchema.extend({ documentId: z.uuid() });
const ReceiptVersionParamsSchema = ReceiptParamsSchema.extend({ versionId: z.uuid() });
const CategoryParamsSchema = z.object({ clubId: z.uuid(), categoryId: z.uuid() });
type DeskParams = z.infer<typeof DeskParamsSchema>;
type EntryParams = z.infer<typeof EntryParamsSchema>;
type ContributionParams = z.infer<typeof ContributionParamsSchema>;
type ReceiptParams = z.infer<typeof ReceiptParamsSchema>;
type ReceiptVersionParams = z.infer<typeof ReceiptVersionParamsSchema>;

/** A CSV cell: quoted when needed; text never read as a formula (amounts stay numbers). */
function csvCell(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (minor: number) => (minor / 100).toFixed(2);

function toDesk(row: repo.DeskRow): CashDesk {
  return {
    id: row.id,
    groupId: row.groupId,
    groupName: row.groupName,
    name: row.name,
    status: row.status,
    holding: row.holding,
    assetAccountNumber: row.assetAccountNumber,
    currency: row.currency,
    balanceMinor: row.balanceMinor,
    heldMinor: row.heldMinor,
    owedMinor: row.owedMinor,
    sharesSummary: row.sharesSummary,
    reconciledThrough: row.reconciledThrough,
    closedAt: row.closedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toCategory(row: repo.CategoryRow): CashDeskCategory {
  return {
    id: row.id,
    kind: row.kind,
    names: row.names,
    accountNumber: row.accountNumber,
    postingRole: row.postingRole,
    vatCode: row.vatCode,
    active: row.active,
    sortOrder: row.sortOrder,
    packKey: row.packKey,
  };
}

function toContributionSummary(row: repo.ContributionRow): CashDeskContributionSummary {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    amountMinor: row.amountMinor,
    currency: row.currency,
    dueDate: row.dueDate,
    status: row.status,
    shares: row.shares,
    paid: row.paid,
    cancelled: row.cancelled,
    open: row.open,
    lastRemindedOn: row.lastRemindedOn,
    createdAt: row.createdAt.toISOString(),
  };
}

function toTransfer(row: repo.TransferRow): CashDeskTransfer {
  return {
    id: row.id,
    fromDeskId: row.fromDeskId,
    toDeskId: row.toDeskId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    date: row.date,
    text: row.text,
    held: row.held,
    owed: row.owed,
    fromEntryId: row.fromEntryId,
    toEntryId: row.toEntryId,
    voucherId: row.voucherId,
    createdAt: row.createdAt.toISOString(),
  };
}

@Controller()
export class CashDesksController {
  private readonly desks: CashDesksService;
  private readonly documents: DocumentsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    desks: CashDesksService,
    documents: DocumentsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.desks = desks;
    this.documents = documents;
    this.people = people;
    this.presenter = presenter;
  }

  /** The people the caller may see among these, in one club. */
  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null)[],
  ): Promise<Map<string, PersonSummary>> {
    const unique = [...new Set(ids.filter((id): id is string => id !== null))];
    if (unique.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), unique);
    const shown = await this.presenter.present(authz, clubId, rows);
    return new Map(shown.map((p) => [p.id, p]));
  }

  private async toEntries(
    authz: RequestAuthorization,
    clubId: string,
    views: readonly EntryView[],
  ): Promise<CashDeskEntry[]> {
    const persons = await this.persons(
      authz,
      clubId,
      views.flatMap((v) => [v.entry.personId, v.entry.recordedByPersonId]),
    );
    return views.map(({ entry, receipts, project, reversedByEntryId }) => ({
      id: entry.id,
      deskId: entry.deskId,
      number: entry.number,
      label: cashDeskEntryLabel(entry.number),
      date: entry.date,
      kind: entry.kind,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      categoryId: entry.categoryId,
      text: entry.text,
      payee: entry.payee,
      person: entry.personId ? (persons.get(entry.personId) ?? null) : null,
      contributionId: entry.contributionId,
      claimId: entry.claimId,
      buyoutId: entry.buyoutId,
      receiptStatus: entry.receiptStatus,
      explanation: entry.explanation,
      receipts,
      voucherId: entry.voucherId,
      project,
      reversesEntryId: entry.reversesEntryId,
      reversedByEntryId,
      reversalReason: entry.reversalReason,
      recordedBy: entry.recordedByPersonId ? (persons.get(entry.recordedByPersonId) ?? null) : null,
      createdAt: entry.createdAt.toISOString(),
    }));
  }

  private async toReconciliations(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly repo.ReconciliationRow[],
  ): Promise<CashDeskReconciliation[]> {
    const persons = await this.persons(
      authz,
      clubId,
      rows.map((r) => r.byPersonId),
    );
    return rows.map((r) => ({
      id: r.id,
      deskId: r.deskId,
      throughDate: r.throughDate,
      statementMinor: r.statementMinor,
      deskBalanceMinor: r.deskBalanceMinor,
      differenceMinor: r.differenceMinor,
      note: r.note,
      by: r.byPersonId ? (persons.get(r.byPersonId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** The desk the request is about; the path's desk must be the resource's. */
  private desk(authz: RequestAuthorization) {
    return resourceOf(authz, "cash_desk");
  }

  // --- The treasurer ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks",
    summary: "Every desk's balance, the period's income and costs, held money, missing receipts",
    tags: TAGS,
    access: { permission: "club.cash_desks.read", resource: "club" },
    request: { params: ClubParamsSchema, query: CashDeskOverviewQuerySchema },
    response: CashDeskOverviewSchema,
  })
  @RequiresEntitlement("finance")
  async overview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: CashDeskOverviewQuery,
  ): Promise<CashDeskOverview> {
    const view = await this.desks.overview(tenantContext(authz, params.clubId), query);
    return {
      period: view.period,
      items: view.rows.map((r) => ({
        desk: toDesk(r.desk),
        incomeMinor: r.incomeMinor,
        costsMinor: r.costsMinor,
        missingReceipts: r.missingReceipts,
        lastReconciliation: r.lastReconciliation,
      })),
      nextCursor: view.nextCursor,
      totals: view.totals,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks",
    summary: "Creates a group's cash desk with its holding, account and opening balance",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateCashDeskSchema },
    response: CashDeskSchema,
    status: 201,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateCashDeskInput,
  ): Promise<CashDesk> {
    return toDesk(await this.desks.createDesk(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/cash-desks/:deskId",
    summary: "Changes a desk's holding, account or sharing, or closes it at a zero balance",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: DeskParamsSchema, body: UpdateCashDeskSchema },
    response: CashDeskSchema,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Body() body: UpdateCashDeskInput,
  ): Promise<CashDesk> {
    return toDesk(
      await this.desks.updateDesk(tenantContext(authz, params.clubId), params.deskId, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desk-transfers",
    summary: "Moves money between desks, a desk and the club, or held money to a desk",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateCashDeskTransferSchema },
    response: CashDeskTransferSchema,
    status: 201,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async transfer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateCashDeskTransferInput,
  ): Promise<CashDeskTransfer> {
    return toTransfer(await this.desks.transfer(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/reconciliations",
    summary: "Reconciles a desk through a date against the statement or the counted cash",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: DeskParamsSchema, body: CreateCashDeskReconciliationSchema },
    response: CashDeskReconciliationSchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async reconcile(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Body() body: CreateCashDeskReconciliationInput,
  ): Promise<CashDeskReconciliation> {
    const row = await this.desks.reconcile(
      tenantContext(authz, params.clubId),
      params.deskId,
      body,
    );
    return (await this.toReconciliations(authz, params.clubId, [row]))[0]!;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId/reconciliations",
    summary: "A desk's reconciliations, latest first",
    tags: TAGS,
    access: { permission: "club.cash_desks.read", resource: "club" },
    request: { params: DeskParamsSchema, query: PageQuerySchema },
    response: CashDeskReconciliationPageSchema,
  })
  @RequiresEntitlement("finance")
  async reconciliations(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Query() query: PageQuery,
  ): Promise<CashDeskReconciliationPage> {
    const page = await this.desks.reconciliations(
      tenantContext(authz, params.clubId),
      params.deskId,
      query.cursor ?? null,
      query.limit,
    );
    return {
      items: await this.toReconciliations(authz, params.clubId, page.items),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/export",
    summary: "CSV of the entries per desk and period, without names",
    tags: TAGS,
    access: { permission: "club.cash_desks.read", resource: "club" },
    request: { params: ClubParamsSchema, query: CashDeskExportQuerySchema },
    response: z.string(),
    responseType: "text/csv",
  })
  @RequiresEntitlement("finance")
  async export(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: CashDeskExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const result = await this.desks.exportRows(tenantContext(authz, params.clubId), query);
    const categories = new Map(result.categories.map((c) => [c.id, c]));
    const rows: string[][] = [
      [
        "desk",
        "entry",
        "date",
        "kind",
        "category",
        "text",
        "payee",
        "currency",
        "amount",
        "receipt",
        "voucher",
        "reverses",
        "project",
      ],
      ...result.rows.map((r) => [
        r.deskName,
        cashDeskEntryLabel(r.number),
        r.date,
        r.kind,
        (r.categoryId && categories.get(r.categoryId)?.names.sv) ?? "",
        r.text,
        r.payee ?? "",
        r.currency,
        amount(r.amountMinor),
        r.receiptStatus,
        r.voucherId ?? "",
        r.reversesEntryId ?? "",
        result.projects.get(r.projectId ?? "")?.name ?? "",
      ]),
    ];
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header(
      "content-disposition",
      `attachment; filename="cash-desks-${query.from}-${query.to}.csv"`,
    );
    void reply.header("cache-control", "no-store");
    return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  // --- Categories ------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desk-categories",
    summary: "The club's cash desk categories",
    tags: TAGS,
    access: { permission: "club.cash_desks.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: CashDeskCategoryListSchema,
  })
  @RequiresEntitlement("finance")
  async categories(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<CashDeskCategoryList> {
    const rows = await this.desks.categories(tenantContext(authz, params.clubId));
    return { items: rows.map(toCategory) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desk-categories",
    summary: "Adds a category with its account and VAT code",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateCashDeskCategorySchema },
    response: CashDeskCategorySchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async createCategory(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateCashDeskCategoryInput,
  ): Promise<CashDeskCategory> {
    return toCategory(await this.desks.createCategory(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/cash-desk-categories/:categoryId",
    summary: "Renames, re-accounts or deactivates a category",
    tags: TAGS,
    access: { permission: "club.cash_desks.manage", resource: "club" },
    request: { params: CategoryParamsSchema, body: UpdateCashDeskCategorySchema },
    response: CashDeskCategorySchema,
  })
  @RequiresEntitlement("finance")
  async updateCategory(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof CategoryParamsSchema>,
    @Body() body: UpdateCashDeskCategoryInput,
  ): Promise<CashDeskCategory> {
    return toCategory(
      await this.desks.updateCategory(tenantContext(authz, params.clubId), params.categoryId, body),
    );
  }

  // --- The group's desk ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/groups/:groupId/cash-desk",
    summary: "The group's desk: balance, the period's figures per category, open contributions",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: GroupDeskParamsSchema, query: CashDeskPeriodQuerySchema },
    response: GroupCashDeskSchema,
  })
  @RequiresEntitlement("finance")
  async groupDesk(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupDeskParamsSchema>,
    @Query() query: CashDeskPeriodQuery,
  ): Promise<GroupCashDesk> {
    const resource = this.desk(authz);
    const view = await this.desks.groupDesk(
      tenantContext(authz, params.clubId),
      resource.deskId,
      query,
    );
    return {
      desk: toDesk(view.desk),
      period: view.period,
      totals: view.totals,
      openContributions: view.openContributions.map(toContributionSummary),
      categories: view.categories.map(toCategory),
      projects: view.projects,
      lastReconciliation: view.lastReconciliation,
      canManage: canManageCashDesk(authz.actor, resource),
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId",
    summary: "A desk with its balance and holding (a voucher's or an entry's link)",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: DeskParamsSchema },
    response: CashDeskSchema,
  })
  @RequiresEntitlement("finance")
  async deskById(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
  ): Promise<CashDesk> {
    return toDesk(await this.desks.desk(tenantContext(authz, params.clubId), params.deskId));
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/groups/:groupId/cash-desk/summary",
    summary: "The families' view: the balance and the totals per category, when shared",
    tags: TAGS,
    access: { permission: "cash_desk.summary.read", resource: "cash_desk" },
    request: { params: GroupDeskParamsSchema, query: CashDeskPeriodQuerySchema },
    response: CashDeskFamilySummarySchema,
  })
  @RequiresEntitlement("finance")
  async summary(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupDeskParamsSchema>,
    @Query() query: CashDeskPeriodQuery,
  ): Promise<CashDeskFamilySummary> {
    const view = await this.desks.familySummary(
      tenantContext(authz, params.clubId),
      this.desk(authz).deskId,
      query,
    );
    return {
      deskId: view.desk.id,
      name: view.desk.name,
      currency: view.desk.currency,
      balanceMinor: view.desk.balanceMinor,
      period: view.period,
      totals: view.totals,
    };
  }

  // --- A section's or collection's money (P3.20) ----------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/money-summary",
    summary:
      "A section's or collection's money, read only: its groups' desks and cost centres (409 for other kinds)",
    tags: TAGS,
    access: { permission: "group.money_summary.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: MoneySummarySchema,
  })
  @RequiresEntitlement("finance")
  async moneySummary(@CurrentAuthorization() authz: RequestAuthorization): Promise<MoneySummary> {
    const group = resourceOf(authz, "group");
    if (!group.groupKind || !GROUP_KINDS_WITH_REACH.includes(group.groupKind)) {
      throw new DomainError("not_for_group_kind");
    }
    // The books' figures for those who read the books (the treasurer, the chair, ...).
    const books =
      authz.actor.holds("club.accounting.read", group.clubId) ||
      authz.actor.holds("club.accounting.manage", group.clubId) ||
      authz.actor.holds("club.accounting.close", group.clubId);
    const view = await this.desks.moneySummary(tenantContext(authz, group.clubId), group.groupId, {
      books,
    });
    return {
      groups: view.groups.map((g) => ({
        group: { id: g.groupId, name: g.groupName, kind: g.groupKind },
        cashDesk: g.desk,
        books: g.books
          ? {
              costCentreId: g.books.costCentreId,
              code: g.books.code,
              incomeMinor: g.books.incomeMinor,
              costMinor: g.books.costMinor,
            }
          : null,
      })),
      totals: {
        cashDesks: view.deskTotals,
        books: view.books
          ? {
              currency: view.books.year.currency,
              incomeMinor: view.books.incomeMinor,
              costMinor: view.books.costMinor,
            }
          : null,
      },
      fiscalYear: view.books
        ? {
            id: view.books.year.id,
            startsOn: view.books.year.startsOn,
            endsOn: view.books.year.endsOn,
          }
        : null,
    };
  }

  // --- Entries ---------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId/entries",
    summary: "A desk's entries, latest first; by period, kind, category or missing receipt",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: DeskParamsSchema, query: CashDeskEntriesQuerySchema },
    response: CashDeskEntryPageSchema,
  })
  @RequiresEntitlement("finance")
  async entries(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Query() query: CashDeskEntriesQuery,
  ): Promise<CashDeskEntryPage> {
    const page = await this.desks.entries(
      tenantContext(authz, params.clubId),
      params.deskId,
      query,
    );
    return {
      items: await this.toEntries(authz, params.clubId, page.items),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/entries",
    summary: "Records a deposit or a cost, with receipts or an explanation",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: DeskParamsSchema, body: CreateCashDeskEntrySchema },
    response: CashDeskEntrySchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async record(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Body() body: CreateCashDeskEntryInput,
  ): Promise<CashDeskEntry> {
    const view = await this.desks.recordEntry(
      tenantContext(authz, params.clubId),
      params.deskId,
      body,
    );
    return (await this.toEntries(authz, params.clubId, [view]))[0]!;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/entries/:entryId/reversal",
    summary: "Reverses an entry: the keeper's own on the day, else the treasurer's (MFA)",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: EntryParamsSchema, body: ReverseCashDeskEntrySchema },
    response: CashDeskEntrySchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async reverse(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: EntryParams,
    @Body() body: ReverseCashDeskEntryInput,
  ): Promise<CashDeskEntry> {
    const actor = authz.actor;
    const view = await this.desks.reverseEntry(
      tenantContext(authz, params.clubId),
      params.deskId,
      params.entryId,
      body,
      {
        treasurer: !actor.onBehalfOf && actor.holds("club.cash_desks.manage", params.clubId),
        mfa: actor.mfa,
      },
    );
    return (await this.toEntries(authz, params.clubId, [view]))[0]!;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/entries/:entryId/receipts",
    summary: "Adds receipts (or an explanation instead) to an entry later",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: EntryParamsSchema, body: AttachCashDeskReceiptsSchema },
    response: CashDeskEntrySchema,
  })
  @RequiresEntitlement("finance")
  async attach(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: EntryParams,
    @Body() body: AttachCashDeskReceiptsInput,
  ): Promise<CashDeskEntry> {
    const view = await this.desks.attachReceipts(
      tenantContext(authz, params.clubId),
      params.deskId,
      params.entryId,
      body,
    );
    return (await this.toEntries(authz, params.clubId, [view]))[0]!;
  }

  // --- Receipts --------------------------------------------------------------------------------

  /** The desk's receipt folder (created with the desk). */
  private receiptFolder(authz: RequestAuthorization): string {
    const folderId = this.desk(authz).receiptFolderId;
    if (!folderId) throw new DomainError("not_found");
    return folderId;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/receipt-uploads",
    summary: "A pre-signed upload of a receipt (JPEG, PNG or PDF) into the desk's receipt folder",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: DeskParamsSchema, body: StartCashDeskReceiptUploadSchema },
    response: CashDeskReceiptUploadSchema,
    status: 201,
  })
  @RequiresEntitlement("finance")
  async startReceiptUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Body() body: StartCashDeskReceiptUploadInput,
  ): Promise<CashDeskReceiptUpload> {
    const upload = await this.documents.startReceiptUpload(
      tenantContext(authz, params.clubId),
      this.receiptFolder(authz),
      body,
    );
    return { ...upload, uploadExpiresAt: upload.uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/receipts/:documentId/versions/:versionId/uploaded",
    summary: "The receipt is uploaded: it is scanned before it can be read",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: ReceiptVersionParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("finance")
  async receiptUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReceiptVersionParams,
  ): Promise<null> {
    await this.documents.receiptUploaded(
      tenantContext(authz, params.clubId),
      this.receiptFolder(authz),
      params.documentId,
      params.versionId,
    );
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId/receipts/:documentId/download",
    summary: "A short-lived link to a receipt of the desk",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: ReceiptParamsSchema },
    response: CashDeskReceiptLinkSchema,
  })
  @RequiresEntitlement("finance")
  async downloadReceipt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReceiptParams,
  ): Promise<CashDeskReceiptLink> {
    const link = await this.documents.downloadReceipt(
      tenantContext(authz, params.clubId),
      this.receiptFolder(authz),
      params.documentId,
    );
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  // --- Contributions ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId/contributions",
    summary: "The desk's contributions, latest first",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: DeskParamsSchema, query: PageQuerySchema },
    response: CashDeskContributionPageSchema,
  })
  @RequiresEntitlement("finance")
  async contributions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Query() query: PageQuery,
  ): Promise<CashDeskContributionPage> {
    const page = await this.desks.contributions(
      tenantContext(authz, params.clubId),
      params.deskId,
      query.cursor ?? null,
      query.limit,
    );
    return { items: page.items.map(toContributionSummary), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/contributions",
    summary: "Previews a contribution or, confirmed, asks every recipient for it",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: DeskParamsSchema, body: CashDeskContributionInputSchema },
    response: CashDeskContributionPreviewSchema,
    status: 200,
  })
  @RequiresEntitlement("finance", "payments")
  async contribute(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: DeskParams,
    @Body() body: CashDeskContributionInput,
  ): Promise<CashDeskContributionPreview> {
    const preview = await this.desks.contribute(
      tenantContext(authz, params.clubId),
      params.deskId,
      body,
    );
    const persons = await this.persons(authz, params.clubId, [
      ...preview.recipients.flatMap((r) => [r.personId, r.payerPersonId]),
      ...preview.withoutPayer,
    ]);
    const recipients = preview.recipients.flatMap((r) => {
      const person = persons.get(r.personId);
      return person
        ? [{ person, payer: r.payerPersonId ? (persons.get(r.payerPersonId) ?? null) : null }]
        : [];
    });
    const withoutPayer = preview.withoutPayer.flatMap((id) => persons.get(id) ?? []);
    return {
      contributionId: preview.contributionId,
      currency: preview.currency,
      amountMinor: preview.amountMinor,
      recipients,
      withoutPayer,
      hidden:
        preview.recipients.length -
        recipients.length +
        (preview.withoutPayer.length - withoutPayer.length),
      totalMinor: preview.amountMinor * preview.recipients.length,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/cash-desks/:deskId/contributions/:contributionId",
    summary: "A contribution with its shares, paid and open",
    tags: TAGS,
    access: { permission: "group.cash_desk.read", resource: "cash_desk" },
    request: { params: ContributionParamsSchema },
    response: CashDeskContributionSchema,
  })
  @RequiresEntitlement("finance")
  async contribution(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ContributionParams,
  ): Promise<CashDeskContribution> {
    const view = await this.desks.contribution(
      tenantContext(authz, params.clubId),
      params.deskId,
      params.contributionId,
    );
    return this.toContribution(authz, params.clubId, view);
  }

  private async toContribution(
    authz: RequestAuthorization,
    clubId: string,
    view: { contribution: repo.ContributionRow; shares: repo.ShareRow[] },
  ): Promise<CashDeskContribution> {
    // A cancelled share's reason may reveal hardship: the keepers and the treasurer only.
    const keeper = canManageCashDesk(authz.actor, this.desk(authz));
    const persons = await this.persons(
      authz,
      clubId,
      view.shares.map((s) => s.personId),
    );
    const shareList = view.shares.flatMap((s) => {
      const person = persons.get(s.personId);
      return person
        ? [
            {
              id: s.id,
              person,
              status: s.status,
              paidAt: s.paidAt?.toISOString() ?? null,
              cancelledAt: s.cancelledAt?.toISOString() ?? null,
              cancellationReason: keeper ? s.cancellationReason : null,
            },
          ]
        : [];
    });
    return {
      ...toContributionSummary(view.contribution),
      deskId: view.contribution.deskId,
      shareList,
      hidden: view.shares.length - shareList.length,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/contributions/:contributionId/reminders",
    summary: "Reminds the payers of the unpaid shares (at most once a day)",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: ContributionParamsSchema },
    response: CashDeskReminderResultSchema,
    status: 200,
  })
  @RequiresEntitlement("finance", "payments")
  async remind(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ContributionParams,
  ): Promise<CashDeskReminderResult> {
    const reminded = await this.desks.remind(
      tenantContext(authz, params.clubId),
      params.deskId,
      params.contributionId,
    );
    return { reminded };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/cash-desks/:deskId/contributions/:contributionId/cancellations",
    summary: "Cancels one person's share (with a reason) or the whole contribution",
    tags: TAGS,
    access: { permission: "group.cash_desk.manage", resource: "cash_desk" },
    request: { params: ContributionParamsSchema, body: CancelCashDeskContributionSchema },
    response: CashDeskContributionSchema,
    status: 200,
  })
  @RequiresEntitlement("finance", "payments")
  async cancel(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ContributionParams,
    @Body() body: CancelCashDeskContributionInput,
  ): Promise<CashDeskContribution> {
    const view = await this.desks.cancel(
      tenantContext(authz, params.clubId),
      params.deskId,
      params.contributionId,
      body,
    );
    return this.toContribution(authz, params.clubId, view);
  }
}
