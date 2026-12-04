// SPDX-License-Identifier: AGPL-3.0-only
// The books' reports over REST (P3.5 decision 9): on screen as JSON and as
// CSV (one export endpoint for every report, all rows). Reading needs
// club.accounting.read; reports never contain counterparts.
import {
  type BalanceSheet,
  type BalanceSheetQuery,
  BalanceSheetQuerySchema,
  BalanceSheetSchema,
  ClubParamsSchema,
  type IncomeStatement,
  IncomeStatementSchema,
  type Journal,
  type JournalQuery,
  JournalQuerySchema,
  JournalSchema,
  type Ledger,
  type LedgerQuery,
  LedgerQuerySchema,
  LedgerSchema,
  type ReportExportQuery,
  ReportExportQuerySchema,
  type ReportQuery,
  ReportQuerySchema,
  type TrialBalance,
  TrialBalanceSchema,
  type VatQuery,
  VatQuerySchema,
  type VatReport,
  VatReportSchema,
  z,
} from "@clubadmin/shared";
import { Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { AccountingReportsService } from "./reports.service.ts";

const TAGS = ["accounting"];
const BASE = "clubs/:clubId/accounting/reports";
/** The longest export: a year's journal or ledger, page by page. */
const EXPORT_PAGE = 500;

/** A CSV cell: quoted when needed; text never read as a formula (amounts stay numbers). */
function csvCell(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (minor: number | null) => (minor === null ? "" : (minor / 100).toFixed(2));
const csv = (rows: readonly (readonly string[])[]) =>
  rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

@Controller()
export class AccountingReportsController {
  private readonly reports: AccountingReportsService;

  constructor(reports: AccountingReportsService) {
    this.reports = reports;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/journal`,
    summary: "The journal: posted vouchers in registration order",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: JournalQuerySchema },
    response: JournalSchema,
  })
  @RequiresEntitlement("accounting")
  async journal(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: JournalQuery,
  ): Promise<Journal> {
    return this.reports.journal(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/ledger`,
    summary: "The general ledger of an account: its lines and running balance",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: LedgerQuerySchema },
    response: LedgerSchema,
  })
  @RequiresEntitlement("accounting")
  async ledger(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: LedgerQuery,
  ): Promise<Ledger> {
    return this.reports.ledger(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/trial-balance`,
    summary: "The trial balance: each account's opening, debit, credit and closing",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ReportQuerySchema },
    response: TrialBalanceSchema,
  })
  @RequiresEntitlement("accounting")
  async trialBalance(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: ReportQuery,
  ): Promise<TrialBalance> {
    return this.reports.trialBalance(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/income-statement`,
    summary: "The income statement with the same period a year earlier",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ReportQuerySchema },
    response: IncomeStatementSchema,
  })
  @RequiresEntitlement("accounting")
  async incomeStatement(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: ReportQuery,
  ): Promise<IncomeStatement> {
    return this.reports.incomeStatement(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/balance-sheet`,
    summary: "The balance sheet at a date against the year's opening balances",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: BalanceSheetQuerySchema },
    response: BalanceSheetSchema,
  })
  @RequiresEntitlement("accounting")
  async balanceSheet(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: BalanceSheetQuery,
  ): Promise<BalanceSheet> {
    return this.reports.balanceSheet(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/vat`,
    summary: "VAT of a period: per code, per box of the VAT return, and net",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: VatQuerySchema },
    response: VatReportSchema,
  })
  @RequiresEntitlement("accounting")
  async vat(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: VatQuery,
  ): Promise<VatReport> {
    return this.reports.vat(tenantContext(authz, params.clubId), query);
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/export`,
    summary: "A report as CSV (all rows)",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ReportExportQuerySchema },
    response: z.string(),
    responseType: "text/csv",
  })
  @RequiresEntitlement("accounting")
  async export(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: ReportExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const context = tenantContext(authz, params.clubId);
    const period = {
      fiscalYearId: query.fiscalYearId,
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
    };
    const dims = {
      ...(query.costCentreId ? { costCentreId: query.costCentreId } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
    };
    let rows: string[][];
    switch (query.report) {
      case "trial-balance": {
        const r = await this.reports.trialBalance(context, { ...period, ...dims });
        rows = [
          ["account", "name", "opening", "debit", "credit", "closing", "currency"],
          ...r.rows.map((x) => [
            x.account.number,
            x.account.name,
            amount(x.openingMinor),
            amount(x.debitMinor),
            amount(x.creditMinor),
            amount(x.closingMinor),
            r.currency,
          ]),
        ];
        break;
      }
      case "income-statement": {
        const r = await this.reports.incomeStatement(context, { ...period, ...dims });
        rows = [
          ["section", "account", "name", "amount", "comparison", "currency"],
          ...r.sections.flatMap((s) => [
            ...s.accounts.map((a) => [
              s.name,
              a.account.number,
              a.account.name,
              amount(a.amountMinor),
              amount(a.comparisonMinor),
              r.currency,
            ]),
            [s.name, "", "", amount(s.totalMinor), amount(s.comparisonMinor), r.currency],
          ]),
          ["", "", "", amount(r.resultMinor), amount(r.comparisonResultMinor), r.currency],
        ];
        break;
      }
      case "balance-sheet": {
        const r = await this.reports.balanceSheet(context, {
          fiscalYearId: query.fiscalYearId,
          ...(query.date ? { date: query.date } : {}),
        });
        rows = [
          ["side", "section", "account", "name", "amount", "opening", "currency"],
          ...r.sections.flatMap((s) =>
            s.accounts.map((a) => [
              s.side,
              s.name,
              a.account.number,
              a.account.name,
              amount(a.amountMinor),
              amount(a.comparisonMinor),
              r.currency,
            ]),
          ),
          ["equity_liabilities", "", "", "", amount(r.yearResultMinor), "", r.currency],
        ];
        break;
      }
      case "vat": {
        const r = await this.reports.vat(context, period);
        rows = [
          ["code", "name", "kind", "rate", "base", "vat", "currency"],
          ...r.codes.map((c) => [
            c.code,
            c.name,
            c.kind,
            String(c.rate),
            amount(c.baseMinor),
            amount(c.vatMinor),
            r.currency,
          ]),
          [],
          ["box", "", "", "", "amount", "", "currency"],
          ...r.boxes.map((b) => [b.box, "", "", "", amount(b.amountMinor), "", r.currency]),
          ["net", "", "", "", amount(r.netMinor), "", r.currency],
        ];
        break;
      }
      case "journal": {
        rows = [
          [
            "series",
            "number",
            "date",
            "text",
            "account",
            "name",
            "debit",
            "credit",
            "cost_centre",
            "project",
            "currency",
          ],
        ];
        let cursor: string | undefined;
        do {
          const page = await this.reports.journal(context, {
            ...period,
            limit: EXPORT_PAGE,
            ...(cursor ? { cursor } : {}),
          });
          for (const v of page.items) {
            for (const l of v.lines) {
              rows.push([
                v.series,
                String(v.number),
                v.date,
                l.text ?? v.text,
                l.account.number,
                l.account.name,
                amount(l.debitMinor),
                amount(l.creditMinor),
                l.costCentre ?? "",
                l.project ?? "",
                page.currency,
              ]);
            }
          }
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        break;
      }
      case "ledger": {
        if (!query.accountId) throw new DomainError("invalid_input");
        rows = [["series", "number", "date", "text", "debit", "credit", "balance", "currency"]];
        let cursor: string | undefined;
        do {
          const page = await this.reports.ledger(context, {
            ...period,
            ...dims,
            accountId: query.accountId,
            limit: EXPORT_PAGE,
            ...(cursor ? { cursor } : {}),
          });
          for (const l of page.items) {
            rows.push([
              l.series,
              String(l.number),
              l.date,
              l.text,
              amount(l.debitMinor),
              amount(l.creditMinor),
              amount(l.balanceMinor),
              page.currency,
            ]);
          }
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        break;
      }
    }
    void reply.header("content-type", "text/csv; charset=utf-8");
    void reply.header(
      "content-disposition",
      `attachment; filename="${query.report}-${query.fiscalYearId}.csv"`,
    );
    void reply.header("cache-control", "no-store");
    return csv(rows);
  }
}
