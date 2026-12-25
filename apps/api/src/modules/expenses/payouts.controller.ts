// SPDX-License-Identifier: AGPL-3.0-only
// Paying claims (P3.9): the caller's own payout account, a claim paid by
// hand, and the club's payout batches. Full account numbers leave the API
// in two answers only, the payment file and the payment list: a payer with
// a second factor and a login of the last ten minutes, audited, never
// cached. Claimants through the PersonPresenter (ADR 0022).

import {
  type CancelPayoutBatchInput,
  CancelPayoutBatchSchema,
  ClubParamsSchema,
  type MyPayoutAccount,
  MyPayoutAccountSchema,
  type PageQuery,
  PageQuerySchema,
  PayoutAccountParamsSchema,
  type PayoutBatch,
  type PayoutBatchInput,
  PayoutBatchInputSchema,
  payoutBatchLabel,
  type PayoutBatchPage,
  PayoutBatchPageSchema,
  PayoutBatchParamsSchema,
  type PayoutBatchPreview,
  PayoutBatchPreviewSchema,
  PayoutBatchSchema,
  type PayoutBatchSummary,
  type PayoutPaymentList,
  PayoutPaymentListSchema,
  type PayPayoutBatchInput,
  PayPayoutBatchSchema,
  type PersonSummary,
  type PutPayoutAccountInput,
  PutPayoutAccountSchema,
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
import { RecentAuth, RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type { ClaimRow } from "./expenses.service.ts";
import { ExpensesService } from "./expenses.service.ts";
import {
  type BatchRow,
  type BatchView,
  type MyAccountView,
  PayoutsService,
} from "./payouts.service.ts";

const TAGS = ["expenses"];
type BatchParams = z.infer<typeof PayoutBatchParamsSchema>;

function toSummary(row: BatchRow, persons: Map<string, PersonSummary>): PayoutBatchSummary {
  return {
    id: row.id,
    number: row.number,
    label: payoutBatchLabel(row.number),
    method: row.method,
    status: row.status,
    payOn: row.payOn,
    currency: row.currency,
    totalMinor: row.totalMinor,
    paymentCount: row.paymentCount,
    sentAt: row.sentAt?.toISOString() ?? null,
    paidOn: row.paidOn,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    voucherId: row.voucherId,
    createdBy: (row.createdByPersonId && persons.get(row.createdByPersonId)) || null,
    createdAt: row.createdAt.toISOString(),
  };
}

const toPaidClaim = (c: ClaimRow) => ({
  claimId: c.id,
  kind: c.kind,
  groupId: c.groupId,
  groupName: c.groupName,
  amountMinor: c.amountMinor,
  decidedAt: c.decidedAt!.toISOString(),
});

const toAccount = (clubId: string, view: MyAccountView): MyPayoutAccount => ({
  clubId,
  kinds: [...view.kinds],
  account: view.account
    ? { ...view.account, changedAt: view.account.changedAt.toISOString() }
    : null,
});

@Controller()
export class PayoutsController {
  private readonly payouts: PayoutsService;
  private readonly expenses: ExpensesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    payouts: PayoutsService,
    expenses: ExpensesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.payouts = payouts;
    this.expenses = expenses;
    this.people = people;
    this.presenter = presenter;
  }

  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null)[],
  ): Promise<Map<string, PersonSummary>> {
    const unique = [...new Set(ids.filter((id): id is string => id !== null))];
    if (unique.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), unique);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private async toBatch(
    authz: RequestAuthorization,
    clubId: string,
    view: BatchView,
  ): Promise<PayoutBatch> {
    const persons = await this.persons(authz, clubId, [
      view.batch.createdByPersonId,
      ...view.items.map((i) => i.personId),
    ]);
    const { actor } = authz;
    return {
      ...toSummary(view.batch, persons),
      items: view.items.map((i) => ({
        id: i.id,
        payoutId: i.payoutId,
        claimId: i.claimId,
        kind: i.kind,
        groupId: i.groupId,
        groupName: i.groupName,
        amountMinor: i.amountMinor,
        decidedAt: i.decidedAt.toISOString(),
        claimant: persons.get(i.personId) ?? null,
        lastDigits: i.lastDigits,
        status: i.status,
        errorCode: i.errorCode,
        notes: i.notes,
      })),
      canPay:
        !actor.onBehalfOf &&
        actor.holds("club.expenses.pay", clubId) &&
        view.items.every((i) => i.personId !== actor.personId),
    };
  }

  // --- The person's own account ----------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/payout-accounts/:clubId",
    summary: "My account for payouts in a club: masked, and the kinds it can pay to",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PayoutAccountParamsSchema },
    response: MyPayoutAccountSchema,
  })
  async myAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<MyPayoutAccount> {
    await this.expenses.requireFinance(params.clubId);
    return toAccount(
      params.clubId,
      await this.payouts.myAccount({ ...authz.context, clubId: params.clubId }),
    );
  }

  @Endpoint({
    method: "PUT",
    path: "me/payout-accounts/:clubId",
    summary: "Saves my account for payouts in a club (checked by kind; told to me by email)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PayoutAccountParamsSchema, body: PutPayoutAccountSchema },
    response: MyPayoutAccountSchema,
  })
  @RequireMfa()
  async putAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: PutPayoutAccountInput,
  ): Promise<MyPayoutAccount> {
    await this.expenses.requireFinance(params.clubId);
    return toAccount(
      params.clubId,
      await this.payouts.putAccount({ ...authz.context, clubId: params.clubId }, body),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "me/payout-accounts/:clubId",
    summary: "Deletes my account for payouts in a club",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PayoutAccountParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequireMfa()
  async deleteAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<null> {
    // Also without the feature: a person may always take their account back.
    await this.payouts.deleteAccount({ ...authz.context, clubId: params.clubId });
    return null;
  }

  // --- Batches ---------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payout-batches",
    summary: "The club's payout batches, newest first",
    tags: TAGS,
    access: { permission: "club.payout_batches.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: PayoutBatchPageSchema,
  })
  @RequiresEntitlement("finance")
  async batches(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: PageQuery,
  ): Promise<PayoutBatchPage> {
    const page = await this.payouts.batches(tenantContext(authz, params.clubId), query);
    const persons = await this.persons(
      authz,
      params.clubId,
      page.items.map((b) => b.createdByPersonId),
    );
    return { items: page.items.map((b) => toSummary(b, persons)), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payout-batches",
    summary: "Previews paying approved claims or, confirmed, makes the batch; never one's own",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: ClubParamsSchema, body: PayoutBatchInputSchema },
    response: PayoutBatchPreviewSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async createBatch(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: PayoutBatchInput,
  ): Promise<PayoutBatchPreview> {
    const view = await this.payouts.createBatch(tenantContext(authz, params.clubId), body);
    const persons = await this.persons(authz, params.clubId, [
      view.batch?.createdByPersonId ?? null,
      ...view.payments.map((p) => p.personId),
    ]);
    return {
      batch: view.batch ? toSummary(view.batch, persons) : null,
      method: view.method,
      payOn: view.payOn,
      currency: view.currency,
      totalMinor: view.payments.reduce((sum, p) => sum + p.amountMinor, 0),
      payments: view.payments.map((p) => ({
        claimant: persons.get(p.personId) ?? null,
        amountMinor: p.amountMinor,
        account: p.account,
        notes: p.notes,
        claims: p.claims.map(toPaidClaim),
      })),
      ownClaims: view.ownClaims,
      more: view.more,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payout-batches/:batchId",
    summary: "A payout batch with its claims, accounts masked",
    tags: TAGS,
    access: { permission: "club.payout_batches.read", resource: "club" },
    request: { params: PayoutBatchParamsSchema },
    response: PayoutBatchSchema,
  })
  @RequiresEntitlement("finance")
  async batch(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
  ): Promise<PayoutBatch> {
    const view = await this.payouts.batch(tenantContext(authz, params.clubId), params.batchId);
    return this.toBatch(authz, params.clubId, view);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payout-batches/:batchId/file",
    summary: "The payment file for the bank (ISO 20022 pain.001), written now and not stored",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: PayoutBatchParamsSchema },
    response: z.string(),
    responseType: "application/xml",
  })
  @RequireMfa()
  @RecentAuth(10)
  @RequiresEntitlement("finance")
  async file(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const file = await this.payouts.file(tenantContext(authz, params.clubId), params.batchId);
    void reply.header("content-type", "application/xml; charset=utf-8");
    void reply.header("content-disposition", `attachment; filename="${file.name}"`);
    void reply.header("cache-control", "no-store");
    return file.xml;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payout-batches/:batchId/payment-list",
    summary: "The full accounts of a batch, for paying by hand; every view is audited",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: PayoutBatchParamsSchema },
    response: PayoutPaymentListSchema,
  })
  @RequireMfa()
  @RecentAuth(10)
  @RequiresEntitlement("finance")
  async paymentList(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PayoutPaymentList> {
    const { batch, payments } = await this.payouts.paymentList(
      tenantContext(authz, params.clubId),
      params.batchId,
    );
    const persons = await this.persons(
      authz,
      params.clubId,
      payments.map((p) => p.personId),
    );
    void reply.header("cache-control", "no-store");
    const label = payoutBatchLabel(batch.number);
    return {
      batchId: batch.id,
      label,
      payOn: batch.payOn,
      currency: batch.currency,
      totalMinor: batch.totalMinor,
      payments: payments.map((p) => ({
        payoutId: p.payoutId,
        claimant: persons.get(p.personId) ?? null,
        account: p.account,
        amountMinor: p.amountMinor,
        reference: label,
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payout-batches/:batchId/payouts",
    summary: "Starts a batch's payouts through the club's payment plugin (Swish)",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: PayoutBatchParamsSchema },
    response: PayoutBatchSchema,
    status: 200,
  })
  @RequireMfa()
  @RecentAuth(10)
  @RequiresEntitlement("finance")
  async startPayouts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
  ): Promise<PayoutBatch> {
    const view = await this.payouts.startPayouts(
      tenantContext(authz, params.clubId),
      params.batchId,
    );
    return this.toBatch(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payout-batches/:batchId/paid",
    summary: "Marks a batch paid with the bank's date: its claims are paid and posted",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: PayoutBatchParamsSchema, body: PayPayoutBatchSchema },
    response: PayoutBatchSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async markPaid(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
    @Body() body: PayPayoutBatchInput,
  ): Promise<PayoutBatch> {
    const view = await this.payouts.markPaid(
      tenantContext(authz, params.clubId),
      params.batchId,
      body,
    );
    return this.toBatch(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payout-batches/:batchId/cancellation",
    summary: "Cancels a batch that was not paid: its claims can be paid again",
    tags: TAGS,
    access: { permission: "club.expenses.pay", resource: "club" },
    request: { params: PayoutBatchParamsSchema, body: CancelPayoutBatchSchema },
    response: PayoutBatchSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("finance")
  async cancel(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BatchParams,
    @Body() body: CancelPayoutBatchInput,
  ): Promise<PayoutBatch> {
    const view = await this.payouts.cancel(
      tenantContext(authz, params.clubId),
      params.batchId,
      body,
    );
    return this.toBatch(authz, params.clubId, view);
  }
}
