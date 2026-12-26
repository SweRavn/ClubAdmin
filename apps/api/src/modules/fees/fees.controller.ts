// SPDX-License-Identifier: AGPL-3.0-only
// Member fees and invoices (P3.7, ADR 0065): the treasurer's settings,
// plans, exemptions, runs, invoices, payments and credit notes; a family's
// payer; a leader's paid/unpaid overview; the member's own invoices. People
// appear only through the presenter (ADR 0022); a hidden person's lines
// stay on an invoice the viewer may read, without their name.

import { normalizeBankAccount } from "@laganda/country-packs";
import {
  type ClubFeeInvoicesQuery,
  ClubFeeInvoicesQuerySchema,
  ClubParamsSchema,
  type CreateFeeCreditNoteInput,
  CreateFeeCreditNoteSchema,
  type CreateFeeExemptionInput,
  CreateFeeExemptionSchema,
  type CreateFeeInvoiceRunInput,
  CreateFeeInvoiceRunSchema,
  type CreateFeePlanInput,
  CreateFeePlanSchema,
  FEE_BANK_ACCOUNT_KINDS,
  FEE_INVOICE_RUN_PREVIEW_MAX,
  type FeeCredit,
  type FeeCreditPage,
  FeeCreditPageSchema,
  FeeCreditSchema,
  type FeeDocumentLink,
  FeeDocumentLinkSchema,
  type FeeExemption,
  type FeeExemptionList,
  FeeExemptionListSchema,
  FeeExemptionSchema,
  type FeeExportQuery,
  FeeExportQuerySchema,
  type FeeInvoice,
  type FeeInvoicePage,
  FeeInvoicePageSchema,
  type FeeInvoiceRun,
  type FeeInvoiceRunInput,
  FeeInvoiceRunInputSchema,
  type FeeInvoiceRunList,
  FeeInvoiceRunListSchema,
  type FeeInvoiceRunPreview,
  FeeInvoiceRunPreviewSchema,
  FeeInvoiceRunSchema,
  type FeeInvoiceRunsQuery,
  FeeInvoiceRunsQuerySchema,
  FeeInvoiceSchema,
  type FeeInvoiceSummary,
  type FeePayer,
  FeePayerSchema,
  type FeePlan,
  type FeePlanList,
  FeePlanListSchema,
  FeePlanSchema,
  type FeeReminderRun,
  type FeeReminderRunInput,
  FeeReminderRunInputSchema,
  FeeReminderRunSchema,
  type FeeRunDraftPage,
  FeeRunDraftPageSchema,
  type FeeRunDraftsQuery,
  FeeRunDraftsQuerySchema,
  type FeeSettings,
  type FeeSettingsInput,
  FeeSettingsInputSchema,
  FeeSettingsSchema,
  type FeeSummary,
  type FeeSummaryQuery,
  FeeSummaryQuerySchema,
  FeeSummarySchema,
  type GroupFees,
  GroupFeesSchema,
  type MyFees,
  type MyFeesQuery,
  MyFeesQuerySchema,
  MyFeesSchema,
  PageQuerySchema,
  PersonParamsSchema,
  type PersonSummary,
  type RefundFeeCreditInput,
  RefundFeeCreditSchema,
  type RegisterFeeInvoicePaymentInput,
  RegisterFeeInvoicePaymentSchema,
  type SetFeePayerInput,
  SetFeePayerSchema,
  type UpdateFeePlanInput,
  UpdateFeePlanSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { RecentAuth, RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type { CreditRow } from "./fee-credits.repository.ts";
import { invoicesCsv, paymentsCsv } from "./fee-export.ts";
import { FeeRunsService, resumable } from "./fee-runs.service.ts";
import type { ExemptionRow, PlanRow, RunRow } from "./fees.repository.ts";
import {
  balanceOf,
  FeesService,
  type InvoiceListItem,
  type InvoiceView,
  type PayerView,
  type ReminderRunView,
  type RunPreview,
  type SettingsView,
} from "./fees.service.ts";

const TAGS = ["fees"];
const PlanParamsSchema = ClubParamsSchema.extend({ planId: z.uuid() });
const ExemptionParamsSchema = ClubParamsSchema.extend({ exemptionId: z.uuid() });
const RunParamsSchema = ClubParamsSchema.extend({ runId: z.uuid() });
const InvoiceParamsSchema = ClubParamsSchema.extend({ invoiceId: z.uuid() });
const CreditParamsSchema = ClubParamsSchema.extend({ creditId: z.uuid() });
const ReminderParamsSchema = InvoiceParamsSchema.extend({ reminderId: z.uuid() });
const GroupParamsSchema = ClubParamsSchema.extend({ groupId: z.uuid() });
const PayerQuerySchema = z.object({ clubId: z.uuid() });

const iso = (d: Date) => d.toISOString();
type People = Map<string, PersonSummary>;

@Controller()
export class FeesController {
  private readonly fees: FeesService;
  private readonly feeRuns: FeeRunsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    fees: FeesService,
    feeRuns: FeeRunsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.fees = fees;
    this.feeRuns = feeRuns;
    this.people = people;
    this.presenter = presenter;
  }

  // --- Settings -------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-settings",
    summary: "The club's invoicing settings: bank account, reminder fee, terms",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: FeeSettingsSchema,
  })
  @RequiresEntitlement("member_fees")
  async settings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<FeeSettings> {
    return toSettings(await this.fees.settings(tenantContext(authz, params.clubId)));
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/fee-settings",
    summary: "Sets the bank account invoices are paid into, the reminder fee and the terms",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: FeeSettingsInputSchema },
    response: FeeSettingsSchema,
  })
  @RequiresEntitlement("member_fees")
  // Whoever changes the account gets the club's money: a session left open
  // or a stolen password is not enough (docs/ncsc.md, "AI-assisted attacks").
  @RequireMfa()
  @RecentAuth(15)
  async saveSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: FeeSettingsInput,
  ): Promise<FeeSettings> {
    return toSettings(await this.fees.saveSettings(tenantContext(authz, params.clubId), body));
  }

  // --- Plans ----------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-plans",
    summary: "The club's fee plans",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: FeePlanListSchema,
  })
  @RequiresEntitlement("member_fees")
  async plans(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<FeePlanList> {
    const rows = await this.fees.plans(tenantContext(authz, params.clubId));
    return { items: rows.map((p) => toPlan(p, p.invoiced)) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/fee-plans",
    summary: "Creates a fee plan: what is charged, to whom, for which period and how",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateFeePlanSchema },
    response: FeePlanSchema,
  })
  @RequiresEntitlement("member_fees")
  async createPlan(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateFeePlanInput,
  ): Promise<FeePlan> {
    const plan = await this.fees.createPlan(tenantContext(authz, params.clubId), body);
    return toPlan(plan, plan.invoiced);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/fee-plans/:planId",
    summary: "Changes a fee plan (a second factor once it has invoices)",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: PlanParamsSchema, body: UpdateFeePlanSchema },
    response: FeePlanSchema,
  })
  @RequiresEntitlement("member_fees")
  async updatePlan(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PlanParamsSchema>,
    @Body() body: UpdateFeePlanInput,
  ): Promise<FeePlan> {
    const plan = await this.fees.updatePlan(
      tenantContext(authz, params.clubId),
      params.planId,
      body,
      { mfa: authz.actor.mfa },
    );
    return toPlan(plan, plan.invoiced);
  }

  // --- Exemptions -----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-exemptions",
    summary: "People exempted from a fee (with the reason, for those who manage fees)",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: FeeExemptionListSchema,
  })
  @RequiresEntitlement("member_fees")
  async exemptions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: z.infer<typeof PageQuerySchema>,
  ): Promise<FeeExemptionList> {
    const page = await this.fees.exemptions(
      tenantContext(authz, params.clubId),
      query.cursor ?? null,
      query.limit,
    );
    const people = await this.present(
      authz,
      params.clubId,
      page.items.flatMap((e) => [e.personId, e.byPersonId]),
    );
    return {
      items: page.items.flatMap((e) => {
        const shown = toExemption(e, people);
        return shown ? [shown] : [];
      }),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/fee-exemptions",
    summary: "Exempts a person from a fee, for one period or all",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateFeeExemptionSchema },
    response: FeeExemptionSchema,
  })
  @RequiresEntitlement("member_fees")
  async grantExemption(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateFeeExemptionInput,
  ): Promise<FeeExemption> {
    const row = await this.fees.grantExemption(tenantContext(authz, params.clubId), body);
    const people = await this.present(authz, params.clubId, [row.personId, row.byPersonId]);
    const shown = toExemption(row, people);
    if (!shown) throw new ProblemError("not-found");
    return shown;
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/fee-exemptions/:exemptionId",
    summary: "Removes an exemption (later runs charge the fee)",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ExemptionParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("member_fees")
  async removeExemption(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ExemptionParamsSchema>,
  ): Promise<void> {
    await this.fees.removeExemption(tenantContext(authz, params.clubId), params.exemptionId);
  }

  // --- Payers ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "people/:personId/fee-payer",
    summary: "Who pays a person's fees in a club, and who could instead",
    tags: TAGS,
    access: { permission: "person.fee_payer.manage", resource: "person" },
    request: { params: PersonParamsSchema, query: PayerQuerySchema },
    response: FeePayerSchema,
  })
  @RequiresEntitlement("member_fees")
  async payer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof PayerQuerySchema>,
  ): Promise<FeePayer> {
    const { personId } = resourceOf(authz, "person");
    const view = await this.fees.payer(tenantContext(authz, query.clubId), personId);
    return this.toPayer(authz, query.clubId, view);
  }

  @Endpoint({
    method: "PUT",
    path: "people/:personId/fee-payer",
    summary: "Chooses which guardian pays a child's fees in a club",
    tags: TAGS,
    access: { permission: "person.fee_payer.manage", resource: "person" },
    request: { params: PersonParamsSchema, query: PayerQuerySchema, body: SetFeePayerSchema },
    response: FeePayerSchema,
  })
  @RequiresEntitlement("member_fees")
  async setPayer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof PayerQuerySchema>,
    @Body() body: SetFeePayerInput,
  ): Promise<FeePayer> {
    const { personId } = resourceOf(authz, "person");
    const view = await this.fees.setPayer(
      tenantContext(authz, query.clubId),
      personId,
      body.payerPersonId,
    );
    return this.toPayer(authz, query.clubId, view);
  }

  // --- Runs -----------------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/invoice-runs",
    summary: "Previews an invoice run, or writes it at once when confirmed (use previews)",
    tags: TAGS,
    deprecated: true,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: FeeInvoiceRunInputSchema },
    response: FeeInvoiceRunPreviewSchema,
    status: 200,
    rateLimit: { max: 30, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("member_fees")
  async run(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: FeeInvoiceRunInput,
  ): Promise<FeeInvoiceRunPreview> {
    const preview = await this.fees.run(tenantContext(authz, params.clubId), body);
    return this.toPreview(authz, params.clubId, preview);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/invoice-runs",
    summary: "The club's invoice runs, newest first: sent, or computed and under way",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema, query: FeeInvoiceRunsQuerySchema },
    response: FeeInvoiceRunListSchema,
  })
  @RequiresEntitlement("member_fees")
  async runs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: FeeInvoiceRunsQuery,
  ): Promise<FeeInvoiceRunList> {
    const page = await this.fees.runs(tenantContext(authz, params.clubId), {
      state: query.state,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    const people = await this.present(
      authz,
      params.clubId,
      page.items.map((r) => r.byPersonId),
    );
    return { items: page.items.map((r) => toRun(r, people)), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/invoice-runs/previews",
    summary: "Asks for an invoice run: a job computes it, nothing is sent until it is confirmed",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateFeeInvoiceRunSchema },
    response: FeeInvoiceRunSchema,
    status: 202,
    rateLimit: { max: 30, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("member_fees")
  async createRun(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateFeeInvoiceRunInput,
  ): Promise<FeeInvoiceRun> {
    const row = await this.feeRuns.create(tenantContext(authz, params.clubId), body);
    return this.toInvoiceRun(authz, params.clubId, row);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/invoice-runs/:runId",
    summary: "An invoice run with its state and progress",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: RunParamsSchema },
    response: FeeInvoiceRunSchema,
  })
  @RequiresEntitlement("member_fees")
  async invoiceRun(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RunParamsSchema>,
  ): Promise<FeeInvoiceRun> {
    const row = await this.feeRuns.run(tenantContext(authz, params.clubId), params.runId);
    return this.toInvoiceRun(authz, params.clubId, row);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/invoice-runs/:runId/drafts",
    summary: "The invoices a run will send (or has left), or the people nobody can pay for",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: RunParamsSchema, query: FeeRunDraftsQuerySchema },
    response: FeeRunDraftPageSchema,
  })
  @RequiresEntitlement("member_fees")
  async runDrafts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RunParamsSchema>,
    @Query() query: FeeRunDraftsQuery,
  ): Promise<FeeRunDraftPage> {
    const page = await this.feeRuns.drafts(tenantContext(authz, params.clubId), params.runId, {
      withoutPayer: query.kind === "without_payer",
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    const people = await this.present(
      authz,
      params.clubId,
      page.items.flatMap((d) => [d.payerPersonId, ...d.lines.map((l) => l.personId)]),
    );
    return {
      items: page.items.map((d) => ({
        id: d.id,
        payer: (d.payerPersonId && people.get(d.payerPersonId)) || null,
        dueDate: d.dueDate,
        totalMinor: d.totalMinor,
        creditMinor: d.creditMinor,
        lines: d.lines.map((l) => ({
          person: people.get(l.personId) ?? null,
          planId: l.planId,
          description: page.planNames.get(l.planId) ?? "",
          periodStart: l.periodStart ?? null,
          periodEnd: l.periodEnd ?? null,
          instalment: l.instalment ?? 1,
          instalments: l.instalments ?? 1,
          baseMinor: l.baseMinor ?? 0,
          discountMinor: l.discountMinor ?? 0,
          amountMinor: l.amountMinor ?? 0,
          discounts: l.discounts ?? [],
        })),
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/invoice-runs/:runId/confirmation",
    summary: "Sends a computed run as it was shown, or goes on with one that failed on the way",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: RunParamsSchema },
    response: FeeInvoiceRunSchema,
    status: 202,
  })
  @RequiresEntitlement("member_fees")
  async confirmRun(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RunParamsSchema>,
  ): Promise<FeeInvoiceRun> {
    const row = await this.feeRuns.confirm(tenantContext(authz, params.clubId), params.runId);
    return this.toInvoiceRun(authz, params.clubId, row);
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/invoice-runs/:runId",
    summary: "Throws away a run that nothing has been sent of",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: RunParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("member_fees")
  async cancelRun(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RunParamsSchema>,
  ): Promise<null> {
    await this.feeRuns.cancel(tenantContext(authz, params.clubId), params.runId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fees/export",
    summary: "Invoices and credit notes, or payments, of a period as CSV, without names",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema, query: FeeExportQuerySchema },
    response: z.string(),
    responseType: "text/csv",
    rateLimit: { max: 30, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("member_fees")
  async export(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: FeeExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const result = await this.feeRuns.export(tenantContext(authz, params.clubId), query);
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header(
      "content-disposition",
      `attachment; filename="fees-${query.kind}-${query.from}-${query.to}.csv"`,
    );
    void reply.header("cache-control", "no-store");
    return result.kind === "invoices" ? invoicesCsv(result.rows) : paymentsCsv(result.rows);
  }

  // --- Invoices -------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-invoices",
    summary: "The club's invoices and credit notes, newest first",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ClubFeeInvoicesQuerySchema },
    response: FeeInvoicePageSchema,
  })
  @RequiresEntitlement("member_fees")
  async invoices(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: ClubFeeInvoicesQuery,
  ): Promise<FeeInvoicePage> {
    const page = await this.fees.clubInvoices(tenantContext(authz, params.clubId), query);
    return this.toPage(authz, params.clubId, page);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-invoices/:invoiceId",
    summary: "An invoice or credit note: its lines, payments and credit notes",
    tags: TAGS,
    access: { permission: "invoice.read", resource: "invoice" },
    request: { params: InvoiceParamsSchema },
    response: FeeInvoiceSchema,
  })
  async invoice(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof InvoiceParamsSchema>,
  ): Promise<FeeInvoice> {
    const view = await this.fees.invoice(tenantContext(authz, params.clubId), params.invoiceId);
    return this.toInvoice(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/fee-invoices/:invoiceId/payments",
    summary: "Registers a payment made outside the app (bank transfer, cash)",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: InvoiceParamsSchema, body: RegisterFeeInvoicePaymentSchema },
    response: FeeInvoiceSchema,
    status: 201,
  })
  @RequiresEntitlement("member_fees")
  async registerPayment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof InvoiceParamsSchema>,
    @Body() body: RegisterFeeInvoicePaymentInput,
  ): Promise<FeeInvoice> {
    const view = await this.fees.registerPayment(
      tenantContext(authz, params.clubId),
      params.invoiceId,
      body,
    );
    return this.toInvoice(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/fee-invoices/:invoiceId/credit-notes",
    summary: "Credits an invoice, whole or parts of lines (answers with the credit note)",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: InvoiceParamsSchema, body: CreateFeeCreditNoteSchema },
    response: FeeInvoiceSchema,
    status: 201,
  })
  @RequiresEntitlement("member_fees")
  @RequireMfa()
  async credit(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof InvoiceParamsSchema>,
    @Body() body: CreateFeeCreditNoteInput,
  ): Promise<FeeInvoice> {
    const view = await this.fees.credit(
      tenantContext(authz, params.clubId),
      params.invoiceId,
      body,
    );
    return this.toInvoice(authz, params.clubId, view);
  }

  // --- Reminders and documents ---------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/invoice-reminders",
    summary: "Previews the reminders of overdue invoices, or sends them",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: FeeReminderRunInputSchema },
    response: FeeReminderRunSchema,
    status: 200,
    rateLimit: { max: 30, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("member_fees")
  async remind(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: FeeReminderRunInput,
  ): Promise<FeeReminderRun> {
    const view = await this.fees.remind(tenantContext(authz, params.clubId), body);
    return this.toReminderRun(authz, params.clubId, view);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-invoices/:invoiceId/pdf",
    summary: "A link to the PDF of an invoice or credit note (valid five minutes)",
    tags: TAGS,
    access: { permission: "invoice.read", resource: "invoice" },
    request: { params: InvoiceParamsSchema },
    response: FeeDocumentLinkSchema,
  })
  async pdf(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof InvoiceParamsSchema>,
  ): Promise<FeeDocumentLink> {
    return this.fees.pdfLink(tenantContext(authz, params.clubId), params.invoiceId, null);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-invoices/:invoiceId/reminders/:reminderId/pdf",
    summary: "A link to the PDF of a reminder (valid five minutes)",
    tags: TAGS,
    access: { permission: "invoice.read", resource: "invoice" },
    request: { params: ReminderParamsSchema },
    response: FeeDocumentLinkSchema,
  })
  async reminderPdf(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ReminderParamsSchema>,
  ): Promise<FeeDocumentLink> {
    return this.fees.pdfLink(
      tenantContext(authz, params.clubId),
      params.invoiceId,
      params.reminderId,
    );
  }

  // --- Payers' credits (P3.9) -------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fee-credits",
    summary: "What the club owes its payers (kept credits with something left), newest first",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: FeeCreditPageSchema,
  })
  @RequiresEntitlement("member_fees")
  async creditList(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: z.infer<typeof PageQuerySchema>,
  ): Promise<FeeCreditPage> {
    const page = await this.fees.credits(
      tenantContext(authz, params.clubId),
      query.cursor ?? null,
      query.limit,
    );
    const people = await this.present(
      authz,
      params.clubId,
      page.items.map((c) => c.payerPersonId),
    );
    return { items: page.items.map((c) => toCredit(c, people)), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/fee-credits/:creditId/refund",
    summary: "What is left of a credit was paid out to the payer",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: CreditParamsSchema, body: RefundFeeCreditSchema },
    response: FeeCreditSchema,
    status: 200,
  })
  @RequiresEntitlement("member_fees")
  @RequireMfa()
  async refundCredit(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof CreditParamsSchema>,
    @Body() body: RefundFeeCreditInput,
  ): Promise<FeeCredit> {
    const credit = await this.fees.refundCredit(
      tenantContext(authz, params.clubId),
      params.creditId,
      body,
    );
    return toCredit(credit, await this.present(authz, params.clubId, [credit.payerPersonId]));
  }

  // --- Overviews ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/groups/:groupId/fees",
    summary: "Whether each participant's fees are paid (no amounts)",
    tags: TAGS,
    access: { permission: "group.fees.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupFeesSchema,
  })
  @RequiresEntitlement("member_fees")
  async groupFees(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupParamsSchema>,
  ): Promise<GroupFees> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, params.clubId);
    const states = await this.fees.groupFees(context, params.groupId);
    const counts = { paid: 0, open: 0, overdue: 0, none: 0 };
    for (const s of states) counts[s.state] += 1;
    const rows = await this.people.summaries(
      context,
      states.map((s) => s.personId),
    );
    const shown = new Map(
      (await this.presenter.present(authz, params.clubId, rows, { group })).map((p) => [p.id, p]),
    );
    return {
      items: states.flatMap((s) => {
        const person = shown.get(s.personId);
        return person ? [{ person, state: s.state }] : [];
      }),
      counts,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/fees/summary",
    summary: "Invoiced, credited, paid, open and overdue amounts",
    tags: TAGS,
    access: { permission: "club.fees.read", resource: "club" },
    request: { params: ClubParamsSchema, query: FeeSummaryQuerySchema },
    response: FeeSummarySchema,
  })
  @RequiresEntitlement("member_fees")
  async summary(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: FeeSummaryQuery,
  ): Promise<FeeSummary> {
    const s = await this.fees.summary(tenantContext(authz, params.clubId), query);
    return {
      currency: s.currency,
      invoicedMinor: s.invoiced,
      creditedMinor: s.credited,
      paidMinor: s.paid,
      openMinor: s.open,
      overdueMinor: s.overdue,
      counts: {
        open: s.counts.open,
        partlyPaid: s.counts.partly_paid,
        paid: s.counts.paid,
        credited: s.counts.credited,
        overdue: s.counts.overdue,
      },
    };
  }

  // --- The member -----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/fees",
    summary: "My and my wards' invoices across my clubs, newest first, and what clubs owe us",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: MyFeesQuerySchema },
    response: MyFeesSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MyFeesQuery,
  ): Promise<MyFees> {
    const page = await this.fees.mine(authz.context, query);
    const people = await this.present(
      authz,
      null,
      page.credits.map((c) => c.payerPersonId),
    );
    return {
      ...(await this.toPage(authz, null, page)),
      credits: page.credits.flatMap((c) => {
        const payer = people.get(c.payerPersonId);
        const { payerPersonId: _payer, ...credit } = c;
        return payer ? [{ ...credit, payer }] : [];
      }),
    };
  }

  // --- Mapping --------------------------------------------------------------------------

  private async present(
    authz: RequestAuthorization,
    clubId: string | null,
    ids: readonly (string | null | undefined)[],
  ): Promise<People> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const context = clubId ? tenantContext(authz, clubId) : authz.context;
    const rows = await this.people.summaries(context, wanted);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private async toPage(
    authz: RequestAuthorization,
    clubId: string | null,
    page: { items: InvoiceListItem[]; nextCursor: string | null },
  ): Promise<FeeInvoicePage> {
    const people = await this.present(
      authz,
      clubId,
      page.items.flatMap((i) => [i.invoice.payerPersonId, ...i.personIds]),
    );
    return {
      items: page.items.flatMap((i) => {
        const summary = toSummary(i, people);
        return summary ? [summary] : [];
      }),
      nextCursor: page.nextCursor,
    };
  }

  private async toInvoice(
    authz: RequestAuthorization,
    clubId: string,
    view: InvoiceView,
  ): Promise<FeeInvoice> {
    const people = await this.present(authz, clubId, [
      view.invoice.payerPersonId,
      ...view.lines.map((l) => l.personId),
      ...view.payments.map((p) => p.byPersonId),
    ]);
    const summary = toSummary(
      {
        invoice: view.invoice,
        clubName: view.clubName,
        personIds: view.lines.map((l) => l.personId),
        overdue: view.overdue,
      },
      people,
    );
    if (!summary) throw new ProblemError("not-found");
    const { invoice } = view;
    return {
      ...summary,
      lines: view.lines.flatMap((l) => {
        const person = people.get(l.personId);
        if (!person) return [];
        return [
          {
            id: l.id,
            person,
            planId: l.planId,
            description: l.description,
            periodStart: l.periodStart,
            periodEnd: l.periodEnd,
            baseMinor: l.baseMinor,
            discountMinor: l.discountMinor,
            amountMinor: l.amountMinor,
            discounts: l.discounts,
            vatCode: l.vatCode,
            vatMinor: l.vatMinor,
            creditedMinor: l.creditedMinor,
          },
        ];
      }),
      payments: view.payments.map((p) => ({
        id: p.id,
        amountMinor: p.amountMinor,
        paidOn: p.paidOn,
        source: p.source,
        paymentId: p.paymentId,
        creditInvoiceNumber: p.creditInvoiceNumber,
        by: (p.byPersonId && people.get(p.byPersonId)) || null,
        createdAt: iso(p.createdAt),
      })),
      credits: view.credits,
      creditNotes: view.creditNotes,
      reason: invoice.reason,
      bankAccount: bankAccountOf(invoice.bankAccountKind, invoice.bankAccount),
      organisationNumber: view.organisationNumber,
      runId: invoice.runId,
      voucherId: invoice.voucherId,
      reminders: view.reminders.map((r) => ({
        id: r.id,
        step: r.step,
        sentOn: r.sentOn,
        dueDate: r.dueDate,
        balanceMinor: r.balanceMinor,
        feeMinor: r.feeMinor,
        pdfAvailable: r.pdfObjectKey !== null,
      })),
      pdfAvailable: invoice.pdfObjectKey !== null,
    };
  }

  private async toReminderRun(
    authz: RequestAuthorization,
    clubId: string,
    view: ReminderRunView,
  ): Promise<FeeReminderRun> {
    const people = await this.present(
      authz,
      clubId,
      view.items.map((i) => i.invoice.payerPersonId),
    );
    return {
      sent: view.sent,
      currency: view.currency,
      more: view.more,
      items: view.items.flatMap((i) => {
        const payer = people.get(i.invoice.payerPersonId);
        if (!payer) return [];
        return [
          {
            invoiceId: i.invoice.id,
            number: i.invoice.number,
            payer,
            step: i.step,
            balanceMinor: i.balanceMinor,
            feeMinor: i.feeMinor,
            dueDate: i.dueDate,
            reminderId: i.reminderId,
          },
        ];
      }),
    };
  }

  private async toPayer(
    authz: RequestAuthorization,
    clubId: string,
    view: PayerView,
  ): Promise<FeePayer> {
    const people = await this.present(authz, clubId, [
      view.personId,
      view.payerPersonId,
      ...view.candidates,
    ]);
    const person = people.get(view.personId);
    if (!person) throw new ProblemError("not-found");
    return {
      person,
      payer: (view.payerPersonId && people.get(view.payerPersonId)) || null,
      chosen: view.chosen,
      candidates: view.candidates.flatMap((id) => {
        const p = people.get(id);
        return p ? [p] : [];
      }),
    };
  }

  private async toInvoiceRun(
    authz: RequestAuthorization,
    clubId: string,
    row: RunRow,
  ): Promise<FeeInvoiceRun> {
    return toRun(row, await this.present(authz, clubId, [row.byPersonId]));
  }

  private async toPreview(
    authz: RequestAuthorization,
    clubId: string,
    preview: RunPreview,
  ): Promise<FeeInvoiceRunPreview> {
    const { result } = preview;
    const listed = result.invoices.slice(0, FEE_INVOICE_RUN_PREVIEW_MAX);
    const people = await this.present(authz, clubId, [
      ...listed.flatMap((i) => [i.payerPersonId, ...i.lines.map((l) => l.personId)]),
      ...result.withoutPayer.map((w) => w.personId),
    ]);
    return {
      runId: preview.runId,
      currency: preview.currency,
      invoiceCount: result.invoices.length,
      lineCount: result.invoices.reduce((n, i) => n + i.lines.length, 0),
      totalMinor: result.invoices.reduce((n, i) => n + i.totalMinor, 0),
      creditMinor: [...preview.credits.values()].reduce((n, c) => n + c, 0),
      alreadyInvoiced: result.alreadyInvoiced,
      exempted: result.exempted,
      invoices: listed.flatMap((i, index) => {
        const payer = people.get(i.payerPersonId);
        if (!payer) return [];
        return [
          {
            payer,
            dueDate: i.dueDate,
            totalMinor: i.totalMinor,
            creditMinor: preview.credits.get(index) ?? 0,
            lines: i.lines.flatMap((l) => {
              const person = people.get(l.personId);
              if (!person) return [];
              return [
                {
                  person,
                  planId: l.planId,
                  description: preview.planNames.get(l.planId) ?? "",
                  periodStart: l.periodStart,
                  periodEnd: l.periodEnd,
                  instalment: l.instalment,
                  instalments: l.instalments,
                  baseMinor: l.baseMinor,
                  discountMinor: l.discountMinor,
                  amountMinor: l.amountMinor,
                  discounts: l.discounts,
                },
              ];
            }),
          },
        ];
      }),
      truncated: result.invoices.length > listed.length,
      withoutPayer: result.withoutPayer.flatMap((w) => {
        const person = people.get(w.personId);
        return person ? [{ person, planId: w.planId }] : [];
      }),
    };
  }
}

/** The kinds a club is paid to; a person's bank account (P3.9) is for payouts only. */
const isClubAccountKind = (kind: string): kind is (typeof FEE_BANK_ACCOUNT_KINDS)[number] =>
  (FEE_BANK_ACCOUNT_KINDS as readonly string[]).includes(kind);

function toCredit(c: CreditRow, people: People): FeeCredit {
  return {
    id: c.id,
    payer: people.get(c.payerPersonId) ?? null,
    source: c.source,
    amountMinor: c.amountMinor,
    remainingMinor: c.remainingMinor,
    currency: c.currency,
    invoiceId: c.invoiceId,
    invoiceNumber: c.invoiceNumber,
    payerLeft: c.payerLeft,
    createdAt: iso(c.createdAt),
  };
}

function toSettings(s: SettingsView): FeeSettings {
  const rules = s.rules;
  return {
    available: s.available,
    currency: s.currency,
    bankAccount: bankAccountOf(s.bankAccountKind, s.bankAccount),
    bankAccountKinds: (rules?.accountKinds ?? []).filter(isClubAccountKind),
    reminderFeeMinor: s.reminderFeeMinor,
    maxReminderFeeMinor: rules?.maxReminderFeeMinor ?? null,
    terms: s.terms,
    leaderView: s.leaderView,
    reminderDays: s.reminderDays,
    reminderSteps: s.reminderSteps,
    dueNoticeDays: s.dueNoticeDays,
    referenceKind: rules?.reference.kind ?? null,
    defaultDueDays: rules?.defaultDueDays ?? null,
  };
}

function bankAccountOf(kind: string | null, number: string | null): FeeSettings["bankAccount"] {
  if (!kind || !number) return null;
  const k = kind as NonNullable<FeeSettings["bankAccount"]>["kind"];
  return { kind: k, display: normalizeBankAccount(k, number) ?? number };
}

function toPlan(p: PlanRow, invoiced: boolean): FeePlan {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    targets: { membershipTypes: p.membershipTypes, groupIds: p.groupIds },
    period: p.period,
    instalments: p.instalments,
    amountMinor: p.amountMinor,
    currency: p.currency,
    vatCode: p.vatCode,
    accountNumber: p.accountNumber,
    dueRule: p.dueRule,
    partYear: p.partYear,
    siblingDiscountPercent: p.siblingDiscountPercent,
    familyCapMinor: p.familyCapMinor,
    active: p.active,
    invoiced,
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
  };
}

function toExemption(e: ExemptionRow, people: People): FeeExemption | null {
  const person = people.get(e.personId);
  if (!person) return null;
  return {
    id: e.id,
    planId: e.planId,
    person,
    periodStart: e.periodStart,
    reason: e.reason,
    by: (e.byPersonId && people.get(e.byPersonId)) || null,
    createdAt: iso(e.createdAt),
  };
}

function toRun(r: RunRow, people: People): FeeInvoiceRun {
  return {
    id: r.id,
    name: r.name,
    planIds: r.planIds,
    onDate: r.onDate,
    grouping: r.grouping,
    invoiceCount: r.invoiceCount,
    totalMinor: r.totalMinor,
    currency: r.currency,
    by: (r.byPersonId && people.get(r.byPersonId)) || null,
    createdAt: iso(r.createdAt),
    issueDate: r.issueDate,
    status: r.status,
    progress: r.progress,
    errorCode: r.errorCode,
    resumable: resumable(r),
    alreadyInvoiced: r.alreadyInvoiced,
    exempted: r.exempted,
  };
}

/** An invoice the viewer may not see the payer of is left out of lists. */
function toSummary(i: InvoiceListItem, people: People): FeeInvoiceSummary | null {
  const payer = people.get(i.invoice.payerPersonId);
  if (!payer) return null;
  const inv = i.invoice;
  return {
    id: inv.id,
    clubId: inv.clubId,
    clubName: i.clubName,
    kind: inv.kind,
    number: inv.number,
    status: inv.status,
    payer,
    people: [...new Set(i.personIds)].flatMap((id) => {
      const p = people.get(id);
      return p ? [p] : [];
    }),
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    reference: inv.reference,
    currency: inv.currency,
    totalMinor: inv.totalMinor,
    paidMinor: inv.paidMinor,
    creditedMinor: inv.creditedMinor,
    reminderFeeMinor: inv.reminderFeeMinor,
    balanceMinor: inv.kind === "invoice" ? balanceOf(inv) : 0,
    overdue: i.overdue,
    paymentRequestId: inv.paymentRequestId,
    createdAt: iso(inv.createdAt),
  };
}
