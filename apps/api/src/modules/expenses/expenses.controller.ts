// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims and attestation (P2.5 part B, P3.9, ADR 0048): the caller's
// claimable drives and claims ("Mina utlägg"), receipts, the attesters'
// queue, the decision, a claim paid by hand and the CSV export of approved claims. The `finance` feature.
// Claimants, attesters and the export's names go through the
// PersonPresenter (ADR 0022).

import {
  type ClaimableDrives,
  ClaimableDrivesSchema,
  ClubParamsSchema,
  type CreateExpenseClaimInput,
  CreateExpenseClaimSchema,
  type DecideExpenseClaimInput,
  DecideExpenseClaimSchema,
  type ExpenseClaim,
  type ExpenseClaimPage,
  ExpenseClaimPageSchema,
  ExpenseClaimParamsSchema,
  type ExpenseClaimQuery,
  ExpenseClaimQuerySchema,
  ExpenseClaimReceiptParamsSchema,
  ExpenseClaimSchema,
  type ExpenseExportQuery,
  ExpenseExportQuerySchema,
  ExpenseReceiptVersionParamsSchema,
  type MyExpenseClaimQuery,
  MyExpenseClaimQuerySchema,
  type PayExpenseClaimInput,
  PayExpenseClaimSchema,
  type PersonSummary,
  type SetClaimAccountingInput,
  SetClaimAccountingSchema,
  type StartExpenseReceiptUploadInput,
  StartExpenseReceiptUploadSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import { type AttestScope, type ClaimView, ExpensesService } from "./expenses.service.ts";
import { PayoutsService } from "./payouts.service.ts";

const TAGS = ["expenses"];

/** A CSV cell: quoted when needed; text never read as a formula (amounts stay numbers). */
function csvCell(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (minor: number) => (minor / 100).toFixed(2);

const ClaimCreatedSchema = z.object({ id: z.uuid() }).openapi("ExpenseClaimCreated");
const ClaimableQuerySchema = z.object({ clubId: z.uuid() });
const ReceiptUploadSchema = z
  .object({
    documentId: z.uuid(),
    versionId: z.uuid(),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: z.iso.datetime(),
  })
  .openapi("ExpenseReceiptUpload");
const ReceiptLinkSchema = z
  .object({ url: z.string(), expiresAt: z.iso.datetime() })
  .openapi("ExpenseReceiptLink");

@Controller()
export class ExpensesController {
  private readonly expenses: ExpensesService;
  private readonly payouts: PayoutsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    expenses: ExpensesService,
    payouts: PayoutsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.expenses = expenses;
    this.payouts = payouts;
    this.people = people;
    this.presenter = presenter;
  }

  /** Whom the caller may attest for in the club: every group, or these. */
  private scope(authz: RequestAuthorization, clubId: string): AttestScope {
    if (!authz.actor.onBehalfOf && authz.actor.holds("club.expenses.attest", clubId)) {
      return { club: true };
    }
    if (authz.actor.onBehalfOf) return { club: false, groupIds: [], ownedGroupIds: [] };
    return {
      club: false,
      groupIds: authz.actor.groupsHolding("group.expenses.attest", clubId),
      // Owners attest their groups and the groups under them.
      ownedGroupIds: authz.actor.relationships.ownedGroups
        .filter((o) => o.clubId === clubId)
        .map((o) => o.groupId),
    };
  }

  /** Whose claims the caller may read: also every claim for those who pay or read the books. */
  private readScope(authz: RequestAuthorization, clubId: string): AttestScope {
    const { actor } = authz;
    return !actor.onBehalfOf &&
      (actor.holds("club.expenses.pay", clubId) ||
        actor.holds("club.accounting.read", clubId) ||
        actor.holds("club.accounting.audit", clubId))
      ? { club: true }
      : this.scope(authz, clubId);
  }

  /** Who chooses what a claim is booked on: its attesters, and those who pay or keep the books. */
  private accountingScope(authz: RequestAuthorization, clubId: string): AttestScope {
    const { actor } = authz;
    return !actor.onBehalfOf &&
      (actor.holds("club.expenses.pay", clubId) || actor.holds("club.accounting.manage", clubId))
      ? { club: true }
      : this.scope(authz, clubId);
  }

  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null)[],
  ): Promise<Map<string, PersonSummary>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), unique);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private toClaim(
    { claim: c, receipts, cashDesk, project, costCentre, accountingOpen }: ClaimView,
    persons: Map<string, PersonSummary>,
    canDecide: boolean,
    canSetAccounting = false,
  ): ExpenseClaim {
    return {
      id: c.id,
      clubId: c.clubId,
      ...(c.clubName === undefined ? {} : { clubName: c.clubName }),
      kind: c.kind,
      claimant: persons.get(c.claimantPersonId) ?? null,
      groupId: c.groupId,
      groupName: c.groupName,
      activityId: c.activityId,
      amountMinor: c.amountMinor,
      currency: c.currency,
      status: c.status,
      routedTo: (c.routedToPersonId && persons.get(c.routedToPersonId)) || null,
      decidedBy: (c.decidedByPersonId && persons.get(c.decidedByPersonId)) || null,
      decidedAt: c.decidedAt?.toISOString() ?? null,
      reason: c.reason,
      createdAt: c.createdAt.toISOString(),
      lines: c.lines,
      canDecide,
      receiptStatus: c.receiptStatus,
      explanation: c.explanation,
      receipts,
      chargeCashDesk: c.chargeCashDesk,
      cashDesk: canDecide ? cashDesk : null,
      payoutBatchId: c.payoutBatchId,
      paidOn: c.paidOn,
      project,
      costCentre,
      canSetAccounting: canSetAccounting && accountingOpen,
    };
  }

  // --- The claimant's own -----------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/expense-claims/claimable",
    summary: "My drives in a club not yet claimed, its mileage rate and its cost categories",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: ClaimableQuerySchema },
    response: ClaimableDrivesSchema,
  })
  async claimable(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: { clubId: string },
  ): Promise<ClaimableDrives> {
    const result = await this.expenses.claimable({ ...authz.context, clubId: query.clubId });
    return {
      clubId: query.clubId,
      currency: result.currency,
      mileageRate: result.mileageRate,
      categories: result.categories,
      projects: result.projects,
      drives: result.drives.map((d) => ({
        offerId: d.offerId,
        activityId: d.activityId,
        activityTitle: d.activityTitle,
        startsAt: d.startsAt.toISOString(),
        groupIds: d.groupIds,
        direction: d.direction,
        distanceKm: d.distanceKm,
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "me/expense-claims",
    summary: "Claims my drives (mileage) or purchases with receipts (the finance feature)",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: CreateExpenseClaimSchema },
    response: ClaimCreatedSchema,
    status: 201,
  })
  create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateExpenseClaimInput,
  ): Promise<{ id: string }> {
    return this.expenses.createClaim(authz.context, body);
  }

  @Endpoint({
    method: "GET",
    path: "me/expense-claims",
    summary: "Mina utlägg: my claims across my clubs, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: MyExpenseClaimQuerySchema },
    response: ExpenseClaimPageSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MyExpenseClaimQuery,
  ): Promise<ExpenseClaimPage> {
    const page = await this.expenses.myClaims(authz.context, query);
    const me = authz.actor.personId;
    const byClub = new Map<string, string[]>();
    for (const { claim: c } of page.items) {
      const ids = byClub.get(c.clubId) ?? [];
      ids.push(me, ...[c.decidedByPersonId, c.routedToPersonId].filter((id): id is string => !!id));
      byClub.set(c.clubId, ids);
    }
    const persons = new Map<string, Map<string, PersonSummary>>();
    for (const [clubId, ids] of byClub) persons.set(clubId, await this.persons(authz, clubId, ids));
    return {
      items: page.items.map((view) =>
        this.toClaim(
          { ...view, claim: { ...view.claim, claimantPersonId: me } },
          persons.get(view.claim.clubId) ?? new Map<string, PersonSummary>(),
          false,
        ),
      ),
      nextCursor: page.nextCursor,
    };
  }

  // --- Receipts ---------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/expense-claims/receipt-uploads",
    summary: "A pre-signed upload of a receipt (JPEG, PNG or PDF) for a claim to come",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ClubParamsSchema, body: StartExpenseReceiptUploadSchema },
    response: ReceiptUploadSchema,
    status: 201,
  })
  async startReceiptUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: StartExpenseReceiptUploadInput,
  ): Promise<z.infer<typeof ReceiptUploadSchema>> {
    await this.expenses.requireFinance(params.clubId);
    const upload = await this.expenses.startReceiptUpload(
      { ...authz.context, clubId: params.clubId },
      body,
    );
    return { ...upload, uploadExpiresAt: upload.uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/expense-claims/receipts/:documentId/versions/:versionId/uploaded",
    summary: "My receipt is uploaded: it is scanned before it can be read",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ExpenseReceiptVersionParamsSchema },
    response: z.null(),
    status: 204,
  })
  async receiptUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ExpenseReceiptVersionParamsSchema>,
  ): Promise<null> {
    await this.expenses.requireFinance(params.clubId);
    await this.expenses.receiptUploaded(
      { ...authz.context, clubId: params.clubId },
      params.documentId,
      params.versionId,
    );
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/expense-claims/:claimId/receipts/:documentId/download",
    summary: "A short-lived link to a claim's receipt: its claimant, attesters and payers",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ExpenseClaimReceiptParamsSchema },
    response: ReceiptLinkSchema,
  })
  async downloadReceipt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ExpenseClaimReceiptParamsSchema>,
  ): Promise<z.infer<typeof ReceiptLinkSchema>> {
    await this.expenses.requireFinance(params.clubId);
    const link = await this.expenses.downloadReceipt(
      { ...authz.context, clubId: params.clubId },
      this.readScope(authz, params.clubId),
      params.claimId,
      params.documentId,
    );
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  // --- The attesters' ----------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/expense-claims",
    summary: "Claims to attest: the club's for its attesters, a group's for the group's",
    tags: TAGS,
    access: { permission: "club.expenses.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ExpenseClaimQuerySchema },
    response: ExpenseClaimPageSchema,
  })
  @RequiresEntitlement("finance")
  async queue(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: ExpenseClaimQuery,
  ): Promise<ExpenseClaimPage> {
    // A payer reads every claim and decides only what they attest.
    const scope = this.scope(authz, params.clubId);
    const page = await this.expenses.queue(
      tenantContext(authz, params.clubId),
      { read: this.readScope(authz, params.clubId), attest: scope },
      query,
    );
    const persons = await this.persons(
      authz,
      params.clubId,
      page.items.flatMap(({ claim: c }) => [
        c.claimantPersonId,
        c.routedToPersonId,
        c.decidedByPersonId,
      ]),
    );
    const me = authz.actor.personId;
    const attests = (groupId: string | null, by = scope) =>
      by.club || (groupId !== null && page.attestGroupIds.has(groupId));
    const booking = this.accountingScope(authz, params.clubId);
    return {
      items: page.items.map((view) => {
        const c = view.claim;
        return this.toClaim(
          view,
          persons,
          c.status === "submitted" && c.claimantPersonId !== me && attests(c.groupId),
          c.claimantPersonId !== me && attests(c.groupId, booking),
        );
      }),
      nextCursor: page.nextCursor,
      accounting: page.accounting,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/expense-claims/:claimId/decision",
    summary: "Approve or reject a claim (with a reason); never one's own",
    tags: TAGS,
    access: { permission: "club.expenses.read", resource: "club" },
    request: { params: ExpenseClaimParamsSchema, body: DecideExpenseClaimSchema },
    response: ExpenseClaimSchema,
    status: 200,
  })
  @RequiresEntitlement("finance")
  async decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; claimId: string },
    @Body() body: DecideExpenseClaimInput,
  ): Promise<ExpenseClaim> {
    const view = await this.expenses.decide(
      tenantContext(authz, params.clubId),
      this.scope(authz, params.clubId),
      params.claimId,
      body,
    );
    const persons = await this.persons(authz, params.clubId, [
      view.claim.claimantPersonId,
      view.claim.routedToPersonId,
      view.claim.decidedByPersonId,
    ]);
    return this.toClaim(view, persons, false);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/expense-claims/:claimId/accounting",
    summary: "The project and cost centre a claim is booked on, until it is; never one's own",
    tags: TAGS,
    access: { permission: "club.expenses.read", resource: "club" },
    request: { params: ExpenseClaimParamsSchema, body: SetClaimAccountingSchema },
    response: ExpenseClaimSchema,
  })
  @RequiresEntitlement("finance")
  async setAccounting(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; claimId: string },
    @Body() body: SetClaimAccountingInput,
  ): Promise<ExpenseClaim> {
    const view = await this.expenses.setAccounting(
      tenantContext(authz, params.clubId),
      this.accountingScope(authz, params.clubId),
      params.claimId,
      body,
    );
    const persons = await this.persons(authz, params.clubId, [
      view.claim.claimantPersonId,
      view.claim.routedToPersonId,
      view.claim.decidedByPersonId,
    ]);
    return this.toClaim(view, persons, false, true);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/expense-claims/:claimId/paid",
    summary: "Marks an approved claim paid outside a batch, with the date and how; never one's own",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: ExpenseClaimParamsSchema, body: PayExpenseClaimSchema },
    response: ExpenseClaimSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async pay(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; claimId: string },
    @Body() body: PayExpenseClaimInput,
  ): Promise<ExpenseClaim> {
    const context = tenantContext(authz, params.clubId);
    const claim = await this.payouts.payClaim(context, params.claimId, body);
    const view = await this.expenses.viewOf(context, claim);
    const persons = await this.persons(authz, params.clubId, [
      claim.claimantPersonId,
      claim.routedToPersonId,
      claim.decidedByPersonId,
    ]);
    return this.toClaim(view, persons, false);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/expense-claims/export",
    summary: "Approved claims decided in a period, as CSV for payment (marked exported)",
    tags: TAGS,
    access: { permission: "club.expenses.attest", resource: "club" },
    request: { params: ClubParamsSchema, query: ExpenseExportQuerySchema },
    response: z.string(),
    responseType: "text/csv",
  })
  @RequiresEntitlement("finance")
  async export(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: ExpenseExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const result = await this.expenses.export(tenantContext(authz, params.clubId), query);
    const persons = await this.persons(
      authz,
      params.clubId,
      result.rows.map((r) => r.claimantPersonId),
    );
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: result.timeZone, dateStyle: "short" });
    const rows: string[][] = [
      [
        "claim",
        "decided",
        "claimant",
        "group",
        "kind",
        "km",
        "currency",
        "amount",
        "project",
        "cost_centre",
      ],
      ...result.rows.map((r) => [
        r.id,
        day.format(r.decidedAt),
        persons.get(r.claimantPersonId)?.displayName ?? "",
        r.groupName,
        r.kind,
        r.quantity.toFixed(1),
        r.currency,
        amount(r.amountMinor),
        r.project,
        r.costCentre,
      ]),
    ];
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header(
      "content-disposition",
      `attachment; filename="expense-claims-${query.from}-${query.to}.csv"`,
    );
    void reply.header("cache-control", "no-store");
    return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }
}
