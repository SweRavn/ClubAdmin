// SPDX-License-Identifier: AGPL-3.0-only
// Buying out volunteer duties (P3.9, ADR 0050 decision 9 as amended).
//
// - "Köp loss": the family buys out shares of a player's quota, or one of
//   the player's planned shifts. One P3.6 payment request (purpose
//   `duty_buyout`) and one buy-out (the duties module's row) in one
//   transaction. Until it is paid it counts as planned.
// - Paid through the request (the handler below, in the payment's own
//   transaction) or marked by a planner (cash, or straight to the bank).
//   A payment that arrives after a cancellation makes it paid: the family
//   gets what it paid for, or the money back by a refund.
// - The money is the club's income with the group's cost centre (role
//   `duty_buyouts`, series B; a till, series K), or the group's cash desk's when its quota
//   says so and it has an active desk.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { audit, type Database, outbox, savepoint, type TenantContext, type Tx } from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import {
  type AuditAction,
  type CreateDutyBuyoutInput,
  CreateDutyBuyoutSchema,
  type DutyBuyoutQuery,
  localDate,
  type MarkDutyBuyoutInput,
  MarkDutyBuyoutSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountingService } from "../accounting/index.ts";
import type { CashDesksService } from "../cash-desks/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { BuyoutRow, DutiesService } from "../duties/index.ts";
import type { FeesService } from "../fees/index.ts";
import type { PaymentsService } from "../payments/index.ts";

/** Voucher series: payments in, and the till's (P3.5 decision 7). */
const PAYMENT_SERIES = "B";
const CASH_SERIES = "K";
/** The request's and the voucher's text: accounting data in the club's language. */
const TEXT: Readonly<Record<string, string>> = {
  SE: "Friköp av arbetspass",
  NO: "Frikjøp av dugnad",
};
const DEFAULT_TEXT = "Volunteer duty bought out";

export interface DutyBuyoutsDeps {
  accounting: AccountingService;
  cashDesks: CashDesksService;
  clubs: ClubsService;
  duties: DutiesService;
  fees: FeesService;
  payments: PaymentsService;
  logger?: Pick<Logger, "warn">;
}

export class DutyBuyoutsService {
  private readonly db: Database;
  private readonly deps: DutyBuyoutsDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: DutyBuyoutsDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  /** The handler payments calls when a buy-out's request is paid or refunded. */
  registerWithPayments(): void {
    this.deps.payments.registerPurpose("duty_buyout", {
      paid: async (tx, request, payment) => {
        const buyout = await this.deps.duties.buyoutInTx(tx, request.resourceId, true);
        if (!buyout || buyout.status === "paid" || buyout.status === "refunded") return;
        const club = await this.deps.clubs.getClubInTx(tx, buyout.clubId);
        const paidOn = localDate(payment.paidAt, club.timeZone);
        await this.deps.duties.setBuyoutInTx(tx, buyout, "paid", paidOn);
        await this.takeMoney(tx, buyout, {
          paidOn,
          paymentId: payment.id,
          received: "bank",
          by: null,
        });
        await this.auditOf(tx, buyout.id, "duty.buyout.paid");
        await this.publish(tx, buyout, "paid", payment.paidByPersonId);
      },
      refunded: async (tx, request, refund) => {
        const buyout = await this.deps.duties.buyoutInTx(tx, request.resourceId, true);
        if (!buyout || (buyout.status !== "paid" && buyout.status !== "refunded")) return;
        const club = await this.deps.clubs.getClubInTx(tx, buyout.clubId);
        const date = localDate(refund.refundedAt, club.timeZone);
        if (buyout.status === "paid") {
          await this.deps.duties.setBuyoutInTx(tx, buyout, "refunded", buyout.paidOn);
          await this.auditOf(tx, buyout.id, "duty.buyout.refunded");
        }
        const deposited = await this.deps.cashDesks.refundBuyoutInTx(tx, buyout.id, {
          id: refund.id,
          paymentId: refund.paymentId,
          amountMinor: refund.amountMinor,
          date,
        });
        if (deposited || !buyout.voucherId) return;
        await this.post(tx, buyout, {
          source: "duty_buyout_refund",
          sourceId: refund.id,
          date,
          amountMinor: -refund.amountMinor,
          money: "bank",
        });
      },
    });
  }

  /** The family buys out: the buy-out and its payment request. */
  async buyOut(
    context: TenantContext,
    familyIds: ReadonlySet<string>,
    input: CreateDutyBuyoutInput,
  ): Promise<BuyoutRow> {
    const data = parseInput(CreateDutyBuyoutSchema, input);
    if (!familyIds.has(data.countsForPersonId)) throw new DomainError("duty_counts_for_invalid");
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const id = uuidv7();
      const requestId = uuidv7();
      const groupName = await this.deps.duties.groupNameInTx(tx, data.groupId);
      if (!groupName) throw new DomainError("not_found");
      const facts = await this.deps.fees.payerFactsInTx(tx, [data.countsForPersonId]);
      return this.once(tx, async () => {
        await this.deps.payments.openRequestsInTx(tx, "duty_buyout", [
          {
            id: requestId,
            clubId: context.clubId,
            resourceId: id,
            personId: data.countsForPersonId,
            payerPersonId: facts.chosen.get(data.countsForPersonId) ?? null,
            amountMinor: data.amountMinor,
            currency: club.currency,
            description: `${groupName}: ${textOf(club.country)}`.slice(0, 200),
            dueAt: null,
          },
        ]);
        const result = await this.deps.duties.insertBuyoutInTx(tx, {
          id,
          clubId: context.clubId,
          groupId: data.groupId,
          seasonId: data.seasonId,
          countsForPersonId: data.countsForPersonId,
          shares: data.shares ?? null,
          assignmentId: data.assignmentId ?? null,
          amountMinor: data.amountMinor,
          source: "payment",
          paymentRequestId: requestId,
          paidOn: null,
          idempotencyKey: data.idempotencyKey ?? null,
          by: me,
        });
        if (result.created) await this.auditOf(tx, id, "duty.buyout.requested");
        // A key of another player's buy-out in the group is not the caller's to read.
        else if (!familyIds.has(result.buyout.countsForPersonId))
          throw new DomainError("not_found");
        return result;
      });
    });
  }

  /** A planner marks shares (or a shift) bought out, paid outside the app. */
  async mark(
    context: TenantContext,
    groupId: string,
    input: MarkDutyBuyoutInput,
  ): Promise<BuyoutRow> {
    const data = parseInput(MarkDutyBuyoutSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      if (data.paidOn > localDate(this.now(), club.timeZone)) {
        throw new DomainError("invalid_input");
      }
      const { buyout, created } = await this.deps.duties.insertBuyoutInTx(tx, {
        id: uuidv7(),
        clubId: context.clubId,
        groupId,
        seasonId: data.seasonId,
        countsForPersonId: data.countsForPersonId,
        shares: data.shares ?? null,
        assignmentId: data.assignmentId ?? null,
        amountMinor: data.amountMinor,
        source: "manual",
        paymentRequestId: null,
        paidOn: data.paidOn,
        idempotencyKey: data.idempotencyKey ?? null,
        by: me,
      });
      if (!created) return buyout;
      await this.auditOf(tx, buyout.id, "duty.buyout.marked");
      await this.takeMoney(tx, buyout, {
        paidOn: data.paidOn,
        paymentId: null,
        received: data.received,
        by: me,
      });
      await this.publish(tx, buyout, "paid", me);
      return (await this.deps.duties.buyoutInTx(tx, buyout.id))!;
    });
  }

  /** Cancels an open buy-out, unless it is being paid right now. */
  async cancel(
    context: TenantContext,
    buyoutId: string,
    allowed: (buyout: BuyoutRow) => boolean,
  ): Promise<BuyoutRow> {
    return this.db.withTenant(context, async (tx) => {
      const seen = await this.deps.duties.buyoutInTx(tx, buyoutId);
      if (!seen || !allowed(seen)) throw new DomainError("not_found");
      // The request first, then the buy-out, as a payment takes them.
      if (seen.paymentRequestId) {
        await this.deps.payments.lockRequestsInTx(tx, [seen.paymentRequestId]);
      }
      const buyout = (await this.deps.duties.buyoutInTx(tx, buyoutId, true))!;
      if (buyout.status !== "open" || !buyout.paymentRequestId) {
        throw new DomainError("duty_buyout_closed");
      }
      if (!(await this.deps.payments.settleRequestInTx(tx, buyout.paymentRequestId, 0))) {
        throw new DomainError("duty_buyout_closed");
      }
      await this.deps.duties.setBuyoutInTx(tx, buyout, "cancelled", null);
      await this.auditOf(tx, buyout.id, "duty.buyout.cancelled");
      await this.publish(tx, buyout, "cancelled", context.personId ?? null);
      return (await this.deps.duties.buyoutInTx(tx, buyoutId))!;
    });
  }

  page(
    context: TenantContext,
    groupId: string,
    query: DutyBuyoutQuery,
  ): Promise<{ items: BuyoutRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await this.deps.duties.buyoutsInTx(
        tx,
        groupId,
        query.seasonId,
        query.cursor ?? null,
        query.limit + 1,
      );
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  // --- Internals ---------------------------------------------------------------------------------

  /**
   * The request is written before the buy-out that points at it: a retry
   * that finds the buy-out made before takes its own request back.
   */
  private async once(
    tx: Tx,
    work: () => Promise<{ buyout: BuyoutRow; created: boolean }>,
  ): Promise<BuyoutRow> {
    let before: BuyoutRow | null = null;
    try {
      return await savepoint(tx, async () => {
        const result = await work();
        if (result.created) return result.buyout;
        before = result.buyout;
        throw new MadeBefore();
      });
    } catch (error) {
      if (error instanceof MadeBefore && before) return before;
      throw error;
    }
  }

  /** In the group's desk when its quota says so and it has one, else the club's income. */
  private async takeMoney(
    tx: Tx,
    buyout: BuyoutRow,
    money: {
      paidOn: string;
      paymentId: string | null;
      received: "bank" | "cash";
      by: string | null;
    },
  ): Promise<void> {
    const club = await this.deps.clubs.getClubInTx(tx, buyout.clubId);
    const deposit = buyout.toCashDesk
      ? await this.deps.cashDesks.depositBuyoutInTx(tx, {
          buyoutId: buyout.id,
          groupId: buyout.groupId,
          personId: buyout.countsForPersonId,
          currency: buyout.currency,
          amountMinor: buyout.amountMinor,
          date: money.paidOn,
          text: textOf(club.country),
          paymentId: money.paymentId,
          atDesk: money.received === "cash",
          by: money.by,
        })
      : null;
    // Whose record the money ended in (the budget's outcome reads it).
    if (buyout.toCashDesk && !deposit) {
      await this.deps.duties.setBuyoutKeptByClubInTx(tx, buyout.id);
    }
    const voucherId = deposit
      ? deposit.voucherId
      : await this.post(tx, buyout, {
          source: "duty_buyout",
          sourceId: buyout.id,
          date: money.paidOn,
          amountMinor: buyout.amountMinor,
          money: money.received,
        });
    if (voucherId) await this.deps.duties.setBuyoutVoucherInTx(tx, buyout.id, voucherId);
  }

  /** The money against the income of buy-outs, on the group's cost centre; never stops a payment. */
  private async post(
    tx: Tx,
    buyout: BuyoutRow,
    posting: {
      source: string;
      sourceId: string;
      date: string;
      amountMinor: number;
      money: "bank" | "cash";
    },
  ): Promise<string | null> {
    const { accounting } = this.deps;
    const book = await accounting.bookOnInTx(tx, posting.date);
    if (book?.currency !== buyout.currency) return null;
    const club = await this.deps.clubs.getClubInTx(tx, buyout.clubId);
    const vatCode = isSupportedCountry(club.country)
      ? getCountryPack(club.country).invoicing?.exemptVatCode
      : undefined;
    try {
      return await savepoint(tx, async () =>
        accounting.postInTx(tx, {
          source: posting.source,
          sourceId: posting.sourceId,
          seriesCode: posting.money === "cash" ? CASH_SERIES : PAYMENT_SERIES,
          date: posting.date,
          text: textOf(club.country),
          counterpartPersonId: buyout.countsForPersonId,
          lines: [
            { role: posting.money, amountMinor: posting.amountMinor },
            {
              role: "duty_buyouts",
              amountMinor: -posting.amountMinor,
              ...(vatCode ? { vatCode } : {}),
              costCentreId: await accounting.costCentreForGroupInTx(tx, buyout.groupId),
            },
          ],
        }),
      );
    } catch (error) {
      if (!isDomainError(error)) throw error;
      this.deps.logger?.warn(
        { source: posting.source, sourceId: posting.sourceId, code: error.code },
        "duty buy-out not posted",
      );
      return null;
    }
  }

  private auditOf(tx: Tx, buyoutId: string, action: AuditAction): Promise<void> {
    return audit.record(tx, {
      action,
      resourceType: "duty_buyout",
      resourceId: buyoutId,
      changedFields: ["status", "amount_minor"],
    });
  }

  private publish(
    tx: Tx,
    buyout: BuyoutRow,
    kind: "paid" | "cancelled",
    byPersonId: string | null,
  ): Promise<unknown> {
    return outbox.publish(tx, "duty.buyout", {
      clubId: buyout.clubId,
      buyoutId: buyout.id,
      kind,
      byPersonId,
    });
  }
}

class MadeBefore extends Error {}

const textOf = (country: string): string => TEXT[country] ?? DEFAULT_TEXT;
