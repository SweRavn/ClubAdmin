// SPDX-License-Identifier: AGPL-3.0-only
// The books' reports (P3.5 decision 9): the journal (grundbok), the general
// ledger (huvudbok), the trial balance (saldobalans), the income statement
// (resultaträkning) with the same period a year earlier and the balance
// sheet (balansräkning) against the year's opening balances, in the
// layouts of the club's country pack. Reading needs club.accounting.read.
// Counterparts are never part of a report.
import {
  getCountryPack,
  isSupportedCountry,
  localName,
  type ReportSection,
  sectionOf,
} from "@laganda/country-packs";
import type { Database, TenantContext, Tx } from "@laganda/db";
import type {
  BalanceSheet,
  BalanceSheetQuery,
  IncomeStatement,
  Journal,
  JournalQuery,
  Ledger,
  LedgerQuery,
  ReportQuery,
  TrialBalance,
  VatQuery,
  VatReport,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./accounting.repository.ts";
import * as reports from "./reports.repository.ts";

const OTHER_SECTION = { sv: "Övrigt", nb: "Annet", en: "Other" };

/** ISO date `months` later (the same day, or the month's last). */
function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const SHEET_KINDS = new Set(["asset", "liability", "equity"]);

type Section = IncomeStatement["sections"][number];

/** The VAT of a period (P3.5 decision 8): per code, per box of the return, and net. */
export interface VatFigures {
  codes: VatReport["codes"];
  boxes: VatReport["boxes"];
  unassignedMinor: number;
  outputMinor: number;
  inputMinor: number;
  netMinor: number;
  /** Each VAT account's movement in the period (signed, debit positive). */
  vatAccounts: { accountId: string; amountMinor: number }[];
}

/**
 * Sums a period's VAT. The base of a code is its lines on other accounts,
 * its VAT the lines on its VAT account: lines with the code, and lines
 * without one when the account's codes agree on kind and box (input VAT of
 * all rates on one account). Output VAT and bases count credits, input VAT
 * debits.
 */
export async function vatFigures(
  tx: Tx,
  settings: repo.SettingsRow,
  country: string,
  language: string,
  period: { yearId: string; from: string; to: string },
): Promise<VatFigures> {
  if (!isSupportedCountry(country)) throw new DomainError("accounting_template_unknown");
  const codes = getCountryPack(country).accounting.vatCodes;
  const rules: Readonly<Record<string, string | undefined>> = settings.postingRules;
  const numbers = [
    ...new Set(codes.flatMap((c) => (c.vatRole ? [rules[c.vatRole] ?? ""] : []))),
  ].filter(Boolean);
  const accounts = await repo.accountsByNumbers(tx, numbers);
  const codesOf = new Map<string, typeof codes>();
  for (const c of codes) {
    const account = c.vatRole ? accounts.get(rules[c.vatRole] ?? "") : undefined;
    if (account) codesOf.set(account.id, [...(codesOf.get(account.id) ?? []), c]);
  }
  const sums = await reports.vatSums(tx, { ...period, vatAccountIds: [...codesOf.keys()] });
  const sign = (kind: string) => (kind === "input" ? 1 : -1);
  const perCode = new Map(codes.map((c) => [c.code, { base: 0, vat: 0 }]));
  const boxes = new Map<string, number>();
  const toBox = (box: string | undefined, amount: number) => {
    if (box) boxes.set(box, (boxes.get(box) ?? 0) + amount);
  };
  let output = 0;
  let input = 0;
  let unassigned = 0;
  const vatAccounts = new Map<string, number>();
  for (const s of sums) {
    const candidates = codesOf.get(s.accountId);
    if (candidates) {
      vatAccounts.set(s.accountId, (vatAccounts.get(s.accountId) ?? 0) + s.amountMinor);
      const tagged = candidates.find((c) => c.code === s.vatCode);
      const first = candidates[0];
      const agree =
        first !== undefined &&
        candidates.every((c) => c.kind === first.kind && c.boxes.vat === first.boxes.vat);
      const code = tagged ?? (agree ? first : undefined);
      if (!code) {
        unassigned -= s.amountMinor;
        continue;
      }
      const amount = sign(code.kind) * s.amountMinor;
      if (tagged !== undefined || candidates.length === 1) {
        const figures = perCode.get(code.code);
        if (figures) figures.vat += amount;
      }
      toBox(code.boxes.vat, amount);
      if (code.kind === "input") input += amount;
      else output += amount;
      continue;
    }
    const code = codes.find((c) => c.code === s.vatCode);
    if (!code) continue;
    const amount = sign(code.kind) * s.amountMinor;
    const figures = perCode.get(code.code);
    if (figures) figures.base += amount;
    toBox(code.boxes.base, amount);
  }
  return {
    codes: codes.map((c) => ({
      code: c.code,
      name: localName(c.names, language),
      kind: c.kind,
      rate: c.rate,
      baseMinor: perCode.get(c.code)?.base ?? 0,
      vatMinor: perCode.get(c.code)?.vat ?? 0,
    })),
    boxes: [...boxes.entries()]
      .map(([box, amountMinor]) => ({ box, amountMinor }))
      .sort((a, b) => a.box.localeCompare(b.box, undefined, { numeric: true })),
    unassignedMinor: unassigned,
    outputMinor: output,
    inputMinor: input,
    netMinor: output - input + unassigned,
    vatAccounts: [...vatAccounts.entries()].map(([accountId, amountMinor]) => ({
      accountId,
      amountMinor,
    })),
  };
}

export class AccountingReportsService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  trialBalance(context: TenantContext, query: ReportQuery): Promise<TrialBalance> {
    return this.db.withTenant(context, async (tx) => {
      const { year, from, to } = await this.period(tx, query.fiscalYearId, query.from, query.to);
      const sums = await reports.accountSums(tx, {
        year,
        from,
        to,
        costCentreId: query.costCentreId,
        projectId: query.projectId,
      });
      const rows = sums.map((s) => ({
        account: { id: s.accountId, number: s.number, name: s.name },
        kind: s.kind,
        openingMinor: s.beforeMinor,
        debitMinor: s.debitMinor,
        creditMinor: s.creditMinor,
        closingMinor: s.beforeMinor + s.debitMinor - s.creditMinor,
      }));
      return {
        fiscalYearId: year.id,
        from,
        to,
        currency: year.currency,
        rows,
        debitMinor: rows.reduce((sum, r) => sum + r.debitMinor, 0),
        creditMinor: rows.reduce((sum, r) => sum + r.creditMinor, 0),
      };
    });
  }

  incomeStatement(context: TenantContext, query: ReportQuery): Promise<IncomeStatement> {
    return this.db.withTenant(context, (tx) => this.incomeStatementInTx(tx, query));
  }

  /** The same in the caller's tenant transaction (P3.10: the annual meeting's papers). */
  async incomeStatementInTx(tx: Tx, query: ReportQuery): Promise<IncomeStatement> {
    const settings = await this.settings(tx);
    const { year, from, to } = await this.period(tx, query.fiscalYearId, query.from, query.to);
    const club = await repo.clubInfo(tx);
    const language = club.defaultLocale.slice(0, 2);
    const layout = this.layout(club.country).incomeStatement;
    // The closing's result account is not part of the statement (it moves the result away).
    const transfer = settings.postingRules.result_transfer ?? null;
    const dims = { costCentreId: query.costCentreId, projectId: query.projectId };
    const current = await reports.accountSums(tx, { year, from, to, ...dims });

    const previous = (await repo.years(tx)).find((y) => y.endsOn === addDays(year.startsOn, -1));
    let comparison: { from: string; to: string } | null = null;
    let earlier: reports.AccountSums[] = [];
    if (previous) {
      const cFrom = [addMonths(from, -12), previous.startsOn].sort().at(-1) ?? previous.startsOn;
      const cTo = [addMonths(to, -12), previous.endsOn].sort()[0] ?? previous.endsOn;
      if (cFrom <= cTo) {
        comparison = { from: cFrom, to: cTo };
        earlier = await reports.accountSums(tx, {
          year: previous,
          from: cFrom,
          to: cTo,
          ...dims,
        });
      }
    }
    const amounts = (sums: reports.AccountSums[]) =>
      sums
        .filter((s) => !SHEET_KINDS.has(s.kind) && s.number !== transfer)
        .map((s) => ({ ...s, amountMinor: s.creditMinor - s.debitMinor }));
    const sections = this.sections(
      layout,
      amounts(current),
      comparison ? amounts(earlier) : null,
      language,
    );
    return {
      fiscalYearId: year.id,
      from,
      to,
      currency: year.currency,
      comparison,
      sections,
      resultMinor: sections.reduce((sum, s) => sum + s.totalMinor, 0),
      comparisonResultMinor: comparison
        ? sections.reduce((sum, s) => sum + (s.comparisonMinor ?? 0), 0)
        : null,
    };
  }

  balanceSheet(context: TenantContext, query: BalanceSheetQuery): Promise<BalanceSheet> {
    return this.db.withTenant(context, (tx) => this.balanceSheetInTx(tx, query));
  }

  /** The same in the caller's tenant transaction (P3.10: the annual meeting's papers). */
  async balanceSheetInTx(tx: Tx, query: BalanceSheetQuery): Promise<BalanceSheet> {
    await this.settings(tx);
    const { year, to } = await this.period(tx, query.fiscalYearId, undefined, query.date);
    const club = await repo.clubInfo(tx);
    const language = club.defaultLocale.slice(0, 2);
    const layout = this.layout(club.country).balanceSheet;
    const sums = await reports.accountSums(tx, { year, from: year.startsOn, to });
    const sheet = sums.filter((s) => SHEET_KINDS.has(s.kind));
    // Assets as debit balances, equity and liabilities as credit balances.
    const sign = (s: reports.AccountSums) => (s.kind === "asset" ? 1 : -1);
    const closing = sheet.map((s) => ({
      ...s,
      amountMinor: sign(s) * (s.beforeMinor + s.debitMinor - s.creditMinor),
    }));
    const opening = sheet.map((s) => ({ ...s, amountMinor: sign(s) * s.beforeMinor }));
    const kinds = new Map(sheet.map((s) => [s.accountId, s.kind]));
    const sections = this.sections(layout, closing, opening, language).map((section) => {
      const side =
        layout.find((l) => l.key === section.key)?.side ??
        (section.accounts.some((a) => kinds.get(a.account.id) === "asset")
          ? "assets"
          : "equity_liabilities");
      return { ...section, side };
    });
    const yearResultMinor = -sums
      .filter((s) => !SHEET_KINDS.has(s.kind))
      .reduce((sum, s) => sum + s.beforeMinor + s.debitMinor - s.creditMinor, 0);
    const side = (which: "assets" | "equity_liabilities") =>
      sections.filter((s) => s.side === which).reduce((sum, s) => sum + s.totalMinor, 0);
    return {
      fiscalYearId: year.id,
      date: to,
      currency: year.currency,
      comparisonDate: year.startsOn,
      sections,
      yearResultMinor,
      assetsMinor: side("assets"),
      equityLiabilitiesMinor: side("equity_liabilities") + yearResultMinor,
    };
  }

  vat(context: TenantContext, query: VatQuery): Promise<VatReport> {
    return this.db.withTenant(context, async (tx) => {
      const settings = await this.settings(tx);
      if (!settings.vatEnabled) throw new DomainError("accounting_vat_off");
      const { year, from, to } = await this.period(tx, query.fiscalYearId, query.from, query.to);
      const club = await repo.clubInfo(tx);
      const figures = await vatFigures(tx, settings, club.country, club.defaultLocale.slice(0, 2), {
        yearId: year.id,
        from,
        to,
      });
      return {
        fiscalYearId: year.id,
        from,
        to,
        currency: year.currency,
        codes: figures.codes,
        boxes: figures.boxes,
        unassignedMinor: figures.unassignedMinor,
        outputMinor: figures.outputMinor,
        inputMinor: figures.inputMinor,
        netMinor: figures.netMinor,
      };
    });
  }

  journal(context: TenantContext, query: JournalQuery): Promise<Journal> {
    return this.db.withTenant(context, async (tx) => {
      const { year, from, to } = await this.period(tx, query.fiscalYearId, query.from, query.to);
      const { vouchers, lines } = await reports.journal(tx, {
        yearId: year.id,
        from,
        to,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const page = vouchers.slice(0, query.limit);
      const byVoucher = new Map<string, reports.JournalLine[]>();
      for (const line of lines) {
        byVoucher.set(line.voucherId, [...(byVoucher.get(line.voucherId) ?? []), line]);
      }
      return {
        fiscalYearId: year.id,
        currency: year.currency,
        items: page.map((v) => ({
          voucherId: v.voucherId,
          series: v.series,
          number: v.number,
          date: v.date,
          text: v.text,
          registeredAt: v.registeredAt.toISOString(),
          postedAt: v.postedAt.toISOString(),
          reversesVoucherId: v.reversesVoucherId,
          lines: (byVoucher.get(v.voucherId) ?? []).map((l) => ({
            account: { id: l.accountId, number: l.number, name: l.name },
            debitMinor: Math.max(l.amountMinor, 0),
            creditMinor: Math.max(-l.amountMinor, 0),
            costCentre: l.costCentre,
            project: l.project,
            text: l.text,
          })),
        })),
        nextCursor: vouchers.length > query.limit ? (page.at(-1)?.voucherId ?? null) : null,
      };
    });
  }

  ledger(context: TenantContext, query: LedgerQuery): Promise<Ledger> {
    return this.db.withTenant(context, async (tx) => {
      const { year, from, to } = await this.period(tx, query.fiscalYearId, query.from, query.to);
      const account = await repo.account(tx, query.accountId);
      if (!account) throw new DomainError("not_found");
      const { beforePageMinor, lines } = await reports.ledger(tx, {
        yearId: year.id,
        from,
        to,
        costCentreId: query.costCentreId,
        projectId: query.projectId,
        accountId: account.id,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const page = lines.slice(0, query.limit);
      let balance = beforePageMinor;
      return {
        fiscalYearId: year.id,
        currency: year.currency,
        account: { id: account.id, number: account.number, name: account.name },
        openingMinor: beforePageMinor,
        items: page.map((l) => {
          balance += l.amountMinor;
          return {
            lineId: l.lineId,
            voucherId: l.voucherId,
            series: l.series,
            number: l.number,
            date: l.date,
            text: l.text,
            debitMinor: Math.max(l.amountMinor, 0),
            creditMinor: Math.max(-l.amountMinor, 0),
            balanceMinor: balance,
          };
        }),
        nextCursor: lines.length > query.limit ? (page.at(-1)?.lineId ?? null) : null,
      };
    });
  }

  // --- Internals -----------------------------------------------------------------------

  private async settings(tx: Tx): Promise<repo.SettingsRow> {
    const settings = await repo.settings(tx);
    if (!settings) throw new DomainError("accounting_off");
    return settings;
  }

  /** The year and a period of it (default: the whole year). */
  private async period(
    tx: Tx,
    yearId: string,
    from: string | undefined,
    to: string | undefined,
  ): Promise<{ year: repo.YearRow; from: string; to: string }> {
    await this.settings(tx);
    const year = await repo.year(tx, yearId);
    if (!year) throw new DomainError("not_found");
    const start = from ?? year.startsOn;
    const end = to ?? year.endsOn;
    if (start < year.startsOn || end > year.endsOn || start > end) {
      throw new DomainError("invalid_input");
    }
    return { year, from: start, to: end };
  }

  private layout(country: string) {
    if (!isSupportedCountry(country)) throw new DomainError("accounting_template_unknown");
    return getCountryPack(country).accounting.reports;
  }

  /** Accounts in the layout's lines (in layout order), the unplaced in "Other". */
  private sections(
    layout: readonly ReportSection[],
    current: readonly (reports.AccountSums & { amountMinor: number })[],
    comparison: readonly (reports.AccountSums & { amountMinor: number })[] | null,
    language: string,
  ): Section[] {
    const other: ReportSection = { key: "other", names: OTHER_SECTION, prefixes: [] };
    const compared = new Map((comparison ?? []).map((c) => [c.accountId, c]));
    const accounts = new Map(current.map((c) => [c.accountId, c]));
    for (const c of comparison ?? []) {
      if (!accounts.has(c.accountId)) accounts.set(c.accountId, { ...c, amountMinor: 0 });
    }
    const placed = new Map<string, Section>();
    for (const section of [...layout, other]) {
      placed.set(section.key, {
        key: section.key,
        name: localName(section.names, language),
        accounts: [],
        totalMinor: 0,
        comparisonMinor: comparison ? 0 : null,
      });
    }
    for (const a of [...accounts.values()].sort((x, y) => x.number.localeCompare(y.number))) {
      const key = sectionOf(layout, a.number)?.key ?? "other";
      const section = placed.get(key);
      if (!section) continue;
      const before = comparison ? (compared.get(a.accountId)?.amountMinor ?? 0) : null;
      if (a.amountMinor === 0 && !before) continue;
      section.accounts.push({
        account: { id: a.accountId, number: a.number, name: a.name },
        amountMinor: a.amountMinor,
        comparisonMinor: before,
      });
      section.totalMinor += a.amountMinor;
      if (section.comparisonMinor !== null) section.comparisonMinor += before ?? 0;
    }
    return [...placed.values()].filter((s) => s.key !== "other" || s.accounts.length > 0);
  }
}
