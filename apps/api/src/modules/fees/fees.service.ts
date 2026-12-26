// SPDX-License-Identifier: AGPL-3.0-only
// Member fees and invoices (P3.7, ADR 0065).
// - Plans say what a fee is, whom it applies to, the period it covers,
//   instalments and the rules (part year, sibling discount, family cap);
//   how a run puts invoices together is chosen per run (decision 1).
// - A run computes the invoices with the fee engine (a preview writes
//   nothing); confirming writes them in a few statements with gapless
//   numbers taken under the series' lock, the country pack's references
//   (OCR, KID) and one P3.6 payment request per invoice (purpose
//   `invoice`), and posts the run on one voucher (series C, accrual).
//   A re-run only adds what is missing (a partial unique index).
//   Since P3.10 a job computes and sends the runs (`fee-runs.service.ts`),
//   through the same `compute` and `issueInTx`.
// - Money in: a provider payment through the request (payments calls this
//   module's handler in its transaction), a payment registered by hand, or
//   a refund. Each posts on its own voucher: bank against receivables
//   when the invoice was posted, otherwise against the fees' income.
// - Credits (P3.9, #31): what a payer paid too much, or paid and got
//   credited, is kept in a ledger (an invoice payment of source `credit`
//   moves it off the invoice) and pays their next invoices in a run
//   (`spendCredits`); a liability in the books until it is used or refunded.
// - Mistakes: credit notes (whole or parts of lines) in the same number
//   series, posted in reverse; an invoice is never edited.
// - The books are optional: without them, or in another currency than the
//   book currency, nothing is posted and nothing fails.

import {
  ageOn,
  type BankAccountKind,
  getCountryPack,
  type InvoicingRules,
  isSupportedCountry,
  normalizeBankAccount,
  paymentReference,
} from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  addDays,
  type ClubFeeInvoicesQuery,
  ClubFeeInvoicesQuerySchema,
  type CreateFeeCreditNoteInput,
  CreateFeeCreditNoteSchema,
  type CreateFeeExemptionInput,
  CreateFeeExemptionSchema,
  type CreateFeePlanInput,
  CreateFeePlanSchema,
  FEE_REMINDER_BATCH_MAX,
  FEE_REMINDER_DUE_DAYS,
  type FeeInvoiceRunInput,
  FeeInvoiceRunInputSchema,
  type FeeInvoiceStatus,
  type FeeKind,
  type FeeReminderRunInput,
  FeeReminderRunInputSchema,
  type FeeSettingsInput,
  FeeSettingsInputSchema,
  type FeeSummaryQuery,
  FeeSummaryQuerySchema,
  localDate,
  type MyFeesQuery,
  type PostingRole,
  type RefundFeeCreditInput,
  RefundFeeCreditSchema,
  type RegisterFeeInvoicePaymentInput,
  RegisterFeeInvoicePaymentSchema,
  type UpdateFeePlanInput,
  UpdateFeePlanSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountingService, PostingInput } from "../accounting/index.ts";
import type { PaymentsService } from "../payments/index.ts";
import * as creditsRepo from "./fee-credits.repository.ts";
import { creditPerInvoice, type CreditUse, spendCredits } from "./fee-credits.ts";
import {
  type Candidate,
  computeRun,
  type DraftInvoice,
  type DraftLine,
  type EnginePlan,
  includedVat,
  type RunResult,
} from "./fee-engine.ts";
import * as repo from "./fees.repository.ts";

/** The voucher series of fees and invoices (P3.5 decision 7). */
const SERIES = "C";
/** How long a PDF link works. */
const PDF_SECONDS = 300;

const INCOME_ROLE: Record<FeeKind, PostingRole> = {
  membership: "membership_fees",
  training: "training_fees",
  other: "other_income",
};

export interface FeesDeps {
  accounting: AccountingService;
  payments: PaymentsService;
  /** The PDFs (null without S3: no links). */
  storage?: Pick<ObjectStorage, "presignDownload"> | null;
  logger?: Pick<Logger, "warn">;
}

export interface SettingsView extends repo.SettingsRow {
  available: boolean;
  currency: string;
  rules: InvoicingRules | null;
  /** The reminder steps in force: the club's, else the pack's. */
  reminderSteps: number[];
}

export interface PlanView extends repo.PlanRow {
  invoiced: boolean;
}

export interface RunPreview {
  runId: string | null;
  currency: string;
  result: RunResult;
  /** Deducted from the payers' credits, by the invoice's place in the result. */
  credits: Map<number, number>;
  planNames: Map<string, string>;
}

/** A computed run: what it would invoice, and what writing it needs. */
export interface ComputedRun {
  result: RunResult;
  club: repo.ClubFacts;
  plans: Map<string, repo.PlanRow>;
  issueDate: string;
  /** The group a line is for, by `${personId}|${planId}`. */
  groups: Map<string, string>;
}

/** An invoice as computed, each line with the group it is for. */
export interface RunDraft extends Omit<DraftInvoice, "lines"> {
  lines: (DraftLine & { groupId: string | null })[];
}

export const withGroups = (run: Pick<ComputedRun, "result" | "groups">): RunDraft[] =>
  run.result.invoices.map((i) => ({
    ...i,
    lines: i.lines.map((l) => ({
      ...l,
      groupId: run.groups.get(`${l.personId}|${l.planId}`) ?? null,
    })),
  }));

export interface InvoiceView {
  invoice: repo.InvoiceRow;
  clubName: string;
  organisationNumber: string | null;
  lines: repo.LineRow[];
  payments: (repo.InvoicePaymentRow & { creditInvoiceNumber: number | null })[];
  credits: { id: string; number: number } | null;
  creditNotes: { id: string; number: number }[];
  reminders: repo.ReminderRow[];
  overdue: boolean;
}

export interface ReminderRunView {
  sent: boolean;
  currency: string;
  items: {
    invoice: repo.InvoiceRow;
    step: number;
    balanceMinor: number;
    feeMinor: number;
    dueDate: string;
    reminderId: string | null;
  }[];
  more: boolean;
}

export interface PayerView {
  personId: string;
  payerPersonId: string | null;
  chosen: boolean;
  candidates: string[];
}

/** What is left to pay on an invoice, a charged reminder fee included (negative: paid too much). */
export const balanceOf = (
  i: Pick<repo.InvoiceRow, "totalMinor" | "paidMinor" | "creditedMinor" | "reminderFeeMinor">,
) => i.totalMinor - i.creditedMinor + i.reminderFeeMinor - i.paidMinor;

/** An invoice's status from its money (a fully credited invoice owes no reminder fee). */
export function statusOf(
  totalMinor: number,
  paidMinor: number,
  creditedMinor: number,
  reminderFeeMinor = 0,
): FeeInvoiceStatus {
  const due = totalMinor - creditedMinor;
  if (due <= 0) return "credited";
  if (paidMinor >= due + reminderFeeMinor) return "paid";
  return paidMinor > 0 ? "partly_paid" : "open";
}

/** The part of a payment that pays the reminder fee: what goes beyond the lines' balance. */
export function feePartOf(
  invoice: Pick<repo.InvoiceRow, "totalMinor" | "creditedMinor" | "reminderFeeMinor">,
  paidBefore: number,
  amountMinor: number,
): number {
  const lines = invoice.totalMinor - invoice.creditedMinor;
  const onFee = (paid: number) => Math.min(Math.max(paid - lines, 0), invoice.reminderFeeMinor);
  return onFee(paidBefore + amountMinor) - onFee(paidBefore);
}

export class FeesService {
  private readonly db: Database;
  private readonly deps: FeesDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: FeesDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  /** The handler payments calls when an invoice's request is paid or refunded. */
  registerWithPayments(): void {
    this.deps.payments.registerPurpose("invoice", {
      paid: async (tx, request, payment) => {
        const invoice = await repo.invoiceOfRequest(tx, request.id);
        if (!invoice) return;
        const club = await repo.clubFacts(tx);
        const paidOn = localDate(payment.paidAt, club.timeZone);
        const { invoice: after } = await this.recordPayment(tx, invoice, {
          amountMinor: payment.amountMinor,
          paidOn,
          source: "provider",
          paymentId: payment.id,
          refundId: null,
          byPersonId: payment.paidByPersonId,
        });
        // Paid by bank meanwhile, for example: what is too much is kept.
        await this.keepCredit(tx, after, payment.amountMinor, { on: paidOn });
      },
      refunding: async (tx, request, refund) => {
        const invoice = await repo.invoiceOfRequest(tx, request.id);
        if (!invoice) return;
        const kept = await creditsRepo.creditsFromInvoice(tx, invoice.id);
        const left = kept.reduce((sum, c) => sum + c.remainingMinor, 0);
        // Never more than what is paid on the invoice or still kept from it:
        // a credit that paid another invoice is not paid back too.
        if (refund.amountMinor > invoice.paidMinor + left) throw new DomainError("fee_credit_used");
      },
      refunded: async (tx, request, refund) => {
        const seen = await repo.invoiceOfRequest(tx, request.id);
        if (!seen) return;
        const club = await repo.clubFacts(tx);
        const invoice = await this.returnCredit(
          tx,
          seen,
          refund.amountMinor,
          localDate(refund.refundedAt, club.timeZone),
        );
        await this.recordPayment(tx, invoice, {
          amountMinor: -refund.amountMinor,
          paidOn: localDate(refund.refundedAt, club.timeZone),
          source: "provider",
          paymentId: refund.paymentId,
          refundId: refund.id,
          byPersonId: null,
        });
      },
    });
  }

  /**
   * Who pays for these people, in the caller's transaction (team cash
   * desks' contributions, P3.8): the payer the family chose, the guardians
   * who act for them, and their birth dates.
   */
  payerFactsInTx(tx: Tx, personIds: readonly string[]): Promise<repo.PayerFacts> {
    return repo.payerFacts(tx, personIds);
  }

  // --- Settings -------------------------------------------------------------------------

  settings(context: TenantContext): Promise<SettingsView> {
    return this.db.withTenant(context, (tx) => this.settingsInTx(tx));
  }

  async saveSettings(context: TenantContext, input: FeeSettingsInput): Promise<SettingsView> {
    const data = parseInput(FeeSettingsInputSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const rules = this.rulesOf(club.country);
      let bankAccount: string | null = null;
      if (data.bankAccount) {
        if (!rules.accountKinds.includes(data.bankAccount.kind)) {
          throw new DomainError("bank_account_kind_unavailable");
        }
        const normal = normalizeBankAccount(data.bankAccount.kind, data.bankAccount.number);
        if (!normal) throw new DomainError("bank_account_invalid");
        bankAccount = normal.replace(/[^0-9A-Z]/g, "");
      }
      if (
        data.reminderFeeMinor !== null &&
        (rules.maxReminderFeeMinor === null || data.reminderFeeMinor > rules.maxReminderFeeMinor)
      ) {
        throw new DomainError("reminder_fee_too_high");
      }
      // A reminder fee may only be charged when the terms state it.
      if (data.reminderFeeMinor !== null && !data.terms) {
        throw new DomainError("reminder_fee_needs_terms");
      }
      await repo.saveSettings(tx, {
        bankAccountKind: data.bankAccount?.kind ?? null,
        bankAccount,
        reminderFeeMinor: data.reminderFeeMinor,
        terms: data.terms || null,
        leaderView: data.leaderView,
        reminderDays: data.reminderDays,
        dueNoticeDays: data.dueNoticeDays,
      });
      await audit.record(tx, {
        action: "fee_settings.changed",
        resourceType: "fee_settings",
        resourceId: context.clubId,
        changedFields: [
          "bank_account",
          "reminder_fee_minor",
          "terms",
          "leader_view",
          "reminder_days",
          "due_notice_days",
        ],
      });
      return this.settingsInTx(tx);
    });
  }

  /** Who pays when the club pays people (P3.9): its name, number and own account from the settings. */
  async payoutDebtorInTx(tx: Tx): Promise<{
    name: string;
    organisationNumber: string | null;
    account: { kind: BankAccountKind; number: string } | null;
  }> {
    const club = await repo.clubFacts(tx);
    const settings = await repo.settings(tx);
    const kind = settings.bankAccountKind as BankAccountKind | null;
    const number =
      kind && settings.bankAccount ? normalizeBankAccount(kind, settings.bankAccount) : null;
    return {
      name: club.name,
      organisationNumber: club.organisationNumber,
      account: kind && number ? { kind, number } : null,
    };
  }

  private async settingsInTx(tx: Tx): Promise<SettingsView> {
    const club = await repo.clubFacts(tx);
    const rules = isSupportedCountry(club.country)
      ? (getCountryPack(club.country).invoicing ?? null)
      : null;
    const settings = await repo.settings(tx);
    return {
      ...settings,
      available: rules !== null,
      currency: club.currency,
      rules,
      reminderSteps: settings.reminderDays ?? rules?.reminderSteps.map((r) => r.daysAfterDue) ?? [],
    };
  }

  // --- Plans ----------------------------------------------------------------------------

  plans(context: TenantContext): Promise<PlanView[]> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.plans(tx);
      const invoiced = await repo.invoicedPlans(
        tx,
        rows.map((p) => p.id),
      );
      return rows.map((p) => ({ ...p, invoiced: invoiced.has(p.id) }));
    });
  }

  async createPlan(context: TenantContext, input: CreateFeePlanInput): Promise<PlanView> {
    const data = parseInput(CreateFeePlanSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const rules = this.rulesOf(club.country);
      await this.checkTargets(tx, data.targets.groupIds);
      const vatCode = this.vatCodeOf(club.country, data.vatCode ?? rules.exemptVatCode);
      const plan = await repo.insertPlan(tx, uuidv7(), {
        name: data.name,
        kind: data.kind,
        membershipTypes: [...new Set(data.targets.membershipTypes)],
        groupIds: [...new Set(data.targets.groupIds)],
        period: data.period,
        instalments: data.instalments,
        amountMinor: data.amountMinor,
        currency: club.currency,
        vatCode,
        accountNumber: data.accountNumber,
        dueRule: data.dueRule,
        partYear: data.partYear,
        siblingDiscountPercent: data.siblingDiscountPercent,
        familyCapMinor: data.familyCapMinor,
        active: data.active,
      });
      await audit.record(tx, {
        action: "fee_plan.created",
        resourceType: "fee_plan",
        resourceId: plan.id,
        changedFields: ["name", "kind", "amount_minor"],
      });
      return { ...plan, invoiced: false };
    });
  }

  /** Changing a plan that has invoices needs a second factor (decision: MFA). */
  async updatePlan(
    context: TenantContext,
    planId: string,
    input: UpdateFeePlanInput,
    options: { mfa: boolean },
  ): Promise<PlanView> {
    const data = parseInput(UpdateFeePlanSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.plan(tx, planId, true);
      if (!current) throw new DomainError("not_found");
      const invoiced = (await repo.invoicedPlans(tx, [planId])).has(planId);
      if (invoiced && !options.mfa) throw new DomainError("mfa_required");
      const club = await repo.clubFacts(tx);
      if (data.targets) await this.checkTargets(tx, data.targets.groupIds);
      const next: repo.PlanValues = {
        name: data.name ?? current.name,
        kind: current.kind,
        membershipTypes: data.targets
          ? [...new Set(data.targets.membershipTypes)]
          : current.membershipTypes,
        groupIds: data.targets ? [...new Set(data.targets.groupIds)] : current.groupIds,
        period: data.period ?? current.period,
        instalments: data.instalments ?? current.instalments,
        amountMinor: data.amountMinor ?? current.amountMinor,
        currency: current.currency,
        vatCode:
          data.vatCode === undefined
            ? current.vatCode
            : this.vatCodeOf(
                club.country,
                data.vatCode ?? this.rulesOf(club.country).exemptVatCode,
              ),
        accountNumber:
          data.accountNumber === undefined ? current.accountNumber : data.accountNumber,
        dueRule: data.dueRule ?? current.dueRule,
        partYear: data.partYear ?? current.partYear,
        siblingDiscountPercent:
          data.siblingDiscountPercent === undefined
            ? current.siblingDiscountPercent
            : data.siblingDiscountPercent,
        familyCapMinor:
          data.familyCapMinor === undefined ? current.familyCapMinor : data.familyCapMinor,
        active: data.active ?? current.active,
      };
      if (next.membershipTypes.length + next.groupIds.length === 0) {
        throw new DomainError("invalid_input");
      }
      if (next.dueRule.kind === "date" && next.instalments > 1) {
        throw new DomainError("invalid_input");
      }
      const plan = await repo.updatePlan(tx, planId, next);
      await audit.record(tx, {
        action: "fee_plan.changed",
        resourceType: "fee_plan",
        resourceId: planId,
        changedFields: Object.keys(data),
      });
      return { ...plan, invoiced };
    });
  }

  // --- Exemptions -----------------------------------------------------------------------

  exemptions(
    context: TenantContext,
    cursor: string | null,
    limit: number,
  ): Promise<{ items: repo.ExemptionRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.exemptions(tx, cursor, limit + 1);
      const items = rows.slice(0, limit);
      return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
    });
  }

  async grantExemption(
    context: TenantContext,
    input: CreateFeeExemptionInput,
  ): Promise<repo.ExemptionRow> {
    const data = parseInput(CreateFeeExemptionSchema, input);
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.plan(tx, data.planId))) throw new DomainError("not_found");
      if (!(await repo.inClub(tx, data.personId))) throw new DomainError("not_a_member");
      const row = await repo.insertExemption(tx, {
        id: uuidv7(),
        planId: data.planId,
        personId: data.personId,
        periodStart: data.periodStart,
        reason: data.reason,
        byPersonId: context.personId ?? null,
      });
      if (!row) throw new DomainError("fee_exemption_exists");
      await audit.record(tx, {
        action: "fee_exemption.granted",
        resourceType: "fee_exemption",
        resourceId: row.id,
        changedFields: ["person_id", "plan_id", "period_start"],
      });
      return row;
    });
  }

  async removeExemption(context: TenantContext, exemptionId: string): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      if (!(await repo.deleteExemption(tx, exemptionId))) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "fee_exemption.removed",
        resourceType: "fee_exemption",
        resourceId: exemptionId,
      });
    });
  }

  // --- Payers ---------------------------------------------------------------------------

  payer(context: TenantContext, personId: string): Promise<PayerView> {
    return this.db.withTenant(context, async (tx) => {
      const facts = await repo.payerFacts(tx, [personId]);
      const club = await repo.clubFacts(tx);
      return this.payerView(personId, facts, club, localDate(this.now(), club.timeZone));
    });
  }

  /** A guardian who acts for the person pays their fees (decision 1). */
  async setPayer(
    context: TenantContext,
    personId: string,
    payerPersonId: string,
  ): Promise<PayerView> {
    return this.db.withTenant(context, async (tx) => {
      const facts = await repo.payerFacts(tx, [personId]);
      const guardians = facts.guardians.get(personId) ?? [];
      if (!guardians.includes(payerPersonId)) throw new DomainError("fee_payer_invalid");
      await repo.setPayer(tx, personId, payerPersonId, context.personId ?? null);
      await audit.record(tx, {
        action: "fee_payer.changed",
        resourceType: "person",
        resourceId: personId,
        changedFields: ["payer_person_id"],
      });
      const club = await repo.clubFacts(tx);
      const after = await repo.payerFacts(tx, [personId]);
      return this.payerView(personId, after, club, localDate(this.now(), club.timeZone));
    });
  }

  private payerView(
    personId: string,
    facts: repo.PayerFacts,
    club: repo.ClubFacts,
    on: string,
  ): PayerView {
    return {
      personId,
      payerPersonId: this.payerOf(personId, facts, club.country, on),
      chosen: facts.chosen.has(personId),
      candidates: facts.guardians.get(personId) ?? [],
    };
  }

  /**
   * Who pays a person's fees: the payer the family chose (while they still
   * act for the person); for a child the first parent or legal guardian who
   * acts for them; an adult themself; null for a child nobody acts for.
   */
  private payerOf(
    personId: string,
    facts: repo.PayerFacts,
    country: string,
    on: string,
  ): string | null {
    const guardians = facts.guardians.get(personId) ?? [];
    const chosen = facts.chosen.get(personId);
    if (chosen && guardians.includes(chosen)) return chosen;
    const birthDate = facts.birthDates.get(personId) ?? null;
    const adultAge = isSupportedCountry(country) ? getCountryPack(country).ageRules.adultAge : 18;
    const child = birthDate !== null && ageOn(birthDate, new Date(`${on}T12:00:00Z`)) < adultAge;
    if (guardians.length > 0 && (child || birthDate === null)) return guardians[0]!;
    return child ? null : personId;
  }

  // --- Runs -----------------------------------------------------------------------------

  /** A preview (nothing written) or a confirmed run. */
  async run(context: TenantContext, input: FeeInvoiceRunInput): Promise<RunPreview> {
    const data = parseInput(FeeInvoiceRunInputSchema, input);
    if (!data.confirm) {
      return this.db.withTenant(context, async (tx) => {
        const { result, club, plans } = await this.compute(tx, data);
        const uses = await this.creditsForRun(tx, result.invoices, club.currency, false);
        return {
          runId: null,
          currency: club.currency,
          result,
          credits: creditPerInvoice(uses),
          planNames: namesOf(plans),
        };
      });
    }
    // At once, for clients from before the runs in a job (ADR 0065, #29).
    return this.db.withTenant(context, async (tx) => {
      // One run at a time per club: the series row's lock is taken first.
      await repo.takeNumbers(tx, 0);
      const run = await this.compute(tx, data);
      const { result, club, plans, issueDate } = run;
      const names = { currency: club.currency, result, planNames: namesOf(plans) };
      if (result.invoices.length === 0) return { runId: null, credits: new Map(), ...names };
      const runId = uuidv7();
      await repo.insertRun(tx, {
        id: runId,
        name: data.name,
        planIds: data.planIds,
        onDate: data.onDate,
        grouping: data.grouping,
        issueDate,
        invoiceCount: result.invoices.length,
        totalMinor: result.invoices.reduce((s, i) => s + i.totalMinor, 0),
        currency: club.currency,
        byPersonId: context.personId ?? null,
        status: "confirmed",
        progress: result.invoices.length,
      });
      await audit.record(tx, {
        action: "invoice_run.sent",
        resourceType: "fee_invoice_run",
        resourceId: runId,
        changedFields: ["invoice_count", "total_minor"],
      });
      const credits = await this.issueInTx(tx, context, {
        runId,
        name: data.name,
        issueDate,
        club,
        plans,
        drafts: withGroups(run),
        voucherSourceId: runId,
      });
      return { runId, credits, ...names };
    });
  }

  /**
   * Issues invoices of a run in the caller's transaction, which has locked
   * the number series: gapless numbers, one payment request each, the
   * accrual method's voucher, the payers' credits spent. Everything or
   * nothing. Returns what was deducted per invoice (its place).
   */
  async issueInTx(
    tx: Tx,
    context: TenantContext,
    run: {
      runId: string;
      name: string;
      issueDate: string;
      club: repo.ClubFacts;
      plans: ReadonlyMap<string, repo.PlanRow>;
      drafts: readonly RunDraft[];
      /** One voucher per source: the run, or a later batch of it. */
      voucherSourceId: string;
    },
  ): Promise<Map<number, number>> {
    const { club, plans, drafts, issueDate } = run;
    const uses = await this.creditsForRun(tx, drafts, club.currency, true);
    const credits = creditPerInvoice(uses);
    const rules = this.rulesOf(club.country);
    const settings = await repo.settings(tx);
    const first = await repo.takeNumbers(tx, drafts.length);
    const invoices: repo.NewInvoice[] = [];
    const lines: repo.NewLine[] = [];
    const requests: Parameters<PaymentsService["openRequestsInTx"]>[2][number][] = [];
    drafts.forEach((draft, index) => {
      const id = uuidv7();
      const number = first + index;
      invoices.push({
        id,
        kind: "invoice",
        number,
        runId: run.runId,
        creditsInvoiceId: null,
        payerPersonId: draft.payerPersonId,
        issueDate,
        dueDate: draft.dueDate,
        reference: paymentReference(rules, number),
        currency: club.currency,
        totalMinor: draft.totalMinor,
        status: "open",
        reason: null,
        paymentRequestId: null,
        bankAccountKind: settings.bankAccountKind,
        bankAccount: settings.bankAccount,
      });
      for (const line of draft.lines) {
        const plan = plans.get(line.planId)!;
        lines.push({
          id: uuidv7(),
          invoiceId: id,
          personId: line.personId,
          planId: line.planId,
          creditsLineId: null,
          periodStart: line.periodStart,
          periodEnd: line.periodEnd,
          instalment: line.instalment,
          instalments: line.instalments,
          description: plan.name,
          baseMinor: line.baseMinor,
          discountMinor: line.discountMinor,
          amountMinor: line.amountMinor,
          discounts: line.discounts,
          vatCode: plan.vatCode,
          vatMinor: includedVat(line.amountMinor, this.vatRateOf(club.country, plan.vatCode)),
          groupId: line.groupId,
        });
      }
      // What the payer's credit does not pay; nothing left: no request.
      const leftMinor = draft.totalMinor - (credits.get(index) ?? 0);
      if (leftMinor <= 0) return;
      requests.push({
        id: uuidv7(),
        clubId: context.clubId,
        resourceId: id,
        personId: draft.payerPersonId,
        payerPersonId: null,
        amountMinor: leftMinor,
        currency: club.currency,
        description: run.name,
        dueAt: new Date(`${draft.dueDate}T22:00:00Z`),
      });
    });
    await repo.insertInvoices(tx, invoices);
    await repo.insertLines(tx, lines);
    await this.deps.payments.openRequestsInTx(tx, "invoice", requests);
    await repo.linkRequests(
      tx,
      requests.map((r) => ({ invoiceId: r.resourceId, requestId: r.id })),
    );
    await audit.recordMany(
      tx,
      invoices.map((i) => ({
        action: "invoice.issued" as const,
        resourceType: "fee_invoice",
        resourceId: i.id,
        changedFields: ["total_minor"],
      })),
    );
    // The accrual method books the claims now, on one voucher.
    if ((await this.bookMethod(tx, club.currency, issueDate)) === "accrual") {
      const voucherId = await this.post(tx, {
        source: "fee_invoice_run",
        sourceId: run.voucherSourceId,
        seriesCode: SERIES,
        date: issueDate,
        text: run.name,
        lines: this.incomeLines(
          club.country,
          lines,
          plans,
          invoices.reduce((s, i) => s + i.totalMinor, 0),
          1,
          await this.centresOf(tx, lines),
        ),
      });
      if (voucherId) {
        await repo.setInvoicesVoucher(
          tx,
          invoices.map((i) => i.id),
          voucherId,
        );
      }
    }
    await this.useCredits(
      tx,
      uses.map((u) => ({ ...u, invoiceId: invoices[u.index]!.id })),
      { on: issueDate, by: context.personId ?? null },
    );
    for (let i = 0; i < invoices.length; i += 1000) {
      await outbox.publish(tx, "invoice.issued", {
        clubId: context.clubId,
        invoiceIds: invoices.slice(i, i + 1000).map((x) => x.id),
      });
    }
    return credits;
  }

  // --- Payers' credits (P3.9, #31) --------------------------------------------------------

  /** What the payers' credits pay of a run's invoices; locked when the run is confirmed. */
  async creditsForRun(
    tx: Tx,
    invoices: readonly { payerPersonId: string; totalMinor: number }[],
    currency: string,
    lock: boolean,
  ): Promise<CreditUse[]> {
    const payers = [...new Set(invoices.map((i) => i.payerPersonId))];
    return spendCredits(invoices, await creditsRepo.creditsOf(tx, payers, currency, lock));
  }

  /** Pays new invoices with the locked credits, each its own payment of the invoice. */
  private async useCredits(
    tx: Tx,
    uses: readonly { invoiceId: string; creditId: string; amountMinor: number }[],
    p: { on: string; by: string | null },
  ): Promise<void> {
    for (const use of uses) {
      const invoice = (await repo.invoice(tx, use.invoiceId, true))!;
      const paid = await this.recordPayment(tx, invoice, {
        amountMinor: use.amountMinor,
        paidOn: p.on,
        source: "credit",
        paymentId: null,
        refundId: null,
        byPersonId: p.by,
      });
      const taken = await creditsRepo.takeCredit(tx, {
        id: uuidv7(),
        source: "used",
        creditId: use.creditId,
        amountMinor: use.amountMinor,
        invoiceId: use.invoiceId,
        invoicePaymentId: paid.paymentId,
        voucherId: paid.voucherId,
        by: p.by,
      });
      if (!taken) throw new DomainError("fee_credit_used");
    }
    await audit.recordMany(
      tx,
      uses.map((u) => ({
        action: "fee.credit.used" as const,
        resourceType: "fee_payer_credit",
        resourceId: u.creditId,
        changedFields: ["remaining_minor"],
      })),
    );
  }

  /**
   * Moves what is paid too much on a locked invoice, at most `amountMinor`,
   * to the payer's credit: off the invoice, and owed to the payer.
   */
  private async keepCredit(
    tx: Tx,
    invoice: repo.InvoiceRow,
    amountMinor: number,
    p: { on: string; by?: string; creditNoteId?: string },
  ): Promise<void> {
    const kept = Math.min(-balanceOf(invoice), amountMinor);
    if (kept <= 0) return;
    const moved = await this.recordPayment(tx, invoice, {
      amountMinor: -kept,
      paidOn: p.on,
      source: "credit",
      paymentId: null,
      refundId: null,
      byPersonId: p.by ?? null,
    });
    const id = uuidv7();
    await creditsRepo.insertCredit(tx, {
      id,
      payerPersonId: invoice.payerPersonId,
      source: p.creditNoteId ? "credit_note" : "overpayment",
      amountMinor: kept,
      currency: invoice.currency,
      invoiceId: invoice.id,
      creditNoteId: p.creditNoteId ?? null,
      invoicePaymentId: moved.paymentId,
      voucherId: moved.voucherId,
      by: p.by ?? null,
    });
    await audit.record(tx, {
      action: "fee.credit.kept",
      resourceType: "fee_payer_credit",
      resourceId: id,
      changedFields: ["amount_minor"],
    });
  }

  /**
   * Before money goes back through the provider: what is still kept from the
   * invoice returns to it, as far as the refund needs it, so the payer never
   * has both.
   */
  private async returnCredit(
    tx: Tx,
    seen: repo.InvoiceRow,
    refundMinor: number,
    on: string,
  ): Promise<repo.InvoiceRow> {
    let invoice = seen;
    // What the invoice itself has too much is refunded first.
    let needed = refundMinor - Math.max(-balanceOf(invoice), 0);
    for (const credit of await creditsRepo.creditsFromInvoice(tx, invoice.id)) {
      const amountMinor = Math.min(needed, credit.remainingMinor);
      if (amountMinor <= 0) continue;
      needed -= amountMinor;
      const back = await this.recordPayment(tx, invoice, {
        amountMinor,
        paidOn: on,
        source: "credit",
        paymentId: null,
        refundId: null,
        byPersonId: null,
      });
      invoice = back.invoice;
      await creditsRepo.takeCredit(tx, {
        id: uuidv7(),
        source: "used",
        creditId: credit.id,
        amountMinor,
        invoiceId: invoice.id,
        invoicePaymentId: back.paymentId,
        voucherId: back.voucherId,
        by: null,
      });
      await audit.record(tx, {
        action: "fee.credit.used",
        resourceType: "fee_payer_credit",
        resourceId: credit.id,
        changedFields: ["remaining_minor"],
      });
    }
    return invoice;
  }

  /** The credits with something left, newest first; those of payers who left are marked. */
  credits(
    context: TenantContext,
    cursor: string | null,
    limit: number,
  ): Promise<{ items: creditsRepo.CreditRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await creditsRepo.credits(tx, { cursor, limit: limit + 1 });
      const items = rows.slice(0, limit);
      return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
    });
  }

  /** What is left of a credit was paid out to the payer (a second factor). */
  async refundCredit(
    context: TenantContext,
    creditId: string,
    input: RefundFeeCreditInput,
  ): Promise<creditsRepo.CreditRow> {
    const data = parseInput(RefundFeeCreditSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const [credit] = await creditsRepo.credits(tx, { id: creditId });
      if (!credit) throw new DomainError("not_found");
      if (credit.remainingMinor === 0) throw new DomainError("fee_credit_used");
      const club = await repo.clubFacts(tx);
      if (data.refundedOn > localDate(this.now(), club.timeZone)) {
        throw new DomainError("invalid_input");
      }
      const id = uuidv7();
      const voucherId = (await this.bookMethod(tx, credit.currency, data.refundedOn))
        ? await this.post(tx, {
            source: "fee_credit_refund",
            sourceId: id,
            seriesCode: SERIES,
            date: data.refundedOn,
            text: `${credit.invoiceNumber}`,
            counterpartPersonId: credit.payerPersonId,
            lines: [
              { role: "payer_credits", amountMinor: credit.remainingMinor },
              { role: "bank", amountMinor: -credit.remainingMinor },
            ],
          })
        : null;
      const taken = await creditsRepo.takeCredit(tx, {
        id,
        source: "refunded",
        creditId: credit.id,
        amountMinor: credit.remainingMinor,
        refundedOn: data.refundedOn,
        voucherId,
        by: actorPersonId(context),
      });
      if (!taken) throw new DomainError("fee_credit_used");
      await audit.record(tx, {
        action: "fee.credit.refunded",
        resourceType: "fee_payer_credit",
        resourceId: credit.id,
        changedFields: ["remaining_minor"],
      });
      return { ...credit, remainingMinor: 0 };
    });
  }

  runs(
    context: TenantContext,
    f: { state: "sent" | "open"; cursor: string | null; limit: number },
  ): Promise<{ items: repo.RunRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.runs(tx, { ...f, limit: f.limit + 1 });
      const items = rows.slice(0, f.limit);
      return { items, nextCursor: rows.length > f.limit ? items.at(-1)!.id : null };
    });
  }

  /** What a run would invoice now; nothing is written. */
  async compute(
    tx: Tx,
    data: Omit<ReturnType<typeof FeeInvoiceRunInputSchema.parse>, "name" | "confirm">,
  ): Promise<ComputedRun> {
    const club = await repo.clubFacts(tx);
    this.rulesOf(club.country);
    const issueDate = data.issueDate ?? localDate(this.now(), club.timeZone);
    const rows = await repo.plans(tx, data.planIds);
    if (rows.length !== new Set(data.planIds).size) throw new DomainError("not_found");
    if (rows.some((p) => !p.active)) throw new DomainError("fee_plan_inactive");
    const plans = new Map(rows.map((p) => [p.id, p]));
    const candidates: Omit<Candidate, "payerPersonId">[] = [];
    const groups = new Map<string, string>();
    for (const plan of rows) {
      const fixed = await this.fixedPeriod(tx, plan, data.onDate);
      if (fixed) {
        for (const m of await repo.membersOfTypes(
          tx,
          plan.membershipTypes,
          fixed.startsOn,
          fixed.endsOn,
          club.timeZone,
        )) {
          candidates.push(candidate(m, plan.id, fixed));
        }
      }
      const seasons =
        plan.period.kind === "group_season"
          ? await repo.groupSeasonsOn(tx, plan.groupIds, data.onDate)
          : null;
      for (const groupId of plan.groupIds) {
        const period = seasons ? seasons.get(groupId) : fixed;
        if (!period) continue;
        for (const m of await repo.participantsOf(
          tx,
          groupId,
          period.startsOn,
          period.endsOn,
          club.timeZone,
        )) {
          candidates.push(candidate(m, plan.id, period));
          if (!groups.has(`${m.personId}|${plan.id}`))
            groups.set(`${m.personId}|${plan.id}`, groupId);
        }
      }
    }
    const facts = await repo.payerFacts(tx, [...new Set(candidates.map((c) => c.personId))]);
    const result = computeRun({
      plans: new Map(rows.map((p) => [p.id, enginePlan(p)])),
      candidates: candidates.map((c) => ({
        ...c,
        payerPersonId: this.payerOf(c.personId, facts, club.country, data.onDate),
      })),
      exemptions: await repo.exemptionKeys(tx, data.planIds),
      invoiced: await repo.invoicedKeys(tx, data.planIds),
      grouping: data.grouping,
      issueDate,
    });
    return { result, club, plans, issueDate, groups };
  }

  /** The period of a plan that contains the date (null for a group season: per group). */
  private async fixedPeriod(
    tx: Tx,
    plan: repo.PlanRow,
    on: string,
  ): Promise<{ startsOn: string; endsOn: string } | null> {
    switch (plan.period.kind) {
      case "calendar_year":
        return { startsOn: `${on.slice(0, 4)}-01-01`, endsOn: `${on.slice(0, 4)}-12-31` };
      case "dates":
        return { startsOn: plan.period.startsOn, endsOn: plan.period.endsOn };
      case "fiscal_year": {
        const year = await repo.fiscalYearOn(tx, on);
        if (!year) throw new DomainError("fee_period_unknown");
        return year;
      }
      case "season": {
        const season = await repo.seasonOn(tx, on);
        if (!season) throw new DomainError("fee_period_unknown");
        return season;
      }
      case "group_season":
        return null;
    }
  }

  // --- Invoices -------------------------------------------------------------------------

  async clubInvoices(
    context: TenantContext,
    query: ClubFeeInvoicesQuery,
  ): Promise<{ items: InvoiceListItem[]; nextCursor: string | null }> {
    const q = parseInput(ClubFeeInvoicesQuerySchema, query);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const rows = await repo.clubInvoices(tx, {
        status: q.status ?? null,
        kind: q.kind ?? null,
        overdueOn: q.overdue ? localDate(this.now(), club.timeZone) : null,
        payerPersonId: q.payerPersonId ?? null,
        runId: q.runId ?? null,
        cursor: q.cursor ?? null,
        limit: q.limit + 1,
      });
      const page = rows.slice(0, q.limit);
      return {
        items: await this.listItems(tx, page, club),
        nextCursor: rows.length > q.limit ? page.at(-1)!.id : null,
      };
    });
  }

  invoice(context: TenantContext, invoiceId: string): Promise<InvoiceView> {
    return this.db.withTenant(context, (tx) => this.invoiceInTx(tx, invoiceId));
  }

  /** "Avgifter och betalningar": mine and my wards' invoices across clubs, newest first. */
  async mine(
    context: ActorContext,
    query: MyFeesQuery,
  ): Promise<{
    items: InvoiceListItem[];
    nextCursor: string | null;
    credits: creditsRepo.MyCredit[];
  }> {
    const { ids, credits } = await this.db.withActor(context, async (tx) => ({
      ids: await repo.myInvoiceIds(tx, query.cursor ?? null, query.limit + 1),
      // With the first page only.
      credits: query.cursor ? [] : await creditsRepo.myCredits(tx),
    }));
    const page = ids.slice(0, query.limit);
    const byClub = new Map<string, string[]>();
    for (const r of page) byClub.set(r.clubId, [...(byClub.get(r.clubId) ?? []), r.invoiceId]);
    // One transaction per club of the page (people rarely belong to more than a few).
    const items: InvoiceListItem[] = [];
    for (const [clubId, invoiceIds] of byClub) {
      const tenant: TenantContext = { ...context, clubId };
      items.push(
        ...(await this.db.withTenant(tenant, async (tx) => {
          const club = await repo.clubFacts(tx);
          return this.listItems(tx, await repo.invoicesByIds(tx, invoiceIds), club);
        })),
      );
    }
    items.sort((a, b) => (a.invoice.id < b.invoice.id ? 1 : -1));
    return {
      items,
      nextCursor: ids.length > query.limit ? page.at(-1)!.invoiceId : null,
      credits,
    };
  }

  private async listItems(
    tx: Tx,
    rows: readonly repo.InvoiceRow[],
    club: repo.ClubFacts,
  ): Promise<InvoiceListItem[]> {
    const people = await repo.peopleOfInvoices(
      tx,
      rows.map((r) => r.id),
    );
    const today = localDate(this.now(), club.timeZone);
    return rows.map((invoice) => ({
      invoice,
      clubName: club.name,
      personIds: people.get(invoice.id) ?? [],
      overdue: isOverdue(invoice, today),
    }));
  }

  private async invoiceInTx(tx: Tx, invoiceId: string): Promise<InvoiceView> {
    const invoice = await repo.invoice(tx, invoiceId);
    if (!invoice) throw new DomainError("not_found");
    const club = await repo.clubFacts(tx);
    const credited = invoice.creditsInvoiceId
      ? await repo.invoice(tx, invoice.creditsInvoiceId)
      : null;
    const payments = await repo.paymentsOf(tx, invoice.id);
    const origins = await creditsRepo.creditOrigins(
      tx,
      payments.filter((p) => p.source === "credit" && p.amountMinor > 0).map((p) => p.id),
    );
    return {
      invoice,
      clubName: club.name,
      organisationNumber: club.organisationNumber,
      lines: await repo.linesOf(tx, invoice.id),
      payments: payments.map((p) => ({ ...p, creditInvoiceNumber: origins.get(p.id) ?? null })),
      credits: credited ? { id: credited.id, number: credited.number } : null,
      creditNotes: await repo.creditNotesOf(tx, invoice.id),
      reminders: await repo.remindersOf(tx, [invoice.id]),
      overdue: isOverdue(invoice, localDate(this.now(), club.timeZone)),
    };
  }

  /** Today in the club's time zone (for overdue flags in responses). */
  async today(context: TenantContext): Promise<string> {
    const club = await this.db.withTenant(context, (tx) => repo.clubFacts(tx));
    return localDate(this.now(), club.timeZone);
  }

  // --- Money ----------------------------------------------------------------------------

  /** A payment registered by hand (bank giro, bank transfer, cash). */
  async registerPayment(
    context: TenantContext,
    invoiceId: string,
    input: RegisterFeeInvoicePaymentInput,
  ): Promise<InvoiceView> {
    const data = parseInput(RegisterFeeInvoicePaymentSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const invoice = await this.lockInvoice(tx, invoiceId);
      if (!invoice) throw new DomainError("not_found");
      if (invoice.kind !== "invoice") throw new DomainError("invalid_input");
      const me = actorPersonId(context);
      const { invoice: after } = await this.recordPayment(tx, invoice, {
        amountMinor: data.amountMinor,
        paidOn: data.paidOn,
        source: "manual",
        paymentId: null,
        refundId: null,
        byPersonId: me,
      });
      if (data.keepAsCredit) {
        await this.keepCredit(tx, after, data.amountMinor, { on: data.paidOn, by: me });
      }
      await audit.record(tx, {
        action: "invoice.payment_registered",
        resourceType: "fee_invoice",
        resourceId: invoice.id,
        changedFields: ["paid_minor"],
      });
      return this.invoiceInTx(tx, invoice.id);
    });
  }

  /**
   * Locks an invoice whose money changes, after its payment request (P3.16):
   * a payment through the provider locks the request and then the invoice
   * (the payments module calls this module's handler), so the other order
   * deadlocks when the invoice is paid while it is credited or registered.
   */
  private async lockInvoice(tx: Tx, invoiceId: string): Promise<repo.InvoiceRow | null> {
    const seen = await repo.invoice(tx, invoiceId);
    if (seen?.paymentRequestId) {
      await this.deps.payments.lockRequestsInTx(tx, [seen.paymentRequestId]);
    }
    return seen ? repo.invoice(tx, invoiceId, true) : null;
  }

  /**
   * Records money in (or out, negative) on a locked invoice: its status, the
   * open request's amount (what is left), the posting and the paid event.
   * `credit` moves money between the invoice and the payer's credit: booked
   * against what the club owes its payers instead of the bank.
   */
  private async recordPayment(
    tx: Tx,
    invoice: repo.InvoiceRow,
    p: Omit<repo.InvoicePaymentRow, "id" | "invoiceId" | "createdAt" | "voucherId">,
  ): Promise<{ invoice: repo.InvoiceRow; paymentId: string; voucherId: string | null }> {
    const id = uuidv7();
    await repo.insertPayment(tx, { id, invoiceId: invoice.id, ...p });
    const paidMinor = invoice.paidMinor + p.amountMinor;
    const status = statusOf(
      invoice.totalMinor,
      paidMinor,
      invoice.creditedMinor,
      invoice.reminderFeeMinor,
    );
    await repo.updateInvoiceMoney(tx, invoice.id, {
      paidMinor,
      creditedMinor: invoice.creditedMinor,
      status,
    });
    if (invoice.paymentRequestId && p.source !== "provider") {
      await this.deps.payments.settleRequestInTx(
        tx,
        invoice.paymentRequestId,
        balanceOf({ ...invoice, paidMinor }),
      );
    }
    const club = await repo.clubFacts(tx);
    const method = await this.bookMethod(tx, invoice.currency, p.paidOn);
    const credit = p.source === "credit";
    const money: PostingRole = credit ? "payer_credits" : "bank";
    let voucherId: string | null = null;
    if (method) {
      voucherId = await this.post(tx, {
        source: credit
          ? "fee_invoice_credit"
          : p.amountMinor > 0
            ? "fee_invoice_payment"
            : "fee_invoice_refund",
        sourceId: id,
        seriesCode: SERIES,
        date: p.paidOn,
        text: `${invoice.number}`,
        counterpartPersonId: invoice.payerPersonId,
        lines: invoice.voucherId
          ? [
              { role: money, amountMinor: p.amountMinor },
              { role: "receivables", amountMinor: -p.amountMinor },
            ]
          : await this.cashLines(
              tx,
              club.country,
              invoice,
              p.amountMinor,
              feePartOf(invoice, invoice.paidMinor, p.amountMinor),
              money,
            ),
      });
      if (voucherId) await repo.setPaymentVoucher(tx, id, voucherId);
    }
    if (status === "paid" && invoice.status !== "paid") {
      await audit.record(tx, {
        action: "invoice.paid",
        resourceType: "fee_invoice",
        resourceId: invoice.id,
        changedFields: ["status"],
      });
      await outbox.publish(tx, "invoice.paid", { clubId: invoice.clubId, invoiceId: invoice.id });
    }
    if (p.amountMinor < 0 && !credit) {
      await audit.record(tx, {
        action: "invoice.refunded",
        resourceType: "fee_invoice",
        resourceId: invoice.id,
        changedFields: ["paid_minor"],
      });
    }
    return { invoice: { ...invoice, paidMinor, status }, paymentId: id, voucherId };
  }

  /** A credit note for the whole invoice or parts of lines (a second factor). */
  async credit(
    context: TenantContext,
    invoiceId: string,
    input: CreateFeeCreditNoteInput,
  ): Promise<InvoiceView> {
    const data = parseInput(CreateFeeCreditNoteSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.takeNumbers(tx, 0);
      const invoice = await this.lockInvoice(tx, invoiceId);
      if (!invoice) throw new DomainError("not_found");
      if (invoice.kind !== "invoice") throw new DomainError("invalid_input");
      if (invoice.status === "credited") throw new DomainError("invoice_credited");
      const lines = await repo.linesOf(tx, invoice.id, true);
      const wanted = data.lines ?? lines.map((l) => ({ lineId: l.id, amountMinor: undefined }));
      const credits: { line: repo.LineRow; amountMinor: number }[] = [];
      for (const w of wanted) {
        const line = lines.find((l) => l.id === w.lineId && l.creditsLineId === null);
        if (!line) throw new DomainError("invoice_line_unknown");
        const left = line.amountMinor - line.creditedMinor;
        const amount = w.amountMinor ?? left;
        if (amount > left) throw new DomainError("credit_too_large");
        if (amount > 0) credits.push({ line, amountMinor: amount });
      }
      if (credits.length === 0) throw new DomainError("invoice_credited");
      const club = await repo.clubFacts(tx);
      const issueDate = localDate(this.now(), club.timeZone);
      const total = credits.reduce((s, c) => s + c.amountMinor, 0);
      const number = await repo.takeNumbers(tx, 1);
      const noteId = uuidv7();
      await repo.insertInvoices(tx, [
        {
          id: noteId,
          kind: "credit_note",
          number,
          runId: null,
          creditsInvoiceId: invoice.id,
          payerPersonId: invoice.payerPersonId,
          issueDate,
          dueDate: issueDate,
          reference: null,
          currency: invoice.currency,
          totalMinor: -total,
          status: "credited",
          reason: data.reason,
          paymentRequestId: null,
          bankAccountKind: null,
          bankAccount: null,
        },
      ]);
      const noteLines: repo.NewLine[] = credits.map((c) => ({
        id: uuidv7(),
        invoiceId: noteId,
        personId: c.line.personId,
        planId: c.line.planId,
        creditsLineId: c.line.id,
        periodStart: c.line.periodStart,
        periodEnd: c.line.periodEnd,
        instalment: 1,
        instalments: 1,
        description: c.line.description,
        baseMinor: -c.amountMinor,
        discountMinor: 0,
        amountMinor: -c.amountMinor,
        discounts: [],
        vatCode: c.line.vatCode,
        vatMinor: -includedVat(c.amountMinor, this.vatRateOf(club.country, c.line.vatCode)),
        groupId: c.line.groupId,
      }));
      await repo.insertLines(tx, noteLines);
      for (const c of credits) await repo.addLineCredit(tx, c.line.id, c.amountMinor);
      const creditedMinor = invoice.creditedMinor + total;
      const status = statusOf(
        invoice.totalMinor,
        invoice.paidMinor,
        creditedMinor,
        invoice.reminderFeeMinor,
      );
      // A fully credited invoice owes no reminder fee either.
      const waived = status === "credited" ? invoice.reminderFeeMinor : 0;
      const after = {
        ...invoice,
        creditedMinor,
        reminderFeeMinor: invoice.reminderFeeMinor - waived,
      };
      await repo.updateInvoiceMoney(tx, invoice.id, {
        paidMinor: invoice.paidMinor,
        creditedMinor,
        status,
        reminderFeeMinor: after.reminderFeeMinor,
      });
      if (invoice.paymentRequestId) {
        await this.deps.payments.settleRequestInTx(tx, invoice.paymentRequestId, balanceOf(after));
      }
      // Only what was booked is reversed: the claim (accrual, the invoice posted).
      if (invoice.voucherId && (await this.bookMethod(tx, invoice.currency, issueDate))) {
        const plans = new Map(
          (await repo.plans(tx, [...new Set(credits.flatMap((c) => c.line.planId ?? []))])).map(
            (p) => [p.id, p],
          ),
        );
        const voucherId = await this.post(tx, {
          source: "fee_credit_note",
          sourceId: noteId,
          seriesCode: SERIES,
          date: issueDate,
          text: data.reason,
          counterpartPersonId: invoice.payerPersonId,
          lines: this.incomeLines(
            club.country,
            noteLines.map((l) => ({ ...l, amountMinor: -l.amountMinor, vatMinor: -l.vatMinor })),
            plans,
            total,
            -1,
            await this.centresOf(tx, noteLines),
          ),
        });
        if (voucherId) await repo.setInvoiceVoucher(tx, noteId, voucherId);
      }
      if (
        waived > 0 &&
        invoice.voucherId &&
        (await this.bookMethod(tx, invoice.currency, issueDate))
      ) {
        await this.post(tx, {
          source: "fee_reminder_fee_waived",
          sourceId: noteId,
          seriesCode: SERIES,
          date: issueDate,
          text: data.reason,
          counterpartPersonId: invoice.payerPersonId,
          lines: [
            { role: "receivables", amountMinor: -waived },
            this.reminderFeeLine(club.country, waived),
          ],
        });
      }
      if (data.keepAsCredit) {
        await this.keepCredit(tx, { ...after, status }, total + waived, {
          on: issueDate,
          by: actorPersonId(context),
          creditNoteId: noteId,
        });
      }
      // The worker renders the credit note's PDF and tells the payer.
      await outbox.publish(tx, "invoice.issued", { clubId: invoice.clubId, invoiceIds: [noteId] });
      await audit.record(tx, {
        action: "invoice.credited",
        resourceType: "fee_invoice",
        resourceId: invoice.id,
        changedFields: ["credited_minor", "status"],
      });
      return this.invoiceInTx(tx, noteId);
    });
  }

  // --- Reminders and documents ---------------------------------------------------------

  /**
   * Reminders of overdue invoices (decision 5): a preview lists the invoices
   * due for their next step (the club's steps, else the pack's); sending
   * writes the reminders with a new last day to pay, charges the reminder
   * fee once per invoice (only when set and stated in the terms), posts it
   * as its own income and tells the worker (the PDF, the payer told: a
   * guardian for a child, never the child).
   */
  async remind(context: TenantContext, input: FeeReminderRunInput): Promise<ReminderRunView> {
    const data = parseInput(FeeReminderRunInputSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const settings = await this.settingsInTx(tx);
      if (!settings.rules) throw new DomainError("fees_unavailable");
      const club = await repo.clubFacts(tx);
      const today = localDate(this.now(), club.timeZone);
      const dueDate = addDays(today, FEE_REMINDER_DUE_DAYS);
      const candidates = (invoiceIds: string[] | null, lock: boolean) =>
        repo.reminderCandidates(tx, {
          today,
          steps: settings.reminderSteps,
          invoiceIds,
          limit: FEE_REMINDER_BATCH_MAX + 1,
          lock,
        });
      let rows = settings.reminderSteps.length
        ? await candidates(data.invoiceIds ?? null, false)
        : [];
      if (data.send && rows.length > 0) {
        // Sent: the requests first, then the invoices (lockInvoice); those
        // being paid right now are left for the next run.
        const locked = await this.deps.payments.lockRequestsInTx(
          tx,
          rows.flatMap((i) => i.paymentRequestId ?? []),
          { skipLocked: true },
        );
        rows = await candidates(
          rows
            .filter((i) => !i.paymentRequestId || locked.has(i.paymentRequestId))
            .map((i) => i.id),
          true,
        );
      }
      // Only what is left of the lines is reminded (a fee alone is not).
      const batch = rows
        .slice(0, FEE_REMINDER_BATCH_MAX)
        .filter((i) => i.totalMinor - i.creditedMinor - i.paidMinor > 0);
      const charged = await repo.feeCharged(
        tx,
        batch.map((i) => i.id),
      );
      const fee =
        settings.reminderFeeMinor !== null && settings.terms ? settings.reminderFeeMinor : 0;
      const items = batch.map((invoice) => ({
        invoice,
        step: invoice.reminderStep + 1,
        balanceMinor: invoice.totalMinor - invoice.creditedMinor - invoice.paidMinor,
        feeMinor: charged.has(invoice.id) || invoice.reminderFeeMinor > 0 ? 0 : fee,
        dueDate,
        reminderId: data.send ? uuidv7() : null,
      }));
      const view: ReminderRunView = {
        sent: data.send,
        currency: club.currency,
        items,
        more: rows.length > FEE_REMINDER_BATCH_MAX,
      };
      if (!data.send || items.length === 0) return view;
      const byPersonId = actorPersonId(context);
      await repo.insertReminders(
        tx,
        items.map((r) => ({
          id: r.reminderId!,
          invoiceId: r.invoice.id,
          step: r.step,
          sentOn: today,
          dueDate,
          balanceMinor: r.balanceMinor,
          feeMinor: r.feeMinor,
          byPersonId,
        })),
      );
      for (const r of items) {
        if (r.feeMinor === 0) continue;
        const after = { ...r.invoice, reminderFeeMinor: r.feeMinor };
        if (r.invoice.paymentRequestId) {
          await this.deps.payments.settleRequestInTx(
            tx,
            r.invoice.paymentRequestId,
            balanceOf(after),
          );
        }
        // Booked as a claim only when the invoice was (accrual); else when paid.
        if (r.invoice.voucherId && (await this.bookMethod(tx, r.invoice.currency, today))) {
          const voucherId = await this.post(tx, {
            source: "fee_reminder",
            sourceId: r.reminderId!,
            seriesCode: SERIES,
            date: today,
            text: `${r.invoice.number}`,
            counterpartPersonId: r.invoice.payerPersonId,
            lines: [
              { role: "receivables", amountMinor: r.feeMinor },
              this.reminderFeeLine(club.country, -r.feeMinor),
            ],
          });
          if (voucherId) await repo.setReminderVoucher(tx, r.reminderId!, voucherId);
        }
      }
      await audit.recordMany(
        tx,
        items.map((r) => ({
          action: "invoice.reminded" as const,
          resourceType: "fee_invoice",
          resourceId: r.invoice.id,
          changedFields:
            r.feeMinor > 0 ? ["reminder_step", "reminder_fee_minor"] : ["reminder_step"],
        })),
      );
      await outbox.publish(tx, "invoice.reminded", {
        clubId: context.clubId,
        reminderIds: items.map((r) => r.reminderId!),
      });
      return view;
    });
  }

  /** A short-lived link to the PDF of an invoice, a credit note or a reminder. */
  pdfLink(
    context: TenantContext,
    invoiceId: string,
    reminderId: string | null,
  ): Promise<{ url: string; expiresAt: string }> {
    return this.db.withTenant(context, async (tx) => {
      const invoice = await repo.invoice(tx, invoiceId);
      if (!invoice) throw new DomainError("not_found");
      let key = invoice.pdfObjectKey;
      let filename = `${invoice.number}.pdf`;
      if (reminderId) {
        const reminder = await repo.reminder(tx, invoiceId, reminderId);
        if (!reminder) throw new DomainError("not_found");
        key = reminder.pdfObjectKey;
        filename = `${invoice.number}-${reminder.step}.pdf`;
      }
      const storage = this.deps.storage;
      if (!key || !storage) throw new DomainError("pdf_unavailable");
      return {
        url: storage.presignDownload(key, { expiresSeconds: PDF_SECONDS, filename }),
        expiresAt: new Date(this.now().getTime() + PDF_SECONDS * 1000).toISOString(),
      };
    });
  }

  // --- Overviews ------------------------------------------------------------------------

  /** A group's participants and their training fee's state (no amounts). */
  groupFees(
    context: TenantContext,
    groupId: string,
  ): Promise<{ personId: string; state: "paid" | "open" | "overdue" | "none" }[]> {
    return this.db.withTenant(context, async (tx) => {
      // Off until the club turns the leaders' view on.
      if (!(await repo.settings(tx)).leaderView) throw new DomainError("fees_leader_view_off");
      const club = await repo.clubFacts(tx);
      const states = await repo.groupFeeStates(tx, groupId, localDate(this.now(), club.timeZone));
      return (await repo.groupParticipants(tx, groupId)).map((personId) => ({
        personId,
        state: states.get(personId) ?? "none",
      }));
    });
  }

  /**
   * The membership fee's state today for the register's "Betald" column
   * (decision 10: shown, not acted on). People without a membership
   * invoice for today are left out.
   */
  membershipFeeStates(
    context: TenantContext,
    personIds: readonly string[],
  ): Promise<Map<string, "paid" | "open" | "overdue">> {
    if (personIds.length === 0)
      return Promise.resolve(new Map<string, "paid" | "open" | "overdue">());
    return this.db.withTenant(context, (tx) => repo.membershipFeeStates(tx, personIds, this.now()));
  }

  summary(
    context: TenantContext,
    query: FeeSummaryQuery,
  ): Promise<Awaited<ReturnType<typeof repo.summary>> & { currency: string }> {
    const q = parseInput(FeeSummaryQuerySchema, query);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const s = await repo.summary(
        tx,
        q.from ?? null,
        q.to ?? null,
        localDate(this.now(), club.timeZone),
      );
      return { ...s, currency: s.currency ?? club.currency };
    });
  }

  // --- Internals ------------------------------------------------------------------------

  rulesOf(country: string): InvoicingRules {
    const rules = isSupportedCountry(country) ? getCountryPack(country).invoicing : undefined;
    if (!rules) throw new DomainError("fees_unavailable");
    return rules;
  }

  private vatCodeOf(country: string, code: string): string {
    const known = getCountryPack(country).accounting.vatCodes.find((v) => v.code === code);
    if (!known || known.kind === "input") throw new DomainError("vat_code_unknown");
    return code;
  }

  private vatRateOf(country: string, code: string): number {
    return getCountryPack(country).accounting.vatCodes.find((v) => v.code === code)?.rate ?? 0;
  }

  private vatRoleOf(country: string, code: string): PostingRole | null {
    const role = getCountryPack(country).accounting.vatCodes.find((v) => v.code === code)?.vatRole;
    return (role as PostingRole | undefined) ?? null;
  }

  private async checkTargets(tx: Tx, groupIds: readonly string[]): Promise<void> {
    const found = await repo.clubGroups(tx, groupIds);
    if (groupIds.some((id) => !found.has(id))) throw new DomainError("fee_plan_targets_invalid");
  }

  /**
   * Receivables against the fees' income and VAT, per account: sign 1 books
   * claims, -1 reverses them (a credit note).
   */
  private incomeLines(
    country: string,
    lines: readonly Pick<
      repo.NewLine,
      "planId" | "amountMinor" | "vatCode" | "vatMinor" | "groupId"
    >[],
    plans: ReadonlyMap<string, repo.PlanRow>,
    totalMinor: number,
    sign: 1 | -1,
    centres: ReadonlyMap<string, string | null>,
  ): PostingInput["lines"] {
    const credit = new Map<string, PostingInput["lines"][number]>();
    const add = (key: string, base: PostingInput["lines"][number], amount: number) => {
      const current = credit.get(key);
      credit.set(key, { ...base, amountMinor: (current?.amountMinor ?? 0) - sign * amount });
    };
    for (const l of lines) {
      const plan = l.planId ? plans.get(l.planId) : undefined;
      const income = plan?.accountNumber
        ? { accountNumber: plan.accountNumber }
        : { role: INCOME_ROLE[plan?.kind ?? "other"] };
      // The group's cost centre (ADR 0065 decision 10).
      const costCentreId = (l.groupId && centres.get(l.groupId)) || null;
      add(
        `${JSON.stringify(income)}|${l.vatCode}|${costCentreId ?? ""}`,
        { ...income, amountMinor: 0, vatCode: l.vatCode, costCentreId },
        l.amountMinor - l.vatMinor,
      );
      const vatRole = this.vatRoleOf(country, l.vatCode);
      if (vatRole && l.vatMinor !== 0) {
        add(`vat|${vatRole}`, { role: vatRole, amountMinor: 0, vatCode: l.vatCode }, l.vatMinor);
      }
    }
    return [{ role: "receivables", amountMinor: sign * totalMinor }, ...credit.values()];
  }

  /**
   * Cash method (or an invoice not posted): bank against the income of the
   * invoice's lines, and the part paying a reminder fee against its income.
   */
  private async cashLines(
    tx: Tx,
    country: string,
    invoice: repo.InvoiceRow,
    amountMinor: number,
    feeMinor = 0,
    money: PostingRole = "bank",
  ): Promise<PostingInput["lines"]> {
    const fee = feeMinor === 0 ? [] : [this.reminderFeeLine(country, -feeMinor)];
    if (amountMinor === feeMinor) return [{ role: money, amountMinor }, ...fee];
    const income = await this.linesIncome(tx, country, invoice, amountMinor - feeMinor);
    return [{ role: money, amountMinor }, ...income, ...fee];
  }

  /** A reminder fee's income line (credit negative), outside VAT. */
  private reminderFeeLine(country: string, amountMinor: number): PostingInput["lines"][number] {
    return {
      role: "other_income",
      amountMinor,
      vatCode: this.rulesOf(country).exemptVatCode,
    };
  }

  private async linesIncome(
    tx: Tx,
    country: string,
    invoice: repo.InvoiceRow,
    amountMinor: number,
  ): Promise<PostingInput["lines"]> {
    const lines = (await repo.linesOf(tx, invoice.id)).filter((l) => l.creditsLineId === null);
    const plans = new Map(
      (await repo.plans(tx, [...new Set(lines.flatMap((l) => l.planId ?? []))])).map((p) => [
        p.id,
        p,
      ]),
    );
    // The money is spread over the lines by their share of the invoice.
    const total = lines.reduce((s, l) => s + l.amountMinor, 0);
    let left = amountMinor;
    const parts = lines.map((l, i) => {
      const part =
        i === lines.length - 1 ? left : Math.round((amountMinor * l.amountMinor) / total);
      left -= part;
      return {
        ...l,
        amountMinor: part,
        vatMinor: Math.round((l.vatMinor * part) / (l.amountMinor || 1)),
      };
    });
    const centres = await this.centresOf(tx, parts);
    return this.incomeLines(country, parts, plans, amountMinor, 1, centres).slice(1);
  }

  /** The cost centres of the lines' groups (created on first use). */
  private async centresOf(
    tx: Tx,
    lines: readonly { groupId: string | null }[],
  ): Promise<Map<string, string | null>> {
    const centres = new Map<string, string | null>();
    for (const groupId of new Set(lines.flatMap((l) => l.groupId ?? []))) {
      centres.set(groupId, await this.deps.accounting.costCentreForGroupInTx(tx, groupId));
    }
    return centres;
  }

  private async bookMethod(
    tx: Tx,
    currency: string,
    date: string,
  ): Promise<"cash" | "accrual" | null> {
    const book = await this.deps.accounting.bookOnInTx(tx, date);
    return book && book.currency === currency ? book.method : null;
  }

  /** Posts under a savepoint: the books never stop an invoice or a payment. */
  private async post(tx: Tx, input: PostingInput): Promise<string | null> {
    try {
      return await savepoint(tx, () => this.deps.accounting.postInTx(tx, input));
    } catch (error) {
      if (!isDomainError(error)) throw error;
      this.deps.logger?.warn(
        { source: input.source, sourceId: input.sourceId, code: error.code },
        "fee not posted",
      );
      return null;
    }
  }
}

export interface InvoiceListItem {
  invoice: repo.InvoiceRow;
  clubName: string;
  personIds: string[];
  overdue: boolean;
}

export function isOverdue(invoice: repo.InvoiceRow, today: string): boolean {
  return (
    invoice.kind === "invoice" &&
    (invoice.status === "open" || invoice.status === "partly_paid") &&
    invoice.dueDate < today
  );
}

function candidate(
  m: repo.MemberCandidate,
  planId: string,
  period: { startsOn: string; endsOn: string },
): Omit<Candidate, "payerPersonId"> {
  return {
    personId: m.personId,
    planId,
    periodStart: period.startsOn,
    periodEnd: period.endsOn,
    joinedOn: m.joinedOn,
  };
}

function enginePlan(p: repo.PlanRow): EnginePlan {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    instalments: p.instalments,
    amountMinor: p.amountMinor,
    dueRule: p.dueRule,
    partYear: p.partYear,
    siblingDiscountPercent: p.siblingDiscountPercent,
    familyCapMinor: p.familyCapMinor,
  };
}

const namesOf = (plans: ReadonlyMap<string, repo.PlanRow>) =>
  new Map([...plans.values()].map((p) => [p.id, p.name]));
