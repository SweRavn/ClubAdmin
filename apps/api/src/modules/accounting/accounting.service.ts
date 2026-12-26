// SPDX-License-Identifier: AGPL-3.0-only
// The club's bookkeeping (P3.5, ADR 0063): enabling it from a country
// pack's chart template, fiscal years, the chart of accounts, series and
// vouchers (drafts, posting with gapless numbers, reversal, attachments),
// and `postInTx` through which other modules (payments, fees, claims) post
// automatically. Every change of the books is audited (IDs and amounts);
// the record history keeps every row's changes.
import {
  type AccountingRules,
  type AccountKind,
  type ChartTemplate,
  getCountryPack,
  isSupportedCountry,
  kindOfNumber,
  localName,
} from "@laganda/country-packs";
import {
  audit,
  type Database,
  databaseError,
  isCheckViolation,
  isUniqueViolation,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type AccountingDimension,
  type AccountingMethod,
  type AccountListQuery,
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
  type EnableAccountingInput,
  EnableAccountingSchema,
  localDate,
  type LockPeriodInput,
  LockPeriodSchema,
  type PostingRole,
  type PostingRules,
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
  uuidv7,
  type VoucherInput,
  VoucherInputSchema,
  type VoucherListQuery,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./accounting.repository.ts";
import { type AttestationGate, attestationGate } from "./attestation.ts";
import { convertMinor, type ExchangeRate, type ExchangeRatesService } from "./exchange-rates.ts";
import {
  type PeriodSumRow,
  periodSums,
  VAT_SETTLEMENT_SOURCE,
  vatSettlementIn,
} from "./reports.repository.ts";
import { vatFigures } from "./reports.service.ts";

export interface SettingsView {
  settings: repo.SettingsRow | null;
  country: string;
  language: string;
  rules: AccountingRules | null;
}

export interface VoucherView {
  voucher: repo.VoucherRow;
  lines: repo.LineRow[];
  attachments: { documentId: string; name: string }[];
}

/** What another module posts (P3.5 decision 7). */
export interface PostingInput {
  /** The posting module and its record: posted once (a repeat returns the first voucher). */
  source: string;
  sourceId: string;
  /** The business date; a locked or closed date posts on the first open date instead. */
  date: string;
  /** The series' code (B payments, C fees, D claims, …); created in the year when missing. */
  seriesCode: string;
  text: string;
  counterpartPersonId?: string | null;
  /** Documents (receipts) attached to the voucher (ADR 0049), added by the system. */
  attachmentDocumentIds?: readonly string[];
  lines: readonly {
    /** A posting role (mapped by the club's rules) or an account number of the chart. */
    role?: PostingRole;
    accountNumber?: string;
    /** Minor units of the book currency; debit positive. */
    amountMinor: number;
    vatCode?: string | null;
    costCentreId?: string | null;
    projectId?: string | null;
    text?: string | null;
  }[];
}

const MAX_RANGE_DAYS = 550;

/** The series of the year-end closing and its texts (P3.5 decision 8). */
const CLOSING_SERIES = "Y";
const CLOSING_TEXT = {
  sv: "Bokslut: årets resultat",
  nb: "Årsavslutning: årsresultat",
  en: "Year-end closing: result for the year",
};
/** The series and text of a settlement of VAT (P3.5 decision 8). */
const VAT_SETTLEMENT_SERIES = "A";
const VAT_SETTLEMENT_TEXT = {
  sv: "Momsavräkning",
  nb: "Oppgjør merverdiavgift",
  en: "VAT settlement",
};
const REVALUATION_TEXT = {
  sv: "Omvärdering av valutakonton",
  nb: "Omregning av valutakontoer",
  en: "Revaluation of currency accounts",
};
const REOPENING_TEXT = {
  sv: "Bokslutet återöppnat",
  nb: "Årsavslutningen gjenåpnet",
  en: "Year-end closing reopened",
};

/** ISO date `months` after `date` (the same day of the month, or the month's last). */
function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}

/** ISO date `days` after `date`. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The active objects of a dimension by name: what claimants and desk keepers choose from. */
export const activeObjects = (
  objects: readonly repo.ObjectRow[] | null,
  dimension: AccountingDimension,
): { id: string; name: string }[] =>
  (objects ?? [])
    .filter((o) => o.dimension === dimension && o.active)
    .map((o) => ({ id: o.id, name: o.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "sv"));

/** Refuses what is not one of `activeObjects` (also when the club keeps no books here). */
export function assertActiveObject(
  objects: readonly repo.ObjectRow[] | null,
  dimension: AccountingDimension,
  id: string | null | undefined,
): void {
  if (id && !activeObjects(objects, dimension).some((o) => o.id === id)) {
    throw new DomainError(dimension === "project" ? "project_invalid" : "cost_centre_invalid");
  }
}

export class AccountingService {
  private readonly db: Database;
  private readonly gate: AttestationGate;
  private readonly rates: ExchangeRatesService | null;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: { gate?: AttestationGate; rates?: ExchangeRatesService } = {},
    now?: () => Date,
  ) {
    this.db = db;
    this.gate = deps.gate ?? attestationGate;
    this.rates = deps.rates ?? null;
    this.now = now ?? (() => new Date());
  }

  // --- Settings ------------------------------------------------------------------------

  settings(context: TenantContext): Promise<SettingsView> {
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubInfo(tx);
      return {
        settings: await repo.settings(tx),
        country: club.country,
        language: club.defaultLocale.slice(0, 2),
        rules: isSupportedCountry(club.country) ? getCountryPack(club.country).accounting : null,
      };
    });
  }

  /** Enables bookkeeping: the chart from a template (or empty), the first year and its series. */
  enable(context: TenantContext, input: EnableAccountingInput): Promise<{ fiscalYearId: string }> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(EnableAccountingSchema, input);
      const me = actorPersonId(context);
      if (await repo.settings(tx, true)) throw new DomainError("accounting_on_already");
      const club = await repo.clubInfo(tx);
      const rules = this.rulesOf(club.country);
      const language = club.defaultLocale.slice(0, 2);
      let chart: ChartTemplate | null = null;
      if (data.template !== null) {
        chart = rules.charts.find((c) => c.key === data.template) ?? null;
        if (!chart) throw new DomainError("accounting_template_unknown");
      }
      await repo.insertSettings(tx, {
        id: uuidv7(),
        template: chart?.key ?? null,
        lockRule: rules.lockRule,
        postingRules: chart?.postingRoles ?? {},
        by: me,
      });
      if (chart) {
        await repo.insertAccounts(
          tx,
          chart.accounts.map((a) => ({
            id: uuidv7(),
            number: a.number,
            name: localName(a.names, language),
            kind: a.kind,
            vatCode: a.vatCode ?? null,
            sruCode: null,
            currency: null,
          })),
        );
      }
      const fiscalYearId = await this.insertYear(tx, rules, language, data.fiscalYear);
      await audit.record(tx, {
        action: "accounting.enabled",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: ["template", "fiscal_year"],
      });
      return { fiscalYearId };
    });
  }

  updateSettings(context: TenantContext, input: UpdateAccountingSettingsInput): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateAccountingSettingsSchema, input);
      const current = await this.requireSettings(tx, true);
      let postingRules: PostingRules | undefined;
      if (data.postingRules) {
        postingRules = { ...current.postingRules, ...data.postingRules };
        const numbers = Object.values(postingRules).filter((n): n is string => Boolean(n));
        const found = await repo.accountsByNumbers(tx, numbers);
        if (numbers.some((n) => !found.has(n))) {
          throw new DomainError("accounting_reference_unknown");
        }
      }
      await repo.updateSettings(
        tx,
        definedOnly({
          vatEnabled: data.vatEnabled,
          vatPeriod: data.vatPeriod,
          lockRule: data.lockRule,
          reopenSignatures: data.reopenSignatures,
          reopenRequiresAuditor: data.reopenRequiresAuditor,
          postingRules,
          attestation: data.attestation,
        }),
      );
      await audit.record(tx, {
        action: "accounting.settings.changed",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: Object.keys(definedOnly(data)),
      });
    });
  }

  // --- Fiscal years --------------------------------------------------------------------

  years(context: TenantContext): Promise<repo.YearRow[]> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      return repo.years(tx);
    });
  }

  /** A new year right after the last one (or right before the first, moving from another system). */
  createYear(context: TenantContext, input: CreateFiscalYearInput): Promise<repo.YearRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateFiscalYearSchema, input);
      await this.requireSettings(tx, true);
      const club = await repo.clubInfo(tx);
      const rules = this.rulesOf(club.country);
      const all = await repo.years(tx);
      const first = all[0];
      const last = all.at(-1);
      const adjacent =
        !first ||
        !last ||
        data.startsOn === addDays(last.endsOn, 1) ||
        data.endsOn === addDays(first.startsOn, -1);
      if (!adjacent) throw new DomainError("fiscal_year_not_adjacent");
      const id = await this.insertYear(tx, rules, club.defaultLocale.slice(0, 2), data);
      await audit.record(tx, {
        action: "accounting.year.created",
        resourceType: "accounting_fiscal_year",
        resourceId: id,
        changedFields: ["starts_on", "ends_on", "currency", "method"],
      });
      const created = await repo.year(tx, id);
      if (!created) throw new Error("fiscal year vanished");
      return created;
    });
  }

  updateYear(
    context: TenantContext,
    yearId: string,
    input: UpdateFiscalYearInput,
  ): Promise<repo.YearRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateFiscalYearSchema, input);
      await this.requireSettings(tx);
      const year = await repo.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      if (year.hasPostedVouchers) throw new DomainError("fiscal_year_has_posted");
      if (data.currency) {
        const club = await repo.clubInfo(tx);
        if (!this.rulesOf(club.country).bookCurrencies.includes(data.currency)) {
          throw new DomainError("accounting_currency_not_allowed");
        }
      }
      await repo.updateYear(tx, yearId, definedOnly(data));
      await audit.record(tx, {
        action: "accounting.year.changed",
        resourceType: "accounting_fiscal_year",
        resourceId: yearId,
        changedFields: Object.keys(definedOnly(data)),
      });
      const updated = await repo.year(tx, yearId);
      if (!updated) throw new Error("fiscal year vanished");
      return updated;
    });
  }

  /**
   * Locks the year's dates up to and including `through` (nothing is posted
   * on them), or moves the lock back (unlocking: MFA in the controller). The
   * drafts dated in the newly locked period are posted or deleted first.
   */
  lockPeriod(
    context: TenantContext,
    yearId: string,
    input: LockPeriodInput,
  ): Promise<repo.YearRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(LockPeriodSchema, input);
      await this.requireSettings(tx);
      const year = await repo.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      const through = data.through;
      if (through !== null && (through < year.startsOn || through > year.endsOn)) {
        throw new DomainError("invalid_input");
      }
      if (through === year.lockedThrough) return year;
      const unlocking =
        through === null || (year.lockedThrough !== null && through < year.lockedThrough);
      if (!unlocking && through && (await repo.draftsOfYear(tx, yearId, through)) > 0) {
        throw new DomainError("fiscal_year_has_drafts");
      }
      await repo.setLockedThrough(tx, yearId, through);
      await audit.record(tx, {
        action: unlocking ? "accounting.year.unlocked" : "accounting.year.locked",
        resourceType: "accounting_fiscal_year",
        resourceId: yearId,
        changedFields: ["locked_through"],
      });
      const updated = await repo.year(tx, yearId);
      if (!updated) throw new Error("fiscal year vanished");
      return updated;
    });
  }

  /**
   * The year-end closing (P3.5 decision 8): the result is booked from the
   * result account (8999, 8800) to the year's result in equity, the year is
   * closed, and the next year (created when missing) gets its opening
   * balances from the balance sheet accounts, the year's result moved to the
   * result of earlier years. Years are closed in order; no drafts remain.
   */
  async closeYear(context: TenantContext, yearId: string): Promise<repo.YearRow> {
    // A next year in another book currency opens at the closing day's rate,
    // fetched before the closing's transaction.
    const currencies = await this.db.withTenant(context, async (tx) => {
      const year = await repo.year(tx, yearId);
      if (!year) return null;
      const next = (await repo.years(tx)).find((y) => y.startsOn === addDays(year.endsOn, 1));
      return { year, next };
    });
    const changeRate =
      currencies?.next && currencies.next.currency !== currencies.year.currency && this.rates
        ? await this.rates.rate(
            currencies.year.currency,
            currencies.next.currency,
            currencies.year.endsOn,
          )
        : null;
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      const settings = await this.requireSettings(tx, true);
      const year = await repo.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      const all = await repo.years(tx);
      if (all.some((y) => y.startsOn < year.startsOn && y.status === "open")) {
        throw new DomainError("fiscal_year_previous_open");
      }
      if ((await repo.draftsOfYear(tx, yearId)) > 0)
        throw new DomainError("fiscal_year_has_drafts");
      const club = await repo.clubInfo(tx);
      const rules = this.rulesOf(club.country);
      const language = club.defaultLocale.slice(0, 2);

      let next = all.find((y) => y.startsOn === addDays(year.endsOn, 1)) ?? null;
      const converted = next && next.currency !== year.currency ? next.currency : null;
      if (converted && (changeRate?.from !== year.currency || changeRate.to !== converted)) {
        throw new DomainError("exchange_rate_missing");
      }

      const balances = await repo.yearBalances(tx, yearId);
      const resultMinor = -balances
        .filter((b) => b.kind === "income" || b.kind === "expense")
        .reduce((sum, b) => sum + b.amountMinor, 0);
      const accounts = await this.roleAccounts(tx, settings, [
        "result_transfer",
        "year_result",
        "retained_result",
      ]);
      if (resultMinor !== 0) {
        await this.postSystemVoucher(tx, settings, year, club, {
          seriesCode: CLOSING_SERIES,
          date: year.endsOn,
          text: localName(CLOSING_TEXT, language),
          source: "accounting.closing",
          sourceId: uuidv7(),
          reversesVoucherId: null,
          lines: [
            { accountId: accounts.result_transfer.id, amountMinor: resultMinor },
            { accountId: accounts.year_result.id, amountMinor: -resultMinor },
          ],
          by: me,
        });
      }

      // The balance sheet after the closing: it balances, and it is the next year's start.
      const closing = await repo.yearBalances(tx, yearId);
      const sheet = closing.filter(
        (b) => b.kind === "asset" || b.kind === "liability" || b.kind === "equity",
      );
      if (sheet.reduce((sum, b) => sum + b.amountMinor, 0) !== 0) {
        throw new DomainError("accounting_balance_mismatch");
      }
      const opening = new Map<string, number>();
      for (const b of sheet) {
        const accountId =
          b.accountId === accounts.year_result.id ? accounts.retained_result.id : b.accountId;
        opening.set(accountId, (opening.get(accountId) ?? 0) + b.amountMinor);
      }
      if (converted && changeRate) {
        // Every balance at the closing day's rate; the rounding goes to retained result.
        let sum = 0;
        for (const [accountId, amount] of opening) {
          const value = convertMinor(amount, changeRate.rate);
          opening.set(accountId, value);
          sum += value;
        }
        const retained = accounts.retained_result.id;
        opening.set(retained, (opening.get(retained) ?? 0) - sum);
      }
      if (!next) {
        const id = await this.insertYear(tx, rules, language, {
          startsOn: addDays(year.endsOn, 1),
          endsOn: addDays(addMonths(addDays(year.endsOn, 1), 12), -1),
          currency: year.currency,
          method: year.method,
        });
        next = await repo.year(tx, id);
        if (!next) throw new Error("fiscal year vanished");
        await audit.record(tx, {
          action: "accounting.year.created",
          resourceType: "accounting_fiscal_year",
          resourceId: id,
          changedFields: ["starts_on", "ends_on", "currency", "method"],
        });
      }
      // Accounts kept in another currency carry their foreign balance over.
      const nextCurrency = next.currency;
      const foreign = new Map(
        (await repo.currencyAccounts(tx, yearId, year.endsOn))
          .filter((a) => a.currency !== nextCurrency && !a.openingUnknown)
          .map((a) => [a.accountId, a]),
      );
      await repo.replaceOpeningBalances(
        tx,
        next.id,
        [...opening]
          .filter(([, amount]) => amount !== 0)
          .map(([accountId, amountMinor]) => ({
            accountId,
            amountMinor,
            originalAmountMinor: foreign.get(accountId)?.foreignMinor ?? null,
            originalCurrency: foreign.get(accountId)?.currency ?? null,
          })),
      );
      await repo.setYearStatus(tx, yearId, "closed", me);
      await audit.record(tx, {
        action: "accounting.year.closed",
        resourceType: "accounting_fiscal_year",
        resourceId: yearId,
        changedFields: ["status", "opening_balances"],
      });
      const updated = await repo.year(tx, yearId);
      if (!updated) throw new Error("fiscal year vanished");
      return updated;
    });
  }

  /**
   * Reopens a closed year before it is adopted (P3.5 decision 15: the
   * auditors' corrections): the closing voucher is reversed and the next
   * year's opening balances are cleared until the year is closed again. An
   * adopted year, or one locked by closing, reopens only by signatures.
   */
  reopenYear(context: TenantContext, yearId: string): Promise<repo.YearRow> {
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      const settings = await this.requireSettings(tx, true);
      const year = await repo.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status === "adopted") throw new DomainError("fiscal_year_reopen_needs_signatures");
      if (year.status !== "closed") throw new DomainError("fiscal_year_not_closed");
      if (settings.lockRule !== "adoption" || (await repo.isAdopted(tx, yearId))) {
        throw new DomainError("fiscal_year_reopen_needs_signatures");
      }
      return this.reopenInTx(tx, settings, year, me);
    });
  }

  /**
   * Reopens a closed or adopted year in the caller's transaction (the
   * treasurer's reopening above, or a signed reopening request): the
   * closing voucher is reversed, the next year's opening balances are
   * cleared until the year is closed again, a current adoption is
   * superseded. Only the latest closed year reopens (the next one is open).
   */
  async reopenInTx(
    tx: Tx,
    settings: repo.SettingsRow,
    year: repo.YearRow,
    me: string | null,
  ): Promise<repo.YearRow> {
    const yearId = year.id;
    const all = await repo.years(tx);
    const next = all.find((y) => y.startsOn === addDays(year.endsOn, 1)) ?? null;
    if (next && next.status !== "open") throw new DomainError("fiscal_year_next_closed");
    await repo.supersedeAdoption(tx, yearId);
    await repo.setYearStatus(tx, yearId, "open", null);
    const reopened = await repo.year(tx, yearId);
    if (!reopened) throw new Error("fiscal year vanished");
    const closingId = await repo.closingVoucher(tx, yearId);
    if (closingId) {
      const club = await repo.clubInfo(tx);
      const original = await repo.voucher(tx, closingId);
      const lines = await repo.lines(tx, closingId);
      await this.postSystemVoucher(tx, settings, reopened, club, {
        seriesCode: original?.seriesCode ?? CLOSING_SERIES,
        date: year.endsOn,
        text: localName(REOPENING_TEXT, club.defaultLocale.slice(0, 2)),
        source: null,
        sourceId: null,
        reversesVoucherId: closingId,
        lines: lines.map((l) => ({ accountId: l.accountId, amountMinor: -l.amountMinor })),
        by: me,
      });
    }
    if (next) await repo.replaceOpeningBalances(tx, next.id, []);
    await audit.record(tx, {
      action: "accounting.year.reopened",
      resourceType: "accounting_fiscal_year",
      resourceId: yearId,
      changedFields: ["status", "opening_balances"],
    });
    const updated = await repo.year(tx, yearId);
    if (!updated) throw new Error("fiscal year vanished");
    return updated;
  }

  // --- Dimensions ----------------------------------------------------------------------

  objects(context: TenantContext): Promise<repo.ObjectRow[]> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      return repo.objects(tx);
    });
  }

  createObject(
    context: TenantContext,
    input: CreateAccountingObjectInput,
  ): Promise<repo.ObjectRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateAccountingObjectSchema, input);
      await this.requireSettings(tx);
      const id = uuidv7();
      await this.writeObject(tx, () =>
        repo.insertObject(tx, {
          id,
          dimension: data.dimension,
          code: data.code,
          name: data.name,
          groupId: data.groupId ?? null,
          eventId: data.eventId ?? null,
        }),
      );
      // A group's cost centre has its place in the tree, however it was made.
      if (data.groupId) await repo.linkGroupCostCentres(tx, [id]);
      await audit.record(tx, {
        action: "accounting.object.created",
        resourceType: "accounting_object",
        resourceId: id,
        changedFields: ["dimension", "code", "name"],
      });
      const created = await repo.object(tx, id);
      if (!created) throw new Error("object vanished");
      return created;
    });
  }

  /**
   * Cost centres for groups that have none, as `costCentreForGroupInTx`
   * makes them on first use; the ones created (the groups above included).
   */
  createGroupCostCentres(
    context: TenantContext,
    input: CreateGroupCostCentresInput,
  ): Promise<repo.ObjectRow[]> {
    return this.db.withTenant(context, async (tx) => {
      const { groupIds } = parseInput(CreateGroupCostCentresSchema, input);
      await this.requireSettings(tx);
      const created = await this.createGroupCentres(tx, groupIds, true);
      if (created.size === 0) return [];
      const ids = new Set(created.values());
      return (await repo.objects(tx)).filter((o) => ids.has(o.id));
    });
  }

  updateObject(
    context: TenantContext,
    objectId: string,
    input: UpdateAccountingObjectInput,
  ): Promise<repo.ObjectRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateAccountingObjectSchema, input);
      await this.requireSettings(tx);
      if (!(await repo.object(tx, objectId))) throw new DomainError("not_found");
      const patch = definedOnly(data);
      await this.writeObject(tx, () => repo.updateObject(tx, objectId, patch));
      await audit.record(tx, {
        action: "accounting.object.changed",
        resourceType: "accounting_object",
        resourceId: objectId,
        changedFields: Object.keys(patch),
      });
      const updated = await repo.object(tx, objectId);
      if (!updated) throw new Error("object vanished");
      return updated;
    });
  }

  // --- Accounts ------------------------------------------------------------------------

  accounts(
    context: TenantContext,
    query: AccountListQuery,
  ): Promise<{ items: repo.AccountRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const rows = await repo.accounts(tx, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
        active: query.active,
        search: query.q ?? "",
      });
      const items = rows.slice(0, query.limit);
      return {
        items,
        nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
      };
    });
  }

  createAccount(context: TenantContext, input: CreateLedgerAccountInput): Promise<repo.AccountRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateLedgerAccountSchema, input);
      await this.requireSettings(tx);
      const club = await repo.clubInfo(tx);
      this.assertVatCode(club.country, data.vatCode ?? null);
      const kind = data.kind ?? this.kindOf(club.country, data.number);
      if (!kind) throw new DomainError("account_kind_unknown");
      if ((await repo.accountsByNumbers(tx, [data.number])).size > 0) {
        throw new DomainError("account_number_taken");
      }
      const id = uuidv7();
      await repo.insertAccounts(tx, [
        {
          id,
          number: data.number,
          name: data.name,
          kind,
          vatCode: data.vatCode ?? null,
          sruCode: data.sruCode ?? null,
          currency: data.currency ?? null,
        },
      ]);
      await audit.record(tx, {
        action: "accounting.account.created",
        resourceType: "accounting_account",
        resourceId: id,
        changedFields: ["number", "name", "kind"],
      });
      const created = await repo.account(tx, id);
      if (!created) throw new Error("account vanished");
      return created;
    });
  }

  updateAccount(
    context: TenantContext,
    accountId: string,
    input: UpdateLedgerAccountInput,
  ): Promise<repo.AccountRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateLedgerAccountSchema, input);
      const settings = await this.requireSettings(tx);
      const current = await repo.account(tx, accountId);
      if (!current) throw new DomainError("not_found");
      const club = await repo.clubInfo(tx);
      if (data.vatCode !== undefined) this.assertVatCode(club.country, data.vatCode);
      if (data.kind !== undefined && data.kind !== current.kind && current.used) {
        throw new DomainError("account_in_use");
      }
      if (data.active === false && Object.values(settings.postingRules).includes(current.number)) {
        throw new DomainError("account_in_use");
      }
      const patch = definedOnly(data);
      await repo.updateAccount(tx, accountId, patch);
      await audit.record(tx, {
        action: "accounting.account.changed",
        resourceType: "accounting_account",
        resourceId: accountId,
        changedFields: Object.keys(patch),
      });
      const updated = await repo.account(tx, accountId);
      if (!updated) throw new Error("account vanished");
      return updated;
    });
  }

  /** Deletes an unused account that no posting rule names. */
  deleteAccount(context: TenantContext, accountId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const settings = await this.requireSettings(tx);
      const current = await repo.account(tx, accountId);
      if (!current) throw new DomainError("not_found");
      if (current.used || Object.values(settings.postingRules).includes(current.number)) {
        throw new DomainError("account_in_use");
      }
      await repo.deleteAccount(tx, accountId);
      await audit.record(tx, {
        action: "accounting.account.deleted",
        resourceType: "accounting_account",
        resourceId: accountId,
        changedFields: [],
      });
    });
  }

  // --- Series --------------------------------------------------------------------------

  seriesOfYear(context: TenantContext, yearId: string): Promise<repo.SeriesRow[]> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      if (!(await repo.year(tx, yearId))) throw new DomainError("not_found");
      return repo.seriesOfYear(tx, yearId);
    });
  }

  createSeries(
    context: TenantContext,
    yearId: string,
    input: CreateVoucherSeriesInput,
  ): Promise<repo.SeriesRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateVoucherSeriesSchema, input);
      await this.requireSettings(tx);
      const year = await repo.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      if (await repo.seriesByCode(tx, yearId, data.code)) {
        throw new DomainError("series_code_taken");
      }
      const id = uuidv7();
      await repo.insertSeries(tx, [{ id, fiscalYearId: yearId, code: data.code, name: data.name }]);
      await audit.record(tx, {
        action: "accounting.series.created",
        resourceType: "accounting_series",
        resourceId: id,
        changedFields: ["code", "name"],
      });
      const created = await repo.series(tx, id);
      if (!created) throw new Error("series vanished");
      return created;
    });
  }

  renameSeries(context: TenantContext, seriesId: string, name: string): Promise<repo.SeriesRow> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      if (!(await repo.series(tx, seriesId))) throw new DomainError("not_found");
      await repo.renameSeries(tx, seriesId, name);
      await audit.record(tx, {
        action: "accounting.series.changed",
        resourceType: "accounting_series",
        resourceId: seriesId,
        changedFields: ["name"],
      });
      const updated = await repo.series(tx, seriesId);
      if (!updated) throw new Error("series vanished");
      return updated;
    });
  }

  // --- Vouchers ------------------------------------------------------------------------

  vouchers(
    context: TenantContext,
    query: VoucherListQuery,
  ): Promise<{ items: repo.VoucherSummaryRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const rows = await repo.vouchers(tx, {
        fiscalYearId: query.fiscalYearId,
        status: query.status,
        seriesId: query.seriesId,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return {
        items,
        nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
      };
    });
  }

  voucher(context: TenantContext, voucherId: string): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      return this.view(tx, voucherId);
    });
  }

  /**
   * A draft that revalues the accounts kept in another currency at the
   * Riksbank's rate of a date (default: the year's last day): each
   * account's foreign balance at that rate against its book balance, the
   * difference to exchange gains or losses. Once per year from that date.
   */
  async createRevaluation(
    context: TenantContext,
    yearId: string,
    input: CreateRevaluationInput,
  ): Promise<VoucherView> {
    const data = parseInput(CreateRevaluationSchema, input);
    const before = await this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const year = await repo.year(tx, yearId);
      if (!year) throw new DomainError("not_found");
      const date = data.date ?? year.endsOn;
      const accounts = await repo.currencyAccounts(tx, year.id, date);
      return { year, date, currencies: [...new Set(accounts.map((a) => a.currency))] };
    });
    const rates = new Map<string, ExchangeRate>();
    for (const currency of before.currencies) {
      if (currency === before.year.currency) continue;
      if (!this.rates) throw new DomainError("exchange_rate_missing");
      rates.set(currency, await this.rates.rate(currency, before.year.currency, before.date));
    }
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      const settings = await this.requireSettings(tx);
      const year = await repo.year(tx, yearId);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      const date = before.date;
      if (date < year.startsOn || date > year.endsOn) throw new DomainError("invalid_input");
      if (await repo.revaluationFrom(tx, year.id, date)) {
        throw new DomainError("revaluation_exists");
      }
      const club = await repo.clubInfo(tx);
      const roles = await this.roleAccounts(tx, settings, ["exchange_gain", "exchange_loss"]);
      const lines: { accountId: string; amountMinor: number }[] = [];
      for (const a of await repo.currencyAccounts(tx, year.id, date)) {
        if (a.currency === year.currency) continue;
        if (a.openingUnknown) throw new DomainError("revaluation_opening_unknown");
        const rate = rates.get(a.currency);
        if (rate?.to !== year.currency) throw new DomainError("exchange_rate_missing");
        const difference = convertMinor(a.foreignMinor, rate.rate) - a.bookMinor;
        if (difference === 0) continue;
        lines.push({ accountId: a.accountId, amountMinor: difference });
        lines.push({
          accountId: difference > 0 ? roles.exchange_gain.id : roles.exchange_loss.id,
          amountMinor: -difference,
        });
      }
      if (lines.length === 0) throw new DomainError("revaluation_empty");
      const series =
        (await repo.seriesByCode(tx, year.id, CLOSING_SERIES)) ??
        (await this.ensureSeries(tx, year.id, CLOSING_SERIES, club));
      const placed = await this.placeDraft(tx, series.id, date);
      const id = uuidv7();
      await repo.insertVoucher(tx, {
        id,
        fiscalYearId: placed.year.id,
        seriesId: series.id,
        date,
        text: localName(REVALUATION_TEXT, club.defaultLocale.slice(0, 2)),
        counterpartPersonId: null,
        counterpartName: null,
        source: repo.REVALUATION_SOURCE,
        sourceId: uuidv7(),
        reversesVoucherId: null,
        by: me,
      });
      await repo.replaceLines(
        tx,
        id,
        lines.map((l) => ({
          ...l,
          originalAmountMinor: null,
          originalCurrency: null,
          rate: null,
          rateDate: null,
          rateSource: null,
          vatCode: null,
          costCentreId: null,
          projectId: null,
          text: null,
        })),
      );
      await audit.record(tx, {
        action: "accounting.voucher.created",
        resourceType: "accounting_voucher",
        resourceId: id,
        changedFields: ["date", "lines"],
      });
      return this.view(tx, id);
    });
  }

  /**
   * A draft that settles a period's VAT: each VAT account's movement in the
   * period is moved to the settlement account (what is paid or got back).
   * Posting it is a separate step, like any draft.
   */
  createVatSettlement(
    context: TenantContext,
    yearId: string,
    input: CreateVatSettlementInput,
  ): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateVatSettlementSchema, input);
      const me = actorPersonId(context);
      const settings = await this.requireSettings(tx);
      if (!settings.vatEnabled) throw new DomainError("accounting_vat_off");
      const year = await repo.year(tx, yearId);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      const date = data.date ?? data.to;
      if (data.from < year.startsOn || data.to > year.endsOn) {
        throw new DomainError("invalid_input");
      }
      const period = { yearId: year.id, from: data.from, to: data.to };
      if (await vatSettlementIn(tx, period)) throw new DomainError("vat_settlement_exists");
      const club = await repo.clubInfo(tx);
      const language = club.defaultLocale.slice(0, 2);
      const figures = await vatFigures(tx, settings, club.country, language, period);
      const moved = figures.vatAccounts.filter((a) => a.amountMinor !== 0);
      if (moved.length === 0) throw new DomainError("vat_settlement_empty");
      const { vat_settlement: settlement } = await this.roleAccounts(tx, settings, [
        "vat_settlement",
      ]);
      const series =
        (await repo.seriesByCode(tx, year.id, VAT_SETTLEMENT_SERIES)) ??
        (await this.ensureSeries(tx, year.id, VAT_SETTLEMENT_SERIES, club));
      const placed = await this.placeDraft(tx, series.id, date);
      const id = uuidv7();
      await repo.insertVoucher(tx, {
        id,
        fiscalYearId: placed.year.id,
        seriesId: series.id,
        date,
        text: `${localName(VAT_SETTLEMENT_TEXT, language)} ${data.from} – ${data.to}`,
        counterpartPersonId: null,
        counterpartName: null,
        source: VAT_SETTLEMENT_SOURCE,
        sourceId: uuidv7(),
        reversesVoucherId: null,
        by: me,
      });
      const line = (accountId: string, amountMinor: number) => ({
        accountId,
        amountMinor,
        originalAmountMinor: null,
        originalCurrency: null,
        rate: null,
        rateDate: null,
        rateSource: null,
        vatCode: null,
        costCentreId: null,
        projectId: null,
        text: null,
      });
      const total = moved.reduce((sum, a) => sum + a.amountMinor, 0);
      await repo.replaceLines(tx, id, [
        ...moved.map((a) => line(a.accountId, -a.amountMinor)),
        ...(total !== 0 ? [line(settlement.id, total)] : []),
      ]);
      await audit.record(tx, {
        action: "accounting.voucher.created",
        resourceType: "accounting_voucher",
        resourceId: id,
        changedFields: ["date", "lines"],
      });
      return this.view(tx, id);
    });
  }

  async createDraft(context: TenantContext, input: VoucherInput): Promise<VoucherView> {
    const data = parseInput(VoucherInputSchema, input);
    const fetched = await this.riksbankRates(context, data);
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      await this.requireSettings(tx);
      const placed = await this.placeDraft(tx, data.seriesId, data.date);
      const lines = await this.checkedLines(tx, placed.year, data.lines, fetched, data.date);
      const id = uuidv7();
      await repo.insertVoucher(tx, {
        id,
        fiscalYearId: placed.year.id,
        seriesId: placed.series.id,
        date: data.date,
        text: data.text,
        counterpartPersonId: data.counterpartPersonId ?? null,
        counterpartName: data.counterpartName ?? null,
        source: null,
        sourceId: null,
        reversesVoucherId: null,
        by: me,
      });
      await repo.replaceLines(tx, id, lines);
      await audit.record(tx, {
        action: "accounting.voucher.created",
        resourceType: "accounting_voucher",
        resourceId: id,
        changedFields: ["date", "lines"],
      });
      return this.view(tx, id);
    });
  }

  async updateDraft(
    context: TenantContext,
    voucherId: string,
    input: VoucherInput,
  ): Promise<VoucherView> {
    const data = parseInput(VoucherInputSchema, input);
    const fetched = await this.riksbankRates(context, data);
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const current = await repo.voucher(tx, voucherId, true);
      if (!current) throw new DomainError("not_found");
      if (current.status !== "draft") throw new DomainError("voucher_posted");
      const placed = await this.placeDraft(tx, data.seriesId, data.date);
      const lines = await this.checkedLines(tx, placed.year, data.lines, fetched, data.date);
      await repo.updateDraft(tx, voucherId, {
        fiscalYearId: placed.year.id,
        seriesId: placed.series.id,
        date: data.date,
        text: data.text,
        counterpartPersonId: data.counterpartPersonId ?? null,
        counterpartName: data.counterpartName ?? null,
      });
      await repo.replaceLines(tx, voucherId, lines);
      await audit.record(tx, {
        action: "accounting.voucher.changed",
        resourceType: "accounting_voucher",
        resourceId: voucherId,
        changedFields: ["date", "text", "lines"],
      });
      return this.view(tx, voucherId);
    });
  }

  deleteDraft(context: TenantContext, voucherId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const current = await repo.voucher(tx, voucherId, true);
      if (!current) throw new DomainError("not_found");
      if (current.status !== "draft") throw new DomainError("voucher_posted");
      await repo.deleteDraft(tx, voucherId);
      await audit.record(tx, {
        action: "accounting.voucher.deleted",
        resourceType: "accounting_voucher",
        resourceId: voucherId,
        changedFields: [],
      });
    });
  }

  /** Posts a draft: it balances, its date is open, it gets the series' next number. */
  post(context: TenantContext, voucherId: string): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      const settings = await this.requireSettings(tx);
      await this.postInTxById(tx, settings, voucherId, context.personId ?? null);
      return this.view(tx, voucherId);
    });
  }

  /** A draft that reverses a posted voucher line by line (the correction, P3.5 decision 6). */
  reverse(
    context: TenantContext,
    voucherId: string,
    input: ReverseVoucherInput,
  ): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(ReverseVoucherSchema, input);
      const me = actorPersonId(context);
      await this.requireSettings(tx);
      const original = await repo.voucher(tx, voucherId, true);
      if (!original) throw new DomainError("not_found");
      if (original.status !== "posted") throw new DomainError("voucher_not_posted");
      if (original.reversedByVoucherId) throw new DomainError("voucher_reversed_already");
      const club = await repo.clubInfo(tx);
      const date =
        data.date ?? (await this.firstOpenDate(tx, localDate(this.now(), club.timeZone)));
      const year = await this.openYearOn(tx, date);
      const series =
        (await repo.seriesByCode(tx, year.id, original.seriesCode)) ??
        (await this.ensureSeries(tx, year.id, original.seriesCode, club));
      const lines = await repo.lines(tx, voucherId);
      const id = uuidv7();
      await repo.insertVoucher(tx, {
        id,
        fiscalYearId: year.id,
        seriesId: series.id,
        date,
        text: (
          data.text ?? `${original.seriesCode}${original.number ?? ""}: ${original.text}`
        ).slice(0, 200),
        counterpartPersonId: original.counterpartPersonId,
        counterpartName: original.counterpartName,
        source: null,
        sourceId: null,
        reversesVoucherId: voucherId,
        by: me,
      });
      await repo.replaceLines(
        tx,
        id,
        lines.map((l) => ({
          accountId: l.accountId,
          amountMinor: -l.amountMinor,
          originalAmountMinor: l.originalAmountMinor === null ? null : -l.originalAmountMinor,
          originalCurrency: l.originalCurrency,
          rate: l.rate,
          rateDate: l.rateDate,
          rateSource: l.rateSource,
          vatCode: l.vatCode,
          costCentreId: l.costCentreId,
          projectId: l.projectId,
          text: l.text,
        })),
      );
      await audit.record(tx, {
        action: "accounting.voucher.reversed",
        resourceType: "accounting_voucher",
        resourceId: voucherId,
        changedFields: ["reversed_by"],
      });
      return this.view(tx, id);
    });
  }

  attach(context: TenantContext, voucherId: string, documentId: string): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      await this.requireSettings(tx);
      if (!(await repo.voucher(tx, voucherId))) throw new DomainError("not_found");
      if (!(await repo.documentExists(tx, documentId))) {
        throw new DomainError("accounting_reference_unknown");
      }
      if (await repo.attach(tx, voucherId, documentId, me)) {
        await audit.record(tx, {
          action: "accounting.voucher.attachment.added",
          resourceType: "accounting_voucher",
          resourceId: voucherId,
          changedFields: ["attachments"],
        });
      }
      return this.view(tx, voucherId);
    });
  }

  detach(context: TenantContext, voucherId: string, documentId: string): Promise<VoucherView> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireSettings(tx);
      const current = await repo.voucher(tx, voucherId, true);
      if (!current) throw new DomainError("not_found");
      if (current.status !== "draft") throw new DomainError("voucher_posted");
      if (await repo.detach(tx, voucherId, documentId)) {
        await audit.record(tx, {
          action: "accounting.voucher.attachment.removed",
          resourceType: "accounting_voucher",
          resourceId: voucherId,
          changedFields: ["attachments"],
        });
      }
      return this.view(tx, voucherId);
    });
  }

  /**
   * The method (cash or accrual) and book currency of the year covering a
   * date, for a module deciding what to post (P3.6); null when the club
   * keeps no books here or no year covers the date.
   */
  async bookOnInTx(
    tx: Tx,
    date: string,
  ): Promise<{ method: AccountingMethod; currency: string } | null> {
    if (!(await repo.settings(tx))) return null;
    const year = await repo.yearOn(tx, date);
    return year ? { method: year.method, currency: year.currency } : null;
  }

  /**
   * Posts another module's money in its own transaction (P3.5 decision 7):
   * a no-op (null) when the club keeps no books here; once per source.
   */
  async postInTx(tx: Tx, input: PostingInput): Promise<string | null> {
    const settings = await repo.settings(tx);
    if (!settings) return null;
    const existing = await repo.voucherBySource(tx, input.source, input.sourceId);
    if (existing) return existing;
    const club = await repo.clubInfo(tx);
    const date = await this.firstOpenDate(tx, input.date, localDate(this.now(), club.timeZone));
    const year = await this.openYearOn(tx, date);
    const series =
      (await repo.seriesByCode(tx, year.id, input.seriesCode)) ??
      (await this.ensureSeries(tx, year.id, input.seriesCode, club));
    const numbers = input.lines.map((l) => {
      if (l.accountNumber) return l.accountNumber;
      const mapped = l.role ? settings.postingRules[l.role] : undefined;
      if (!mapped) throw new DomainError("posting_role_unmapped");
      return mapped;
    });
    const accounts = await repo.accountsByNumbers(tx, numbers);
    const lines: repo.NewLine[] = input.lines.map((l, i) => {
      const account = accounts.get(numbers[i] ?? "");
      if (!account) throw new DomainError("posting_role_unmapped");
      return {
        accountId: account.id,
        amountMinor: l.amountMinor,
        originalAmountMinor: null,
        originalCurrency: null,
        rate: null,
        rateDate: null,
        rateSource: null,
        vatCode: l.vatCode ?? null,
        costCentreId: l.costCentreId ?? null,
        projectId: l.projectId ?? null,
        text: l.text ?? null,
      };
    });
    const id = uuidv7();
    await repo.insertVoucher(tx, {
      id,
      fiscalYearId: year.id,
      seriesId: series.id,
      date,
      text: input.text.slice(0, 200),
      counterpartPersonId: input.counterpartPersonId ?? null,
      counterpartName: null,
      source: input.source,
      sourceId: input.sourceId,
      reversesVoucherId: null,
      by: null,
    });
    await repo.insertLines(tx, id, lines);
    for (const documentId of input.attachmentDocumentIds ?? []) {
      await repo.attach(tx, id, documentId, null);
    }
    // Written above, in this transaction: what is in it need not be read back.
    const voucher = {
      id,
      date,
      fiscalYearId: year.id,
      seriesId: series.id,
      totalMinor: lines.reduce((s, l) => s + Math.max(l.amountMinor, 0), 0),
      source: input.source,
      registeredByPersonId: null,
    };
    await this.finishPosting(tx, settings, voucher, lines, null);
    return id;
  }

  /**
   * The projects and cost centres of a club that keeps its books here, for
   * the modules whose money is booked on them (expense claims, team cash
   * desks); the choices are `activeObjects`, the inactive ones are only
   * there to be named. Null without books.
   */
  async objectsInTx(tx: Tx): Promise<repo.ObjectRow[] | null> {
    return repo.objectsOfBooks(tx);
  }

  /** Adds documents (receipts) to a voucher, posted or not, in the caller's transaction. */
  async attachInTx(tx: Tx, voucherId: string, documentIds: readonly string[]): Promise<void> {
    for (const documentId of documentIds) await repo.attach(tx, voucherId, documentId, null);
  }

  /** Whether the chart has the account; without books any number is a label (P3.8). */
  async accountKnownInTx(tx: Tx, accountNumber: string): Promise<boolean> {
    if (!(await repo.settings(tx))) return true;
    return (await repo.accountsByNumbers(tx, [accountNumber])).has(accountNumber);
  }

  /**
   * The group's cost centre (dimension `cost_centre`), created on first use
   * with the group's name and a code from its id (and the parent group's
   * cost centre as its parent, created too); null without books.
   * Postings of fees and team cash desks carry it (ADR 0065 decision 10, P3.8).
   */
  async costCentreForGroupInTx(tx: Tx, groupId: string): Promise<string | null> {
    if (!(await repo.settings(tx))) return null;
    const existing = await repo.objectOfGroup(tx, groupId);
    if (existing) return existing.id;
    const created = await this.createGroupCentres(tx, [groupId]);
    // Another request may have made it meanwhile; a clashing code leaves the group without one.
    return created.get(groupId) ?? (await repo.objectOfGroup(tx, groupId))?.id ?? null;
  }

  /**
   * Creates the cost centres the groups and the groups above them lack, each
   * under its parent group's (ADR 0069 decision 7). `strict`: a group that is
   * not the club's, or a collection (which has no cost centre), is refused.
   */
  private async createGroupCentres(
    tx: Tx,
    groupIds: readonly string[],
    strict = false,
  ): Promise<Map<string, string>> {
    const groups = await repo.groupsUpwards(tx, groupIds);
    if (strict) {
      const usable = new Set(groups.filter((g) => g.kind !== "collection").map((g) => g.id));
      if (groupIds.some((id) => !usable.has(id))) {
        throw new DomainError("accounting_reference_unknown");
      }
    }
    const created = await repo.insertGroupCostCentres(
      tx,
      groups.filter((g) => !g.hasCentre).map((g) => ({ id: uuidv7(), groupId: g.id })),
    );
    if (created.size === 0) return created;
    await repo.linkGroupCostCentres(tx, [...created.values()]);
    await audit.recordMany(
      tx,
      [...created.values()].map((resourceId) => ({
        action: "accounting.object.created" as const,
        resourceType: "accounting_object",
        resourceId,
        changedFields: ["dimension", "code", "name"],
      })),
    );
    return created;
  }

  /**
   * The groups' own cost centres with the income and costs of the books'
   * year that covers the date (P3.20: a section's or collection's money
   * summary; each line once). Null without books or without that year.
   */
  async groupCentreSumsInTx(
    tx: Tx,
    groupIds: readonly string[],
    on: string,
  ): Promise<{
    year: { id: string; startsOn: string; endsOn: string; currency: string };
    sums: repo.GroupCentreSums[];
  } | null> {
    if (!(await repo.settings(tx))) return null;
    const year = await repo.yearOn(tx, on);
    if (!year) return null;
    return {
      year: { id: year.id, startsOn: year.startsOn, endsOn: year.endsOn, currency: year.currency },
      sums: await repo.groupCentreSums(tx, year.id, groupIds),
    };
  }

  // --- P3.10: budgets ------------------------------------------------------------------

  /** The club's fiscal years, latest first; empty without books. */
  async fiscalYearsInTx(
    tx: Tx,
  ): Promise<{ id: string; startsOn: string; endsOn: string; status: string; currency: string }[]> {
    if (!(await repo.settings(tx))) return [];
    return (await repo.years(tx)).map((y) => ({
      id: y.id,
      startsOn: y.startsOn,
      endsOn: y.endsOn,
      status: y.status,
      currency: y.currency,
    }));
  }

  /** The chart's income and cost accounts by number, without the closing's result account. */
  async resultAccountsInTx(
    tx: Tx,
  ): Promise<
    { id: string; number: string; name: string; kind: "income" | "cost"; active: boolean }[]
  > {
    const settings = await repo.settings(tx);
    if (!settings) return [];
    return repo.resultAccounts(tx, settings.postingRules.result_transfer ?? null);
  }

  /** The groups' cost centres, for those that have one. */
  costCentresOfGroupsInTx(tx: Tx, groupIds: readonly string[]): Promise<Map<string, string>> {
    return repo.centresOfGroups(tx, groupIds);
  }

  /**
   * The cost centres below the given ones, themselves included (all of the
   * club's with null), with their parents and groups.
   */
  costCentreTreeInTx(tx: Tx, roots: readonly string[] | null): Promise<repo.CostCentreNode[]> {
    return repo.costCentreTree(tx, roots);
  }

  /**
   * The income and costs of a period of whole months per account, cost
   * centre and month, from the monthly sums: debit less credit, so a
   * cost is positive and income negative. With cost centres, only theirs.
   */
  async outcomeInTx(
    tx: Tx,
    p: { from: string; to: string; centreIds: readonly string[] | null },
  ): Promise<PeriodSumRow[]> {
    const settings = await repo.settings(tx);
    if (!settings || p.centreIds?.length === 0) return [];
    return periodSums(tx, { ...p, transfer: settings.postingRules.result_transfer ?? null });
  }

  // --- Internals -----------------------------------------------------------------------

  /** The accounts the club's posting rules name for roles. */
  private async roleAccounts<R extends PostingRole>(
    tx: Tx,
    settings: repo.SettingsRow,
    roles: readonly R[],
  ): Promise<Record<R, { id: string; number: string }>> {
    const numbers = roles.map((role) => settings.postingRules[role]);
    if (numbers.some((n) => !n)) throw new DomainError("posting_role_unmapped");
    const found = await repo.accountsByNumbers(tx, numbers as string[]);
    const result = {} as Record<R, { id: string; number: string }>;
    roles.forEach((role, i) => {
      const account = found.get(numbers[i] ?? "");
      if (!account) throw new DomainError("posting_role_unmapped");
      result[role] = account;
    });
    return result;
  }

  /**
   * Posts a voucher the books make themselves (the closing, its reversal,
   * revaluations) on a date of an open year, also inside its locked period:
   * the lock is lifted for the posting and put back in the same transaction.
   */
  private async postSystemVoucher(
    tx: Tx,
    settings: repo.SettingsRow,
    year: repo.YearRow,
    club: repo.ClubInfo,
    v: {
      seriesCode: string;
      date: string;
      text: string;
      source: string | null;
      sourceId: string | null;
      reversesVoucherId: string | null;
      lines: readonly { accountId: string; amountMinor: number }[];
      by: string | null;
    },
  ): Promise<string> {
    const series =
      (await repo.seriesByCode(tx, year.id, v.seriesCode)) ??
      (await this.ensureSeries(tx, year.id, v.seriesCode, club));
    const id = uuidv7();
    await repo.insertVoucher(tx, {
      id,
      fiscalYearId: year.id,
      seriesId: series.id,
      date: v.date,
      text: v.text,
      counterpartPersonId: null,
      counterpartName: null,
      source: v.source,
      sourceId: v.sourceId,
      reversesVoucherId: v.reversesVoucherId,
      by: v.by,
    });
    await repo.replaceLines(
      tx,
      id,
      v.lines
        .filter((l) => l.amountMinor !== 0)
        .map((l) => ({
          accountId: l.accountId,
          amountMinor: l.amountMinor,
          originalAmountMinor: null,
          originalCurrency: null,
          rate: null,
          rateDate: null,
          rateSource: null,
          vatCode: null,
          costCentreId: null,
          projectId: null,
          text: null,
        })),
    );
    const lifted = year.lockedThrough !== null && v.date <= year.lockedThrough;
    if (lifted) {
      await repo.setLockedThrough(tx, year.id, v.date > year.startsOn ? addDays(v.date, -1) : null);
    }
    await this.postInTxById(tx, settings, id, v.by, true);
    if (lifted) await repo.setLockedThrough(tx, year.id, year.lockedThrough);
    return id;
  }

  /** Writes a dimension object: a taken code or a group or event of another club are refused. */
  private async writeObject(tx: Tx, write: () => Promise<void>): Promise<void> {
    try {
      await savepoint(tx, write);
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("accounting_object_code_taken");
      const code = databaseError(error)?.code;
      if (code === "23503" || isCheckViolation(error)) {
        throw new DomainError("accounting_reference_unknown");
      }
      throw error;
    }
  }

  private rulesOf(country: string): AccountingRules {
    if (!isSupportedCountry(country)) throw new DomainError("accounting_template_unknown");
    return getCountryPack(country).accounting;
  }

  /** The kind an account number has in the country's chart; null when its class says nothing. */
  private kindOf(country: string, number: string): AccountKind | null {
    return country === "SE" || country === "NO" ? kindOfNumber(country, number) : null;
  }

  private async requireSettings(tx: Tx, forUpdate = false): Promise<repo.SettingsRow> {
    const settings = await repo.settings(tx, forUpdate);
    if (!settings) throw new DomainError("accounting_off");
    return settings;
  }

  private assertVatCode(country: string, code: string | null): void {
    if (code === null) return;
    if (!this.rulesOf(country).vatCodes.some((v) => v.code === code)) {
      throw new DomainError("vat_code_unknown");
    }
  }

  private async insertYear(
    tx: Tx,
    rules: AccountingRules,
    language: string,
    data: CreateFiscalYearInput,
  ): Promise<string> {
    if (!rules.bookCurrencies.includes(data.currency)) {
      throw new DomainError("accounting_currency_not_allowed");
    }
    const days = (Date.parse(data.endsOn) - Date.parse(data.startsOn)) / 86_400_000;
    if (!(days > 0) || days > MAX_RANGE_DAYS) throw new DomainError("invalid_input");
    const id = uuidv7();
    try {
      await savepoint(tx, () => repo.insertYear(tx, { id, ...data }));
    } catch (error) {
      // 6–18 months (check), or another year overlaps (the trigger) or starts the same day.
      if (isCheckViolation(error)) throw new DomainError("invalid_input");
      if (isUniqueViolation(error) || databaseError(error)?.code === "23P01") {
        throw new DomainError("fiscal_year_not_adjacent");
      }
      throw error;
    }
    await repo.insertSeries(
      tx,
      rules.series.map((s) => ({
        id: uuidv7(),
        fiscalYearId: id,
        code: s.code,
        name: localName(s.names, language),
      })),
    );
    return id;
  }

  private async ensureSeries(
    tx: Tx,
    yearId: string,
    code: string,
    club: repo.ClubInfo,
  ): Promise<repo.SeriesRow> {
    const template = this.rulesOf(club.country).series.find((s) => s.code === code);
    const id = uuidv7();
    await repo.insertSeries(tx, [
      {
        id,
        fiscalYearId: yearId,
        code,
        name: template ? localName(template.names, club.defaultLocale.slice(0, 2)) : code,
      },
    ]);
    const created = await repo.series(tx, id);
    if (!created) throw new Error("series vanished");
    return created;
  }

  /** The open year that covers a date after its locked period. */
  private async openYearOn(tx: Tx, date: string): Promise<repo.YearRow> {
    const year = await repo.yearOn(tx, date);
    if (!year) throw new DomainError("fiscal_year_missing");
    if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
    if (year.lockedThrough !== null && date <= year.lockedThrough) {
      throw new DomainError("accounting_period_locked");
    }
    return year;
  }

  /**
   * The date itself when it can be posted on; otherwise the fallback (today)
   * or the first day after the locked period of the year covering it.
   */
  private async firstOpenDate(tx: Tx, date: string, fallback?: string): Promise<string> {
    for (const candidate of [date, fallback]) {
      if (!candidate) continue;
      const year = await repo.yearOn(tx, candidate);
      if (!year || year.status !== "open") continue;
      if (year.lockedThrough === null || candidate > year.lockedThrough) return candidate;
      const next = addDays(year.lockedThrough, 1);
      if (next <= year.endsOn) return next;
    }
    return date;
  }

  /** A draft's year (open, covering the date) and series (of that year). */
  private async placeDraft(
    tx: Tx,
    seriesId: string,
    date: string,
  ): Promise<{ year: repo.YearRow; series: repo.SeriesRow }> {
    const series = await repo.series(tx, seriesId);
    if (!series) throw new DomainError("accounting_reference_unknown");
    const year = await repo.yearOn(tx, date);
    if (!year) throw new DomainError("fiscal_year_missing");
    if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
    if (series.fiscalYearId !== year.id) throw new DomainError("accounting_reference_unknown");
    return { year, series };
  }

  /**
   * The Riksbank's rates for a draft's lines in another currency without a
   * rate of their own, fetched before the draft's transaction (one request
   * per currency and date; the cache answers repeats). Keyed by currency
   * and date; a missing year leaves the check to the draft itself.
   */
  private async riksbankRates(
    context: TenantContext,
    data: { date: string; lines: VoucherInput["lines"] },
  ): Promise<Map<string, ExchangeRate>> {
    const fetched = new Map<string, ExchangeRate>();
    const needed = data.lines.filter((l) => l.foreign && !l.foreign.rate);
    if (needed.length === 0 || !this.rates) return fetched;
    const book = await this.db.withTenant(
      context,
      async (tx) => (await repo.yearOn(tx, data.date))?.currency ?? null,
    );
    if (!book) return fetched;
    for (const l of needed) {
      if (!l.foreign || l.foreign.currency === book) continue;
      const date = l.foreign.rateDate ?? data.date;
      const key = `${l.foreign.currency}|${date}`;
      if (!fetched.has(key))
        fetched.set(key, await this.rates.rate(l.foreign.currency, book, date));
    }
    return fetched;
  }

  /** Validates a draft's lines against the chart, the dimensions and the VAT codes. */
  private async checkedLines(
    tx: Tx,
    year: repo.YearRow,
    input: VoucherInput["lines"],
    fetched: ReadonlyMap<string, ExchangeRate>,
    date: string,
  ): Promise<repo.NewLine[]> {
    const accounts = await repo.accountsByIds(
      tx,
      input.map((l) => l.accountId),
    );
    const objects = await repo.objectsByIds(
      tx,
      input.flatMap((l) => [l.costCentreId, l.projectId]).filter((x): x is string => Boolean(x)),
    );
    const club = await repo.clubInfo(tx);
    return input.map((l) => {
      const account = accounts.get(l.accountId);
      if (!account) throw new DomainError("accounting_reference_unknown");
      if (!account.active) throw new DomainError("account_inactive");
      // An account kept in another currency only takes amounts in that currency.
      if (
        account.currency &&
        account.currency !== year.currency &&
        l.foreign?.currency !== account.currency
      ) {
        throw new DomainError("account_currency_mismatch");
      }
      if (l.costCentreId && objects.get(l.costCentreId)?.dimension !== "cost_centre") {
        throw new DomainError("accounting_reference_unknown");
      }
      if (l.projectId && objects.get(l.projectId)?.dimension !== "project") {
        throw new DomainError("accounting_reference_unknown");
      }
      this.assertVatCode(club.country, l.vatCode ?? null);
      const amountMinor = (l.debitMinor ?? 0) - (l.creditMinor ?? 0);
      let foreign: Pick<
        repo.NewLine,
        "originalAmountMinor" | "originalCurrency" | "rate" | "rateDate" | "rateSource"
      > = {
        originalAmountMinor: null,
        originalCurrency: null,
        rate: null,
        rateDate: null,
        rateSource: null,
      };
      if (l.foreign && l.foreign.currency !== year.currency) {
        // A rate given by hand is kept; otherwise the Riksbank's rate of the date.
        const sign = Math.sign(amountMinor);
        if (l.foreign.rate) {
          if (!l.foreign.rateDate) throw new DomainError("exchange_rate_missing");
          foreign = {
            originalAmountMinor: sign * Math.abs(l.foreign.amountMinor),
            originalCurrency: l.foreign.currency,
            rate: l.foreign.rate,
            rateDate: l.foreign.rateDate,
            rateSource: "manual",
          };
        } else {
          const rate = fetched.get(`${l.foreign.currency}|${l.foreign.rateDate ?? date}`);
          if (rate?.to !== year.currency) throw new DomainError("exchange_rate_missing");
          foreign = {
            originalAmountMinor: sign * Math.abs(l.foreign.amountMinor),
            originalCurrency: l.foreign.currency,
            rate: rate.rate,
            rateDate: rate.observedOn,
            rateSource: "riksbank",
          };
        }
      }
      return {
        accountId: l.accountId,
        amountMinor,
        ...foreign,
        vatCode: l.vatCode ?? null,
        costCentreId: l.costCentreId ?? null,
        projectId: l.projectId ?? null,
        text: l.text ?? null,
      };
    });
  }

  private async postInTxById(
    tx: Tx,
    settings: repo.SettingsRow,
    voucherId: string,
    by: string | null,
    system = false,
  ): Promise<void> {
    const current = await repo.voucher(tx, voucherId, true);
    if (!current) throw new DomainError("not_found");
    if (current.status !== "draft") throw new DomainError("voucher_posted");
    await this.finishPosting(tx, settings, current, await repo.lines(tx, voucherId), by, system);
  }

  /** The checks before a draft gets its number, and the number: its year is read here, last. */
  private async finishPosting(
    tx: Tx,
    settings: repo.SettingsRow,
    voucher: Pick<
      repo.VoucherRow,
      "id" | "date" | "fiscalYearId" | "seriesId" | "totalMinor" | "source" | "registeredByPersonId"
    >,
    lines: readonly { amountMinor: number }[],
    by: string | null,
    system = false,
  ): Promise<void> {
    const voucherId = voucher.id;
    const year = system
      ? await repo.yearOn(tx, voucher.date)
      : await this.openYearOn(tx, voucher.date);
    if (!year) throw new DomainError("fiscal_year_missing");
    if (year.id !== voucher.fiscalYearId) throw new DomainError("fiscal_year_missing");
    const sum = lines.reduce((s, l) => s + l.amountMinor, 0);
    if (lines.length < 2 || sum !== 0) throw new DomainError("voucher_unbalanced");
    this.gate.assertMayPost({
      settings: settings.attestation,
      voucher: {
        id: voucherId,
        totalMinor: voucher.totalMinor,
        source: voucher.source,
        registeredByPersonId: voucher.registeredByPersonId,
      },
      posterPersonId: by,
    });
    // The series row lock serialises the numbers: gapless, in posting order.
    if (!(await repo.series(tx, voucher.seriesId, true))) throw new Error("series vanished");
    const number = await repo.takeNumber(tx, voucher.seriesId);
    await repo.markPosted(tx, voucherId, number, by);
    await audit.record(tx, {
      action: "accounting.voucher.posted",
      resourceType: "accounting_voucher",
      resourceId: voucherId,
      changedFields: ["status", "number"],
    });
  }

  private async view(tx: Tx, voucherId: string): Promise<VoucherView> {
    const voucher = await repo.voucher(tx, voucherId);
    if (!voucher) throw new DomainError("not_found");
    const [lines, attachments] = [
      await repo.lines(tx, voucherId),
      await repo.attachments(tx, voucherId),
    ];
    return { voucher, lines, attachments };
  }
}
