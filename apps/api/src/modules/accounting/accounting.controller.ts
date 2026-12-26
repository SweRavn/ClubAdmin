// SPDX-License-Identifier: AGPL-3.0-only
// The club's bookkeeping (P3.5, ADR 0063) over REST: settings (enabling
// needs MFA), fiscal years, the chart of accounts, series and vouchers.
// Reading needs club.accounting.read (the board and the auditor), changing
// the books club.accounting.manage, the year's locking rules
// club.accounting.close with MFA. People only through the presenter.
import { localName } from "@laganda/country-packs";
import {
  type AccountingObject,
  type AccountingObjectList,
  AccountingObjectListSchema,
  AccountingObjectSchema,
  type AccountingSettings,
  AccountingSettingsSchema,
  type AccountListQuery,
  AccountListQuerySchema,
  type AttachVoucherDocumentInput,
  AttachVoucherDocumentSchema,
  ClubParamsSchema,
  type CreateAccountingObjectInput,
  CreateAccountingObjectSchema,
  type CreateFiscalYearInput,
  CreateFiscalYearSchema,
  type CreateGroupCostCentresInput,
  CreateGroupCostCentresSchema,
  type CreateLedgerAccountInput,
  CreateLedgerAccountSchema,
  type CreateRevaluationInput,
  CreateRevaluationSchema,
  type CreateVatSettlementInput,
  CreateVatSettlementSchema,
  type CreateVoucherSeriesInput,
  CreateVoucherSeriesSchema,
  debitCredit,
  type EnableAccountingInput,
  EnableAccountingSchema,
  type FiscalYear,
  type FiscalYearList,
  FiscalYearListSchema,
  FiscalYearSchema,
  type LedgerAccount,
  type LedgerAccountPage,
  LedgerAccountPageSchema,
  LedgerAccountSchema,
  type LockPeriodInput,
  LockPeriodSchema,
  type PersonSummary,
  type ReverseVoucherInput,
  ReverseVoucherSchema,
  type UpdateAccountingObjectInput,
  UpdateAccountingObjectSchema,
  type UpdateAccountingSettingsInput,
  UpdateAccountingSettingsSchema,
  type UpdateFiscalYearInput,
  UpdateFiscalYearSchema,
  type UpdateLedgerAccountInput,
  UpdateLedgerAccountSchema,
  type UpdateVoucherSeriesInput,
  UpdateVoucherSeriesSchema,
  type Voucher,
  type VoucherInput,
  VoucherInputSchema,
  type VoucherListQuery,
  VoucherListQuerySchema,
  type VoucherPage,
  VoucherPageSchema,
  VoucherSchema,
  type VoucherSeries,
  type VoucherSeriesList,
  VoucherSeriesListSchema,
  VoucherSeriesSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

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
import type { AccountRow, ObjectRow, SeriesRow, YearRow } from "./accounting.repository.ts";
import { AccountingService, type VoucherView } from "./accounting.service.ts";

const TAGS = ["accounting"];
const BASE = "clubs/:clubId/accounting";
const YearParamsSchema = ClubParamsSchema.extend({ fiscalYearId: z.uuid() });
const AccountParamsSchema = ClubParamsSchema.extend({ accountId: z.uuid() });
const SeriesParamsSchema = ClubParamsSchema.extend({ seriesId: z.uuid() });
const VoucherParamsSchema = ClubParamsSchema.extend({ voucherId: z.uuid() });
const AttachmentParamsSchema = VoucherParamsSchema.extend({ documentId: z.uuid() });
const ObjectParamsSchema = ClubParamsSchema.extend({ objectId: z.uuid() });

const toObject = (o: ObjectRow): AccountingObject => ({ ...o });

const toYear = (y: YearRow): FiscalYear => ({
  id: y.id,
  startsOn: y.startsOn,
  endsOn: y.endsOn,
  currency: y.currency,
  method: y.method,
  status: y.status,
  lockedThrough: y.lockedThrough,
  closedAt: y.closedAt?.toISOString() ?? null,
  hasPostedVouchers: y.hasPostedVouchers,
});

const toAccount = (a: AccountRow): LedgerAccount => ({
  id: a.id,
  number: a.number,
  name: a.name,
  kind: a.kind,
  vatCode: a.vatCode,
  sruCode: a.sruCode,
  currency: a.currency,
  active: a.active,
  used: a.used,
});

const toSeries = (s: SeriesRow): VoucherSeries => ({
  id: s.id,
  fiscalYearId: s.fiscalYearId,
  code: s.code,
  name: s.name,
  nextNumber: s.nextNumber,
});

@Controller()
export class AccountingController {
  private readonly accounting: AccountingService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(accounting: AccountingService, people: PeopleService, presenter: PersonPresenter) {
    this.accounting = accounting;
    this.people = people;
    this.presenter = presenter;
  }

  // --- Settings ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/settings`,
    summary: "Whether the club keeps its books here, its settings and the country's options",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: AccountingSettingsSchema,
  })
  @RequiresEntitlement("accounting")
  async settings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<AccountingSettings> {
    const view = await this.accounting.settings(tenantContext(authz, params.clubId));
    const s = view.settings;
    const rules = view.rules;
    const name = (names: Readonly<Record<string, string>>) => localName(names, view.language);
    return {
      enabled: s !== null,
      template: s?.template ?? null,
      vatEnabled: s?.vatEnabled ?? false,
      vatPeriod: s?.vatPeriod ?? "yearly",
      lockRule: s?.lockRule ?? rules?.lockRule ?? "adoption",
      reopenSignatures: s?.reopenSignatures ?? 3,
      reopenRequiresAuditor: s?.reopenRequiresAuditor ?? true,
      postingRules: s?.postingRules ?? {},
      attestation: s?.attestation ?? { mode: "off" },
      country: {
        code: view.country,
        bookCurrencies: [...(rules?.bookCurrencies ?? [])],
        defaultMethod: rules?.defaultMethod ?? "cash",
        defaultLockRule: rules?.lockRule ?? "adoption",
        templates: (rules?.charts ?? []).map((c) => ({
          key: c.key,
          name: name(c.names),
          accounts: c.accounts.length,
        })),
        vatCodes: (rules?.vatCodes ?? []).map((v) => ({
          code: v.code,
          name: name(v.names),
          rate: v.rate,
          kind: v.kind,
        })),
      },
    };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/enable`,
    summary: "Start keeping the books: the chart from a template, the first fiscal year",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: EnableAccountingSchema },
    response: FiscalYearSchema,
    status: 201,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async enable(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: EnableAccountingInput,
  ): Promise<FiscalYear> {
    const context = tenantContext(authz, params.clubId);
    const { fiscalYearId } = await this.accounting.enable(context, body);
    const year = (await this.accounting.years(context)).find((y) => y.id === fiscalYearId);
    if (!year) throw new Error("fiscal year vanished");
    return toYear(year);
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/settings`,
    summary: "Change VAT and the posting rules",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: {
      params: ClubParamsSchema,
      body: UpdateAccountingSettingsSchema.pick({
        vatEnabled: true,
        vatPeriod: true,
        postingRules: true,
      }),
    },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("accounting")
  async updateSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: Pick<UpdateAccountingSettingsInput, "vatEnabled" | "vatPeriod" | "postingRules">,
  ): Promise<null> {
    await this.accounting.updateSettings(tenantContext(authz, params.clubId), {
      ...(body.vatEnabled === undefined ? {} : { vatEnabled: body.vatEnabled }),
      ...(body.vatPeriod === undefined ? {} : { vatPeriod: body.vatPeriod }),
      ...(body.postingRules === undefined ? {} : { postingRules: body.postingRules }),
    });
    return null;
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/settings/locking`,
    summary: "Change when a year is locked, how a reopening is signed and attestation",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: {
      params: ClubParamsSchema,
      body: UpdateAccountingSettingsSchema.pick({
        lockRule: true,
        reopenSignatures: true,
        reopenRequiresAuditor: true,
        attestation: true,
      }),
    },
    response: z.null(),
    status: 204,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async updateLocking(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body()
    body: Pick<
      UpdateAccountingSettingsInput,
      "lockRule" | "reopenSignatures" | "reopenRequiresAuditor" | "attestation"
    >,
  ): Promise<null> {
    await this.accounting.updateSettings(tenantContext(authz, params.clubId), {
      ...(body.lockRule === undefined ? {} : { lockRule: body.lockRule }),
      ...(body.reopenSignatures === undefined ? {} : { reopenSignatures: body.reopenSignatures }),
      ...(body.reopenRequiresAuditor === undefined
        ? {}
        : { reopenRequiresAuditor: body.reopenRequiresAuditor }),
      ...(body.attestation === undefined ? {} : { attestation: body.attestation }),
    });
    return null;
  }

  // --- Fiscal years --------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/fiscal-years`,
    summary: "The club's fiscal years, oldest first",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: FiscalYearListSchema,
  })
  @RequiresEntitlement("accounting")
  async years(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<FiscalYearList> {
    const years = await this.accounting.years(tenantContext(authz, params.clubId));
    return { items: years.map(toYear) };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years`,
    summary: "A new fiscal year right after the last (or right before the first)",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateFiscalYearSchema },
    response: FiscalYearSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createYear(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateFiscalYearInput,
  ): Promise<FiscalYear> {
    return toYear(await this.accounting.createYear(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/fiscal-years/:fiscalYearId`,
    summary: "Change an open year's book currency or method before anything is posted",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: YearParamsSchema, body: UpdateFiscalYearSchema },
    response: FiscalYearSchema,
  })
  @RequiresEntitlement("accounting")
  async updateYear(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: UpdateFiscalYearInput,
  ): Promise<FiscalYear> {
    return toYear(
      await this.accounting.updateYear(
        tenantContext(authz, params.clubId),
        params.fiscalYearId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "PUT",
    path: `${BASE}/fiscal-years/:fiscalYearId/lock`,
    summary: "Lock the year's dates up to a date (null or an earlier date unlocks)",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema, body: LockPeriodSchema },
    response: FiscalYearSchema,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async lockPeriod(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: LockPeriodInput,
  ): Promise<FiscalYear> {
    return toYear(
      await this.accounting.lockPeriod(
        tenantContext(authz, params.clubId),
        params.fiscalYearId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/close`,
    summary: "Close the year: the result to equity, the next year's opening balances",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema },
    response: FiscalYearSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async closeYear(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
  ): Promise<FiscalYear> {
    return toYear(
      await this.accounting.closeYear(tenantContext(authz, params.clubId), params.fiscalYearId),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/reopen`,
    summary: "Reopen a closed year before it is adopted (the closing is reversed)",
    tags: TAGS,
    access: { permission: "club.accounting.close", resource: "club" },
    request: { params: YearParamsSchema },
    response: FiscalYearSchema,
    status: 200,
  })
  @RequireMfa()
  @RequiresEntitlement("accounting")
  async reopenYear(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
  ): Promise<FiscalYear> {
    return toYear(
      await this.accounting.reopenYear(tenantContext(authz, params.clubId), params.fiscalYearId),
    );
  }

  // --- Dimensions ----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/objects`,
    summary: "The club's cost centres and projects",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: AccountingObjectListSchema,
  })
  @RequiresEntitlement("accounting")
  async objects(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<AccountingObjectList> {
    const rows = await this.accounting.objects(tenantContext(authz, params.clubId));
    return { items: rows.map(toObject) };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/objects`,
    summary: "Add a cost centre (a group's or the club's own) or a project (an event's or own)",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateAccountingObjectSchema },
    response: AccountingObjectSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createObject(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateAccountingObjectInput,
  ): Promise<AccountingObject> {
    return toObject(await this.accounting.createObject(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/group-cost-centres`,
    summary: "Create the cost centres that groups (and the groups above them) lack",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateGroupCostCentresSchema },
    response: AccountingObjectListSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createGroupCostCentres(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateGroupCostCentresInput,
  ): Promise<AccountingObjectList> {
    const rows = await this.accounting.createGroupCostCentres(
      tenantContext(authz, params.clubId),
      body,
    );
    return { items: rows.map(toObject) };
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/objects/:objectId`,
    summary: "Rename, recode or deactivate a cost centre or project",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ObjectParamsSchema, body: UpdateAccountingObjectSchema },
    response: AccountingObjectSchema,
  })
  @RequiresEntitlement("accounting")
  async updateObject(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; objectId: string },
    @Body() body: UpdateAccountingObjectInput,
  ): Promise<AccountingObject> {
    return toObject(
      await this.accounting.updateObject(
        tenantContext(authz, params.clubId),
        params.objectId,
        body,
      ),
    );
  }

  // --- Accounts ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/accounts`,
    summary: "The chart of accounts in number order",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: AccountListQuerySchema },
    response: LedgerAccountPageSchema,
  })
  @RequiresEntitlement("accounting")
  async accounts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: AccountListQuery,
  ): Promise<LedgerAccountPage> {
    const page = await this.accounting.accounts(tenantContext(authz, params.clubId), query);
    return { items: page.items.map(toAccount), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/accounts`,
    summary: "Add an account to the chart",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateLedgerAccountSchema },
    response: LedgerAccountSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateLedgerAccountInput,
  ): Promise<LedgerAccount> {
    return toAccount(
      await this.accounting.createAccount(tenantContext(authz, params.clubId), body),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/accounts/:accountId`,
    summary: "Rename, deactivate or change an account (its kind only while unused)",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: AccountParamsSchema, body: UpdateLedgerAccountSchema },
    response: LedgerAccountSchema,
  })
  @RequiresEntitlement("accounting")
  async updateAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; accountId: string },
    @Body() body: UpdateLedgerAccountInput,
  ): Promise<LedgerAccount> {
    return toAccount(
      await this.accounting.updateAccount(
        tenantContext(authz, params.clubId),
        params.accountId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: `${BASE}/accounts/:accountId`,
    summary: "Delete an unused account",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: AccountParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("accounting")
  async deleteAccount(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; accountId: string },
  ): Promise<null> {
    await this.accounting.deleteAccount(tenantContext(authz, params.clubId), params.accountId);
    return null;
  }

  // --- Series --------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/fiscal-years/:fiscalYearId/series`,
    summary: "A year's voucher series and their next numbers",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: YearParamsSchema },
    response: VoucherSeriesListSchema,
  })
  @RequiresEntitlement("accounting")
  async series(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
  ): Promise<VoucherSeriesList> {
    const rows = await this.accounting.seriesOfYear(
      tenantContext(authz, params.clubId),
      params.fiscalYearId,
    );
    return { items: rows.map(toSeries) };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/series`,
    summary: "Add a voucher series to an open year",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: YearParamsSchema, body: CreateVoucherSeriesSchema },
    response: VoucherSeriesSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createSeries(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: CreateVoucherSeriesInput,
  ): Promise<VoucherSeries> {
    return toSeries(
      await this.accounting.createSeries(
        tenantContext(authz, params.clubId),
        params.fiscalYearId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: `${BASE}/series/:seriesId`,
    summary: "Rename a voucher series",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: SeriesParamsSchema, body: UpdateVoucherSeriesSchema },
    response: VoucherSeriesSchema,
  })
  @RequiresEntitlement("accounting")
  async renameSeries(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; seriesId: string },
    @Body() body: UpdateVoucherSeriesInput,
  ): Promise<VoucherSeries> {
    return toSeries(
      await this.accounting.renameSeries(
        tenantContext(authz, params.clubId),
        params.seriesId,
        body.name,
      ),
    );
  }

  // --- Vouchers ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: `${BASE}/vouchers`,
    summary: "A year's vouchers, newest first (filters: status, series)",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: VoucherListQuerySchema },
    response: VoucherPageSchema,
  })
  @RequiresEntitlement("accounting")
  async vouchers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: VoucherListQuery,
  ): Promise<VoucherPage> {
    const page = await this.accounting.vouchers(tenantContext(authz, params.clubId), query);
    return {
      items: page.items.map((v) => ({
        id: v.id,
        fiscalYearId: v.fiscalYearId,
        series: { id: v.seriesId, code: v.seriesCode },
        number: v.number,
        date: v.date,
        text: v.text,
        status: v.status,
        totalMinor: v.totalMinor,
        attachments: v.attachments,
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/vouchers/:voucherId`,
    summary: "A voucher with its lines and attachments",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: VoucherParamsSchema },
    response: VoucherSchema,
  })
  @RequiresEntitlement("accounting")
  async voucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.voucher(tenantContext(authz, params.clubId), params.voucherId),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/revaluation`,
    summary: "Draft the revaluation of the currency accounts at the Riksbank's rate",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: YearParamsSchema, body: CreateRevaluationSchema },
    response: VoucherSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createRevaluation(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: CreateRevaluationInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.createRevaluation(
        tenantContext(authz, params.clubId),
        params.fiscalYearId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/fiscal-years/:fiscalYearId/vat-settlement`,
    summary: "Draft the settlement of a period's VAT (to the settlement account)",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: YearParamsSchema, body: CreateVatSettlementSchema },
    response: VoucherSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createVatSettlement(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; fiscalYearId: string },
    @Body() body: CreateVatSettlementInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.createVatSettlement(
        tenantContext(authz, params.clubId),
        params.fiscalYearId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/vouchers`,
    summary: "Record a voucher as a draft",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: VoucherInputSchema },
    response: VoucherSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async createVoucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: VoucherInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.createDraft(tenantContext(authz, params.clubId), body),
    );
  }

  @Endpoint({
    method: "PUT",
    path: `${BASE}/vouchers/:voucherId`,
    summary: "Change a draft (a posted voucher never changes)",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: VoucherParamsSchema, body: VoucherInputSchema },
    response: VoucherSchema,
  })
  @RequiresEntitlement("accounting")
  async updateVoucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
    @Body() body: VoucherInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.updateDraft(
        tenantContext(authz, params.clubId),
        params.voucherId,
        body,
      ),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: `${BASE}/vouchers/:voucherId`,
    summary: "Delete a draft",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: VoucherParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("accounting")
  async deleteVoucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
  ): Promise<null> {
    await this.accounting.deleteDraft(tenantContext(authz, params.clubId), params.voucherId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/vouchers/:voucherId/post`,
    summary: "Post a draft: it balances and gets the series' next number",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: VoucherParamsSchema },
    response: VoucherSchema,
    status: 200,
  })
  @RequiresEntitlement("accounting")
  async postVoucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.post(tenantContext(authz, params.clubId), params.voucherId),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/vouchers/:voucherId/reverse`,
    summary: "Correct a posted voucher: a draft that reverses it",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: VoucherParamsSchema, body: ReverseVoucherSchema },
    response: VoucherSchema,
    status: 201,
  })
  @RequiresEntitlement("accounting")
  async reverseVoucher(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
    @Body() body: ReverseVoucherInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.reverse(tenantContext(authz, params.clubId), params.voucherId, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/vouchers/:voucherId/attachments`,
    summary: "Attach a document (a receipt) to a voucher; a posted voucher's are kept",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: VoucherParamsSchema, body: AttachVoucherDocumentSchema },
    response: VoucherSchema,
    status: 200,
  })
  @RequiresEntitlement("accounting")
  async attach(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string },
    @Body() body: AttachVoucherDocumentInput,
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.attach(
        tenantContext(authz, params.clubId),
        params.voucherId,
        body.documentId,
      ),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: `${BASE}/vouchers/:voucherId/attachments/:documentId`,
    summary: "Remove an attachment from a draft",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: AttachmentParamsSchema },
    response: VoucherSchema,
  })
  @RequiresEntitlement("accounting")
  async detach(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; voucherId: string; documentId: string },
  ): Promise<Voucher> {
    return this.present(
      authz,
      params.clubId,
      await this.accounting.detach(
        tenantContext(authz, params.clubId),
        params.voucherId,
        params.documentId,
      ),
    );
  }

  private async present(
    authz: RequestAuthorization,
    clubId: string,
    view: VoucherView,
  ): Promise<Voucher> {
    const v = view.voucher;
    const ids = [v.counterpartPersonId, v.registeredByPersonId, v.postedByPersonId].filter(
      (id): id is string => Boolean(id),
    );
    let persons = new Map<string, PersonSummary>();
    if (ids.length > 0) {
      const rows = await this.people.summaries(tenantContext(authz, clubId), [...new Set(ids)]);
      persons = new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
    }
    const person = (id: string | null) => (id ? (persons.get(id) ?? null) : null);
    return {
      id: v.id,
      fiscalYearId: v.fiscalYearId,
      series: { id: v.seriesId, code: v.seriesCode },
      number: v.number,
      date: v.date,
      text: v.text,
      status: v.status,
      totalMinor: v.totalMinor,
      counterpart: v.counterpartPersonId
        ? { kind: "person", person: person(v.counterpartPersonId) }
        : v.counterpartName
          ? { kind: "name", name: v.counterpartName }
          : null,
      source: v.source,
      sourceId: v.sourceId,
      reversesVoucherId: v.reversesVoucherId,
      reversedByVoucherId: v.reversedByVoucherId,
      balanced: view.lines.length >= 2 && view.lines.reduce((s, l) => s + l.amountMinor, 0) === 0,
      registeredBy: person(v.registeredByPersonId),
      registeredAt: v.registeredAt.toISOString(),
      postedBy: person(v.postedByPersonId),
      postedAt: v.postedAt?.toISOString() ?? null,
      lines: view.lines.map((l) => ({
        id: l.id,
        position: l.position,
        account: { id: l.accountId, number: l.accountNumber, name: l.accountName },
        ...debitCredit(l.amountMinor),
        foreign:
          l.originalCurrency !== null &&
          l.originalAmountMinor !== null &&
          l.rate !== null &&
          l.rateDate !== null &&
          l.rateSource !== null
            ? {
                amountMinor: l.originalAmountMinor,
                currency: l.originalCurrency,
                rate: l.rate,
                rateDate: l.rateDate,
                rateSource: l.rateSource,
              }
            : null,
        vatCode: l.vatCode,
        costCentreId: l.costCentreId,
        projectId: l.projectId,
        text: l.text,
      })),
      attachments: view.attachments,
    };
  }
}
