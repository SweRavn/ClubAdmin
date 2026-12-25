// SPDX-License-Identifier: AGPL-3.0-only
// Payments (P3.6, ADR 0064): clubs charging with their own agreement through
// a payment plugin (Swish; the fake provider outside production), so the
// money never passes Laganda.
// - A confirmed event place with a fee gets a request in the registration's
//   transaction (the events module's fee handler); a place that ends
//   cancels the open request; a changed fee updates open requests without
//   an attempt under way; a removed fee or a cancelled event cancels them.
//   Paid requests never change: refunds are the treasurer's.
// - A payment is an attempt: at most one pending per request (a unique
//   index refuses a double click); the provider is called outside any
//   transaction; its answer is applied to the locked row, once. The host
//   never trusts a callback's body: a callback only makes the host ask the
//   provider, and a paid amount other than the request's is never booked.
// - Only a certain answer ends an attempt or a refund (FIN-001): the
//   provider's, or the certainty that the call never left this server, or
//   that the provider does not have it after a sensible time. Until then it
//   stays pending under its first reference, blocks a new attempt (a refund
//   counts as given back) and is asked about again, ever more seldom. After
//   PAYMENT_ATTENTION_MINUTES the treasurers are told, and one of them may
//   end it by hand after looking in the club's Swish.
// - Paid: a gapless receipt number per club, the request paid, the posting
//   (series B: bank against event fees, or receivables with the accrual
//   method), a notice with the receipt. Refunds post the reverse.
// - The books are optional: without them, or in another currency than the
//   book currency (no conversion yet), nothing is posted and nothing fails.

import { createHash, randomBytes } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type Payments,
  type PaymentState,
  PaymentStateSchema,
  type PluginContext,
  type RefundState,
  RefundStateSchema,
} from "@laganda/plugin-api";
import type { Logger } from "@laganda/server-kit";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type ClubPaymentsQuery,
  ClubPaymentsQuerySchema,
  localDate,
  type MemberPaymentMethod,
  type MyPaymentsQuery,
  PAYMENT_ATTENTION_MINUTES,
  PAYMENT_PENDING_MAX_MINUTES,
  type PaymentPurpose,
  type PaymentReceiptLink,
  type PaymentReceiptQuery,
  type PostingRole,
  REFUND_UNKNOWN_MINUTES,
  type RefundPaymentInput,
  RefundPaymentSchema,
  type SettlePaymentInput,
  SettlePaymentSchema,
  type SettleRefundInput,
  SettleRefundSchema,
  type StartPaymentInput,
  StartPaymentSchema,
  swishPhone,
  uuidv7,
  type z,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountingService, PostingInput } from "../accounting/index.ts";
import type {
  EventFeeHandler,
  EventRow,
  RegistrationFee,
  RegistrationRow,
} from "../events/index.ts";
import type { PluginCaller, PluginRegistry, PluginsService } from "../plugins/index.ts";
import * as repo from "./payments.repository.ts";

const PURPOSE = "event_registration";
/** The voucher series of payments (P3.5 decision 7). */
const SERIES = "B";
const PER_RUN = 200;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Codes of attempts and refunds ended without the provider's word: it may still say more. */
const NOT_RECEIVED = "payment.not_received";
const SETTLED_UNPAID = "payment.settled_unpaid";
const ENDED_BY_HOST: ReadonlySet<string | null> = new Set([NOT_RECEIVED, SETTLED_UNPAID]);
/** Why one still waits: no answer, or another amount than asked was paid. */
const NO_ANSWER = "payment.no_answer";
const AMOUNT_MISMATCH = "payment.amount_mismatch";
/** Money the provider reports for one that was ended, and that cannot be booked by itself. */
const PAID_LATE = "payment.paid_late";
/** How long one that the host ended is still asked about. */
const LATE_ANSWER_MS = 30 * DAY;

/**
 * When to ask the provider again (the job runs every minute): often while a
 * payer waits, then ever more seldom, never not at all while it is pending.
 */
export function nextCheckAt(createdAt: Date, now: Date): Date {
  const age = now.getTime() - createdAt.getTime();
  const wait =
    age < PAYMENT_PENDING_MAX_MINUTES * MINUTE
      ? 20_000
      : age < 60 * MINUTE
        ? 2 * MINUTE
        : age < DAY
          ? 15 * MINUTE
          : age < 14 * DAY
            ? 60 * MINUTE
            : DAY;
  return new Date(now.getTime() + wait);
}

/** Something the provider may still say something about. */
interface Awaited {
  status: string;
  errorCode: string | null;
  createdAt: Date;
  acknowledgedAt: Date | null;
}
const endedByHost = (x: Awaited) =>
  (x.status === "error" || x.status === "failed") && ENDED_BY_HOST.has(x.errorCode);
const awaiting = (x: Awaited) => x.status === "pending" || endedByHost(x);

/** The provider's answer, or null when it could not be asked, and since when the settings are the same. */
type Answer<T> = { state: T | null; configuredAt: Date | null };

export type PaymentCaller = PluginCaller;

/** Whether a treasurer should look at an attempt or a refund. */
export const needsAttention = (x: {
  status: string;
  errorCode: string | null;
  attentionAt: Date | null;
}): boolean => x.attentionAt !== null && (x.status === "pending" || x.errorCode === PAID_LATE);

/**
 * Another module's requests (P3.7 invoices): it posts and records the money
 * itself, in the payment's transaction; payments then posts nothing.
 */
export interface PaymentPurposeHandler {
  /**
   * Before a refund is asked for: throws a DomainError when the purpose
   * says the money cannot go back (a credit already spent, P3.9).
   */
  refunding?(tx: Tx, request: repo.RequestRow, refund: { amountMinor: number }): Promise<void>;
  paid(
    tx: Tx,
    request: repo.RequestRow,
    payment: { id: string; amountMinor: number; paidAt: Date; paidByPersonId: string | null },
  ): Promise<void>;
  refunded(
    tx: Tx,
    request: repo.RequestRow,
    refund: { id: string; paymentId: string; amountMinor: number; refundedAt: Date },
  ): Promise<void>;
}

/** A request of another module's purpose. */
export interface PurposeRequestInput {
  id: string;
  clubId: string;
  resourceId: string;
  personId: string;
  payerPersonId: string | null;
  amountMinor: number;
  currency: string;
  description: string;
  dueAt: Date | null;
}

export interface PaymentsDeps {
  plugins: PluginsService;
  registry: PluginRegistry;
  accounting: AccountingService;
  /** The API's public URL: the provider's callbacks go to …/api/v1/payments/callbacks/{token}. */
  publicApiUrl: string;
  /** Where the worker stores the receipts' PDFs (P3.9); without it there is no link. */
  storage?: ObjectStorage | null;
  logger?: Pick<Logger, "warn" | "info">;
}

/** What the request's page shows (people mapped by the controller). */
export interface RequestView {
  request: repo.RequestRow;
  club: { name: string; organisationNumber: string | null };
  payment: (repo.PaymentRow & { refundedMinor: number }) | null;
  /** The paid attempt's receipt is rendered. */
  receiptPdf: boolean;
}

export interface ClubPaymentView extends repo.ClubPaymentRow {
  refunds: repo.RefundRow[];
  refundedMinor: number;
}

/** How long a receipt's link works. */
const RECEIPT_SECONDS = 300;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export class PaymentsService {
  private readonly db: Database;
  private readonly deps: PaymentsDeps;
  private readonly now: () => Date;
  private readonly purposes = new Map<PaymentPurpose, PaymentPurposeHandler>();

  constructor(db: Database, deps: PaymentsDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  // --- Other modules' requests (P3.7 invoices) ---------------------------------------------

  /** The module that posts and records the money of a purpose's requests. */
  registerPurpose(
    purpose: Exclude<PaymentPurpose, "event_registration">,
    handler: PaymentPurposeHandler,
  ): void {
    this.purposes.set(purpose, handler);
  }

  /** Opens requests of a purpose in the caller's transaction (one statement). */
  async openRequestsInTx(
    tx: Tx,
    purpose: Exclude<PaymentPurpose, "event_registration">,
    rows: readonly PurposeRequestInput[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await repo.insertRequests(tx, purpose, rows);
    await audit.recordMany(
      tx,
      rows.map((r) => ({
        action: "payment.requested" as const,
        resourceType: "payment_request",
        resourceId: r.id,
        changedFields: ["amount_minor", "status"],
      })),
    );
  }

  /**
   * Locks a purpose's requests before the module locks its own rows of them
   * (P3.16): a payment being applied holds its request and then calls the
   * purpose's handler, so taking them in the other order deadlocks. With
   * `skipLocked`, requests locked by others are left out (a batch picks
   * them up next time). Returns the IDs locked.
   */
  async lockRequestsInTx(
    tx: Tx,
    requestIds: readonly string[],
    options: { skipLocked?: boolean } = {},
  ): Promise<Set<string>> {
    return new Set(await repo.lockRequests(tx, requestIds, options.skipLocked ?? false));
  }

  /**
   * Sets what is left to pay on an open request of a purpose, or cancels it
   * when nothing is left. An attempt under way keeps its amount (the
   * provider has it): false, and the caller records what it pays.
   */
  async settleRequestInTx(tx: Tx, requestId: string, amountMinor: number): Promise<boolean> {
    const r = await repo.request(tx, requestId, true);
    if (!r || r.status !== "open") return true;
    if (await repo.pendingOfRequest(tx, r.id)) return false;
    if (amountMinor <= 0) await this.cancelRequest(tx, r);
    else if (amountMinor !== r.amountMinor) await this.changeAmount(tx, r, amountMinor);
    return true;
  }

  // --- Event fees (the events module's handler) -----------------------------------------

  /** The handler the events module calls in its own transactions. */
  eventFees(): EventFeeHandler {
    return {
      placeChanged: (tx, event, registration) => this.placeChanged(tx, event, registration),
      feeChanged: (tx, event, before, confirmed) => this.feeChanged(tx, event, before, confirmed),
      feesOf: (tx, registrationIds) => this.feesOf(tx, registrationIds),
    };
  }

  private async placeChanged(tx: Tx, event: EventRow, r: RegistrationRow): Promise<void> {
    const live = await repo.liveRequestOf(tx, PURPOSE, r.id);
    if (r.status === "confirmed") {
      if (live || !feeOf(event)) return;
      await this.createRequest(tx, event, r);
    } else if (live?.status === "open") {
      await this.cancelRequest(tx, live);
    }
  }

  private async feeChanged(
    tx: Tx,
    event: EventRow,
    _before: { priceMinor: number | null; currency: string | null },
    confirmed: readonly RegistrationRow[],
  ): Promise<void> {
    const fee = feeOf(event);
    const open = await repo.openRequestsOfEvent(tx, event.id);
    // An attempt under way keeps its amount; the provider has it.
    for (const r of open.filter((o) => !o.pending)) {
      if (!fee) await this.cancelRequest(tx, r);
      else if (r.amountMinor !== fee.amountMinor) await this.changeAmount(tx, r, fee.amountMinor);
    }
    if (!fee || confirmed.length === 0) return;
    const latest = new Map(
      (
        await repo.latestOfResources(
          tx,
          confirmed.map((c) => c.id),
        )
      ).map((r) => [r.resourceId, r]),
    );
    for (const c of confirmed) {
      const r = latest.get(c.id);
      if (!r || r.status === "cancelled" || r.status === "refunded") {
        await this.createRequest(tx, event, c);
      }
    }
  }

  private async feesOf(
    tx: Tx,
    registrationIds: readonly string[],
  ): Promise<Map<string, RegistrationFee>> {
    const rows = await repo.latestOfResources(tx, registrationIds);
    return new Map(
      rows.map((r) => [
        r.resourceId,
        {
          requestId: r.id,
          status: r.status,
          pending: r.pending,
          amountMinor: r.amountMinor,
          currency: r.currency,
          personId: r.personId,
          payerPersonId: r.payerPersonId,
        },
      ]),
    );
  }

  private async createRequest(tx: Tx, event: EventRow, r: RegistrationRow): Promise<void> {
    const fee = feeOf(event);
    if (!fee) return;
    const request = await repo.insertRequest(tx, {
      id: uuidv7(),
      clubId: r.clubId,
      purpose: PURPOSE,
      resourceId: r.id,
      eventId: event.id,
      personId: r.personId,
      // A guardian who signed up their ward pays; the person themself otherwise.
      payerPersonId: r.registeredByPersonId === r.personId ? null : r.registeredByPersonId,
      amountMinor: fee.amountMinor,
      currency: fee.currency,
      description: event.title.slice(0, 200),
      dueAt: event.startsAt,
    });
    await audit.record(tx, {
      action: "payment.requested",
      resourceType: "payment_request",
      resourceId: request.id,
      changedFields: ["amount_minor", "status"],
    });
    // The accrual method books the claim now; cash books the money when paid.
    if ((await this.bookMethod(tx, request.currency)) === "accrual") {
      const voucherId = await this.post(tx, {
        source: "payment_request",
        sourceId: request.id,
        seriesCode: SERIES,
        date: await this.today(tx),
        text: request.description,
        counterpartPersonId: request.personId,
        lines: lines(["receivables", request.amountMinor], ["event_fees", -request.amountMinor]),
      });
      if (voucherId) await repo.updateRequest(tx, request.id, { voucherId });
    }
  }

  private async cancelRequest(tx: Tx, r: repo.RequestRow): Promise<void> {
    await repo.updateRequest(tx, r.id, { status: "cancelled", cancelledAt: this.now() });
    await audit.record(tx, {
      action: "payment_request.cancelled",
      resourceType: "payment_request",
      resourceId: r.id,
      changedFields: ["status"],
    });
    if (r.voucherId) {
      await this.post(tx, {
        source: "payment_request.cancel",
        sourceId: r.id,
        seriesCode: SERIES,
        date: await this.today(tx),
        text: r.description,
        counterpartPersonId: r.personId,
        lines: lines(["receivables", -r.amountMinor], ["event_fees", r.amountMinor]),
      });
    }
  }

  private async changeAmount(tx: Tx, r: repo.RequestRow, amountMinor: number): Promise<void> {
    await repo.updateRequest(tx, r.id, { amountMinor });
    await audit.record(tx, {
      action: "payment_request.changed",
      resourceType: "payment_request",
      resourceId: r.id,
      changedFields: ["amount_minor"],
    });
    if (r.voucherId) {
      const diff = amountMinor - r.amountMinor;
      await this.post(tx, {
        source: "payment_request.change",
        sourceId: uuidv7(),
        seriesCode: SERIES,
        date: await this.today(tx),
        text: r.description,
        counterpartPersonId: r.personId,
        lines: lines(["receivables", diff], ["event_fees", -diff]),
      });
    }
  }

  // --- Paying ---------------------------------------------------------------------------

  /** The methods the club offers now (its enabled payment plugins). */
  async methods(context: TenantContext): Promise<MemberPaymentMethod[]> {
    const ids = await this.deps.plugins.enabledPluginIds(context);
    return ids.flatMap((id) => {
      const method = this.deps.registry.get(id)?.payments?.method;
      return method ? [method] : [];
    });
  }

  /**
   * Starts an attempt: the row first (one pending per request), then the
   * provider outside the transaction, then its answer. When the call cannot
   * have left this server the attempt has failed (503). Without an answer
   * otherwise it stays pending: the provider may have it.
   */
  async start(
    context: TenantContext,
    requestId: string,
    input: StartPaymentInput,
  ): Promise<RequestView> {
    const data = parseInput(StartPaymentSchema, input);
    const pluginId = await this.pluginFor(context, data.method);
    const plugin = this.deps.registry.get(pluginId)!;
    const token = randomBytes(32).toString("base64url");
    const paymentId = uuidv7();
    const providerReference = plugin.payments!.reference(paymentId);
    const request = await this.db.withTenant(context, async (tx) => {
      const r = await repo.request(tx, requestId, true);
      if (!r) throw new DomainError("not_found");
      if (r.status !== "open") throw new DomainError("payment_request_not_open");
      if (await repo.pendingOfRequest(tx, r.id)) throw new DomainError("payment_pending");
      await repo.insertPayment(tx, {
        id: paymentId,
        clubId: context.clubId,
        requestId: r.id,
        provider: pluginId,
        method: data.method,
        providerReference,
        amountMinor: r.amountMinor,
        currency: r.currency,
        callbackTokenHash: sha256(token),
        nextCheckAt: nextCheckAt(this.now(), this.now()),
        startedByPersonId: context.personId ?? null,
      });
      await audit.record(tx, {
        action: "payment.started",
        resourceType: "payment",
        resourceId: paymentId,
        changedFields: ["method", "status"],
      });
      return r;
    });
    const phone =
      data.payerPhone && plugin.manifest.data.includes("payerPhone")
        ? swishPhone(data.payerPhone)
        : null;
    const result = await this.call(context, pluginId, PaymentStateSchema, (p, ctx) =>
      p.start(ctx, {
        paymentId,
        amountMinor: request.amountMinor,
        currency: request.currency,
        message: request.description.slice(0, 50),
        callbackUrl: this.callbackUrl(token),
        payerPhone: phone,
      }),
    );
    const view = await this.db.withTenant(context, async (tx) => {
      const payment = (await repo.payment(tx, paymentId, true))!;
      if (payment.status === "pending") {
        if (result.sent || result.state) await this.apply(tx, payment, result);
        else await this.fail(tx, payment, "payment.provider_unavailable");
      }
      return this.requestViewInTx(tx, requestId);
    });
    if (result.refused) throw result.refused;
    if (!result.state && !result.sent) throw new DomainError("payment_provider_unavailable");
    return view;
  }

  /**
   * Asks the provider about an attempt now (the payer's "check", a callback,
   * the job): a pending one, or one ended without the provider's word.
   */
  async refresh(caller: PaymentCaller, paymentId: string): Promise<void> {
    const current = await this.inClub(caller, (tx) => repo.payment(tx, paymentId));
    if (!current) throw new DomainError("not_found");
    if (!awaiting(current)) {
      if (current.nextCheckAt) {
        await this.inClub(caller, async (tx) => {
          const p = await repo.payment(tx, paymentId, true);
          if (p && !awaiting(p)) await repo.updatePayment(tx, p.id, { nextCheckAt: null });
        });
      }
      return;
    }
    let answer = await this.ask(caller, current, PaymentStateSchema, (p, ctx, reference) =>
      p.status(ctx, reference),
    );
    // Given up, but still open at the provider: cancelled there where it can
    // be. Only the provider's answer to that ends it.
    if (
      answer.state?.status === "pending" &&
      (endedByHost(current) || this.olderThan(current, PAYMENT_PENDING_MAX_MINUTES)) &&
      this.deps.registry.get(current.provider)?.payments?.cancel
    ) {
      const cancelled = await this.ask(caller, current, PaymentStateSchema, (p, ctx, reference) =>
        p.cancel!(ctx, reference),
      );
      if (cancelled.state && cancelled.state.status !== "unknown") answer = cancelled;
    }
    await this.inClub(caller, async (tx) => {
      const p = await repo.payment(tx, paymentId, true);
      if (p?.status === "pending") await this.apply(tx, p, answer);
      else if (p && endedByHost(p)) await this.applyLate(tx, p, answer.state);
    });
  }

  /**
   * The payer (or the treasurer) asks to check now: the provider, about the
   * refunds of a paid one too, then the request's view.
   */
  async refreshForPayer(context: TenantContext, paymentId: string): Promise<RequestView> {
    await this.refresh(context, paymentId);
    const read = () =>
      this.db.withTenant(context, async (tx) => {
        const p = await repo.payment(tx, paymentId);
        if (!p) throw new DomainError("not_found");
        const refunds =
          p.status === "paid" ? ((await repo.refundsOf(tx, [p.id])).get(p.id) ?? []) : [];
        return {
          waiting: refunds.filter(awaiting),
          view: await this.requestViewInTx(tx, p.requestId),
        };
      });
    const { waiting, view } = await read();
    if (waiting.length === 0) return view;
    for (const f of waiting) await this.refreshRefund(context, f.id);
    return (await read()).view;
  }

  /** A provider's callback: a hint to ask the provider (an unknown token does nothing). */
  async callback(token: string): Promise<void> {
    if (token.length < 20 || token.length > 100) return;
    const hash = sha256(token);
    const found = await this.db.withSystem("payments:callback", {}, async (tx) => {
      const payment = await repo.paymentByTokenHash(tx, hash);
      return { payment, refund: payment ? null : await repo.refundByTokenHash(tx, hash) };
    });
    const caller = (clubId: string) => ({ system: "payments:callback", clubId });
    if (found.payment) await this.refresh(caller(found.payment.clubId), found.payment.id);
    else if (found.refund) await this.refreshRefund(caller(found.refund.clubId), found.refund.id);
  }

  /** The job (every minute): the attempts and refunds whose time it is, asked about again. */
  async refreshDue(): Promise<number> {
    const now = this.now();
    const due = await this.db.withSystem("payments:refresh", {}, async (tx) => ({
      payments: await repo.duePayments(tx, now, PER_RUN),
      refunds: await repo.dueRefunds(tx, now, PER_RUN),
    }));
    for (const p of due.payments) {
      try {
        await this.refresh({ system: "payments:refresh", clubId: p.clubId }, p.id);
      } catch (error) {
        this.deps.logger?.warn(
          { paymentId: p.id, clubId: p.clubId, error },
          "payment refresh failed",
        );
      }
    }
    for (const f of due.refunds) {
      try {
        await this.refreshRefund({ system: "payments:refresh", clubId: f.clubId }, f.id);
      } catch (error) {
        this.deps.logger?.warn(
          { refundId: f.id, clubId: f.clubId, error },
          "refund refresh failed",
        );
      }
    }
    return due.payments.length + due.refunds.length;
  }

  // --- Refunds --------------------------------------------------------------------------

  /**
   * Gives back all or part of a paid payment (the treasurer, with a second
   * factor). Without an answer it stays pending and counts as given back,
   * so trying again cannot pay twice.
   */
  async refund(
    context: TenantContext,
    paymentId: string,
    input: RefundPaymentInput,
  ): Promise<ClubPaymentView> {
    const data = parseInput(RefundPaymentSchema, input);
    const refundId = uuidv7();
    const token = randomBytes(32).toString("base64url");
    const payment = await this.db.withTenant(context, async (tx) => {
      const p = await repo.payment(tx, paymentId, true);
      if (!p) throw new DomainError("not_found");
      if (p.status !== "paid" || !p.providerReference || !p.paymentReference) {
        throw new DomainError("payment_not_paid");
      }
      const plugin = this.deps.registry.get(p.provider)?.payments;
      if (!plugin) throw new DomainError("payment_method_unavailable");
      const refunded = (await repo.refundedSums(tx, [p.id])).get(p.id) ?? 0;
      if (refunded + data.amountMinor > p.amountMinor) throw new DomainError("refund_too_large");
      const request = await repo.request(tx, p.requestId);
      if (request) {
        await this.purposes.get(request.purpose)?.refunding?.(tx, request, {
          amountMinor: data.amountMinor,
        });
      }
      await repo.insertRefund(tx, {
        id: refundId,
        clubId: context.clubId,
        paymentId: p.id,
        providerReference: plugin.reference(refundId),
        callbackTokenHash: sha256(token),
        nextCheckAt: nextCheckAt(this.now(), this.now()),
        amountMinor: data.amountMinor,
        reason: data.reason,
        byPersonId: actorPersonId(context),
      });
      return p;
    });
    const result = await this.call(context, payment.provider, RefundStateSchema, (p, ctx) =>
      p.refund(ctx, {
        refundId,
        paymentReference: payment.paymentReference!,
        providerReference: payment.providerReference!,
        amountMinor: data.amountMinor,
        currency: payment.currency,
        message: "Återbetalning",
        callbackUrl: this.callbackUrl(token),
      }),
    );
    const view = await this.db.withTenant(context, async (tx) => {
      const f = (await repo.refund(tx, refundId, true))!;
      if (f.status === "pending") {
        if (result.sent || result.state) await this.applyRefund(tx, f, result);
        else await this.failRefund(tx, f, "payment.provider_unavailable");
      }
      return this.clubPaymentInTx(tx, paymentId);
    });
    if (result.refused) throw result.refused;
    if (!result.state && !result.sent) throw new DomainError("payment_provider_unavailable");
    return view;
  }

  private async refreshRefund(caller: PaymentCaller, refundId: string): Promise<void> {
    const current = await this.inClub(caller, async (tx) => {
      const f = await repo.refund(tx, refundId);
      const p = f ? await repo.payment(tx, f.paymentId) : null;
      return f && p ? { ...f, provider: p.provider } : null;
    });
    if (!current) return;
    const answer = awaiting(current)
      ? await this.ask(caller, current, RefundStateSchema, (p, ctx, reference) =>
          p.refundStatus(ctx, reference),
        )
      : null;
    await this.inClub(caller, async (tx) => {
      const f = await repo.refund(tx, refundId, true);
      if (!f) return;
      if (!awaiting(f)) {
        if (f.nextCheckAt) await repo.updateRefund(tx, f.id, { nextCheckAt: null });
      } else if (answer && f.status === "pending") await this.applyRefund(tx, f, answer);
      else if (answer) await this.applyLateRefund(tx, f, answer.state);
    });
  }

  /** Applies the provider's answer, or that there was none, to a locked pending refund. */
  private async applyRefund(tx: Tx, f: repo.RefundRow, answer: Answer<RefundState>) {
    const { state } = answer;
    if (state?.status === "refunded") return this.refunded(tx, f, state.reference);
    if (state?.status === "failed") {
      return this.failRefund(tx, f, state.errorCode ?? "payment.refund_failed");
    }
    if (state?.status === "unknown" && this.neverArrived(f, answer, REFUND_UNKNOWN_MINUTES)) {
      return this.failRefund(tx, f, NOT_RECEIVED);
    }
    const known = state?.status === "pending";
    await repo.updateRefund(tx, f.id, {
      ...(known ? { providerReference: state.reference } : {}),
      acknowledgedAt: f.acknowledgedAt ?? (known ? this.now() : null),
      errorCode: known ? state.errorCode : NO_ANSWER,
      nextCheckAt: nextCheckAt(f.createdAt, this.now()),
      ...(await this.attention(tx, f.clubId, f, { paymentId: f.paymentId, refundId: f.id })),
    });
  }

  /** What the provider says about a refund that was ended without its word. */
  private async applyLateRefund(tx: Tx, f: repo.RefundRow, state: RefundState | null) {
    if (state?.status === "refunded" || state?.status === "pending") {
      const payment = (await repo.payment(tx, f.paymentId, true))!;
      const others = (await repo.refundedSums(tx, [payment.id])).get(payment.id) ?? 0;
      if (others + f.amountMinor > payment.amountMinor) {
        // Given back twice: for a person to sort out.
        await repo.updateRefund(tx, f.id, {
          errorCode: PAID_LATE,
          nextCheckAt: null,
          ...(await this.attention(
            tx,
            f.clubId,
            f,
            { paymentId: f.paymentId, refundId: f.id },
            true,
          )),
        });
      } else if (state.status === "refunded") await this.refunded(tx, f, state.reference);
      else {
        await repo.updateRefund(tx, f.id, {
          status: "pending",
          acknowledgedAt: this.now(),
          errorCode: state.errorCode,
          nextCheckAt: nextCheckAt(f.createdAt, this.now()),
        });
      }
      return;
    }
    await repo.updateRefund(tx, f.id, {
      nextCheckAt: state?.status === "failed" ? null : this.lateCheckAt(f),
    });
  }

  private async failRefund(tx: Tx, f: repo.RefundRow, errorCode: string): Promise<void> {
    await repo.updateRefund(tx, f.id, {
      status: "failed",
      errorCode,
      nextCheckAt: ENDED_BY_HOST.has(errorCode) ? this.lateCheckAt(f) : null,
    });
    await audit.record(tx, {
      action: "payment.refund_failed",
      resourceType: "payment",
      resourceId: f.paymentId,
      changedFields: ["refund"],
    });
  }

  /** Books a refund, once: the row is locked and is not `refunded` yet. */
  private async refunded(tx: Tx, f: repo.RefundRow, providerReference: string): Promise<void> {
    const payment = (await repo.payment(tx, f.paymentId, true))!;
    const request = (await repo.request(tx, payment.requestId, true))!;
    const handler = this.purposes.get(request.purpose);
    const voucherId =
      !handler && (await this.bookMethod(tx, payment.currency))
        ? await this.post(tx, {
            source: "payment_refund",
            sourceId: f.id,
            seriesCode: SERIES,
            date: await this.today(tx),
            text: request.description,
            counterpartPersonId: payment.paidByPersonId ?? request.personId,
            lines: lines(["event_fees", f.amountMinor], ["bank", -f.amountMinor]),
          })
        : null;
    const refundedAt = this.now();
    await repo.updateRefund(tx, f.id, {
      status: "refunded",
      providerReference,
      refundedAt,
      voucherId,
      errorCode: null,
      nextCheckAt: null,
    });
    await handler?.refunded(tx, request, {
      id: f.id,
      paymentId: payment.id,
      amountMinor: f.amountMinor,
      refundedAt,
    });
    const refunded = (await repo.refundedSums(tx, [payment.id])).get(payment.id) ?? 0;
    if (refunded >= payment.amountMinor && request.status === "paid") {
      await repo.updateRequest(tx, request.id, { status: "refunded" });
    }
    await audit.record(tx, {
      action: "payment.refunded",
      resourceType: "payment",
      resourceId: payment.id,
      changedFields: ["refund"],
    });
    await outbox.publish(tx, "payment.refunded", {
      clubId: payment.clubId,
      paymentId: payment.id,
      refundId: f.id,
    });
  }

  // --- Ended by a treasurer ---------------------------------------------------------------

  /**
   * A treasurer says how a payment without an answer ended, after looking
   * in the club's Swish or bank account. The provider is asked once more
   * first, and its answer goes before the treasurer's. One whose money came
   * after it was ended is only marked as looked at.
   */
  async settlePayment(
    context: TenantContext,
    paymentId: string,
    input: SettlePaymentInput,
  ): Promise<ClubPaymentView> {
    const data = parseInput(SettlePaymentSchema, input);
    await this.refresh(context, paymentId);
    return this.db.withTenant(context, async (tx) => {
      const p = await repo.payment(tx, paymentId, true);
      if (!p) throw new DomainError("not_found");
      if (p.status === "pending") {
        if (!p.attentionAt) throw new DomainError("payment_answer_expected");
        await audit.record(tx, {
          action: "payment.settled",
          resourceType: "payment",
          resourceId: p.id,
          changedFields: ["status"],
        });
        if (data.outcome === "paid") {
          const reference = data.paymentReference ?? p.paymentReference ?? p.providerReference;
          await this.paid(tx, p, reference ?? p.id);
        } else {
          // The provider's word about another amount is known: nothing more to ask.
          await this.fail(
            tx,
            p,
            p.errorCode === AMOUNT_MISMATCH ? AMOUNT_MISMATCH : SETTLED_UNPAID,
          );
        }
      } else if (needsAttention(p)) {
        await audit.record(tx, {
          action: "payment.settled",
          resourceType: "payment",
          resourceId: p.id,
          changedFields: ["attention"],
        });
        await repo.updatePayment(tx, p.id, { attentionAt: null });
      }
      return this.clubPaymentInTx(tx, paymentId);
    });
  }

  /** The same for a refund. */
  async settleRefund(
    context: TenantContext,
    paymentId: string,
    refundId: string,
    input: SettleRefundInput,
  ): Promise<ClubPaymentView> {
    const data = parseInput(SettleRefundSchema, input);
    const refundOf = async (tx: Tx, lock: boolean) => {
      const f = await repo.refund(tx, refundId, lock);
      if (f?.paymentId !== paymentId) throw new DomainError("not_found");
      return f;
    };
    await this.db.withTenant(context, (tx) => refundOf(tx, false));
    await this.refreshRefund(context, refundId);
    return this.db.withTenant(context, async (tx) => {
      const f = await refundOf(tx, true);
      if (f.status === "pending") {
        if (!f.attentionAt) throw new DomainError("payment_answer_expected");
        await audit.record(tx, {
          action: "payment.settled",
          resourceType: "payment",
          resourceId: paymentId,
          changedFields: ["refund"],
        });
        if (data.outcome === "refunded") {
          await this.refunded(tx, f, f.providerReference ?? f.id);
        } else await this.failRefund(tx, f, SETTLED_UNPAID);
      } else if (needsAttention(f)) {
        await audit.record(tx, {
          action: "payment.settled",
          resourceType: "payment",
          resourceId: paymentId,
          changedFields: ["attention"],
        });
        await repo.updateRefund(tx, f.id, { attentionAt: null });
      }
      return this.clubPaymentInTx(tx, paymentId);
    });
  }

  // --- Reading --------------------------------------------------------------------------

  /** A request's page: the request, its latest attempt and the receipt's facts. */
  requestView(context: TenantContext, requestId: string): Promise<RequestView> {
    return this.db.withTenant(context, (tx) => this.requestViewInTx(tx, requestId));
  }

  /** "Mina betalningar": mine and my wards' requests across clubs, newest first. */
  async mine(
    context: ActorContext,
    query: MyPaymentsQuery,
  ): Promise<{ items: repo.MyRequestRow[]; nextCursor: string | null }> {
    const rows = await this.db.withActor(context, (tx) =>
      repo.myRequests(tx, query.cursor ?? null, query.limit + 1),
    );
    const items = rows.slice(0, query.limit);
    return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
  }

  /** The club's attempts, newest first, with their refunds. */
  clubPayments(
    context: TenantContext,
    query: ClubPaymentsQuery,
  ): Promise<{ items: ClubPaymentView[]; nextCursor: string | null }> {
    const q = parseInput(ClubPaymentsQuerySchema, query);
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.clubPayments(tx, {
        status: q.status ?? null,
        method: q.method ?? null,
        cursor: q.cursor ?? null,
        limit: q.limit + 1,
      });
      const page = rows.slice(0, q.limit);
      const refunds = await repo.refundsOf(
        tx,
        page.map((p) => p.id),
      );
      return {
        items: page.map((p) => withRefunds(p, refunds.get(p.id) ?? [])),
        nextCursor: rows.length > q.limit ? page.at(-1)!.id : null,
      };
    });
  }

  clubPayment(context: TenantContext, paymentId: string): Promise<ClubPaymentView> {
    return this.db.withTenant(context, (tx) => this.clubPaymentInTx(tx, paymentId));
  }

  /** The organiser's column: the latest request of each registration of an event. */
  eventRequests(
    context: TenantContext,
    eventId: string,
  ): Promise<(repo.RequestRow & { pending: boolean })[]> {
    return this.db.withTenant(context, (tx) => repo.latestOfEvent(tx, eventId));
  }

  // --- Internals ------------------------------------------------------------------------

  private async requestViewInTx(tx: Tx, requestId: string): Promise<RequestView> {
    const request = await repo.request(tx, requestId);
    if (!request) throw new DomainError("not_found");
    const club = await repo.clubInfo(tx);
    const payment = (await repo.latestPayments(tx, [request.id])).get(request.id) ?? null;
    const refunded = payment
      ? ((await repo.refundedSums(tx, [payment.id])).get(payment.id) ?? 0)
      : 0;
    return {
      request,
      club: { name: club.name, organisationNumber: club.organisationNumber },
      payment: payment ? { ...payment, refundedMinor: refunded } : null,
      receiptPdf:
        payment?.status === "paid" &&
        Boolean(this.deps.storage) &&
        (await repo.receiptDocument(tx, payment.id, null)) !== null,
    };
  }

  // --- Receipts (P3.9) --------------------------------------------------------------------

  /** A link to the receipt of a request's payment, or of one of its refunds (the payer's page). */
  requestReceipt(
    context: TenantContext,
    requestId: string,
    query: PaymentReceiptQuery,
  ): Promise<PaymentReceiptLink> {
    return this.db.withTenant(context, async (tx) => {
      const payment = (await repo.latestPayments(tx, [requestId])).get(requestId);
      if (!payment) throw new DomainError("not_found");
      return this.receiptLink(tx, payment, query);
    });
  }

  /** The same for the club's list of payments. */
  paymentReceipt(
    context: TenantContext,
    paymentId: string,
    query: PaymentReceiptQuery,
  ): Promise<PaymentReceiptLink> {
    return this.db.withTenant(context, async (tx) => {
      const payment = await repo.payment(tx, paymentId);
      if (!payment) throw new DomainError("not_found");
      return this.receiptLink(tx, payment, query);
    });
  }

  private async receiptLink(
    tx: Tx,
    payment: { id: string; receiptNumber: number | null },
    query: PaymentReceiptQuery,
  ): Promise<PaymentReceiptLink> {
    const refundId = query.kind === "refund" ? (query.refundId ?? null) : null;
    if (query.kind === "refund" && !refundId) throw new DomainError("not_found");
    // By the payment and the refund: another payment's refund is not found.
    const key = await repo.receiptDocument(tx, payment.id, refundId);
    const storage = this.deps.storage;
    if (!key || !storage) throw new DomainError("pdf_unavailable");
    return {
      url: storage.presignDownload(key, {
        expiresSeconds: RECEIPT_SECONDS,
        filename: `${payment.receiptNumber ?? "receipt"}${refundId ? "-refund" : ""}.pdf`,
      }),
      expiresAt: new Date(this.now().getTime() + RECEIPT_SECONDS * 1000).toISOString(),
    };
  }

  private async clubPaymentInTx(tx: Tx, paymentId: string): Promise<ClubPaymentView> {
    const p = await repo.payment(tx, paymentId);
    if (!p) throw new DomainError("not_found");
    const r = (await repo.request(tx, p.requestId))!;
    const refunds = (await repo.refundsOf(tx, [p.id])).get(p.id) ?? [];
    return withRefunds(
      { ...p, description: r.description, personId: r.personId, payerPersonId: r.payerPersonId },
      refunds,
    );
  }

  /** The enabled plugin of the club that offers the method. */
  private async pluginFor(context: TenantContext, method: MemberPaymentMethod): Promise<string> {
    const ids = await this.deps.plugins.enabledPluginIds(context);
    const id = ids.find((i) => this.deps.registry.get(i)?.payments?.method === method);
    if (!id) throw new DomainError("payment_method_unavailable");
    return id;
  }

  /**
   * Calls the provider to start something. `sent`: a request may have left
   * this server. `refused`: the plugin was never called (turned off meanwhile).
   */
  private async call<T>(
    context: TenantContext,
    provider: string,
    schema: z.ZodType<T>,
    run: (payments: Payments, ctx: PluginContext) => Promise<unknown>,
  ): Promise<Answer<T> & { sent: boolean; refused?: DomainError }> {
    try {
      const result = await this.deps.plugins.run(
        context,
        provider,
        (p, ctx) => run(p.payments!, ctx),
        schema,
      );
      return {
        state: result.ok ? result.value : null,
        sent: result.sent,
        configuredAt: result.configuredAt,
      };
    } catch (error) {
      if (!isDomainError(error)) throw error;
      return { state: null, sent: false, refused: error, configuredAt: null };
    }
  }

  /**
   * Asks the provider about an attempt or a refund by its reference, also
   * when the club has turned the plugin off meanwhile.
   */
  private async ask<T>(
    caller: PaymentCaller,
    about: { id: string; provider: string; providerReference: string | null },
    schema: z.ZodType<T>,
    run: (payments: Payments, ctx: PluginContext, reference: string) => Promise<unknown>,
  ): Promise<Answer<T>> {
    try {
      const result = await this.deps.plugins.run(
        caller,
        about.provider,
        (p, ctx) => {
          const payments = p.payments!;
          return run(payments, ctx, about.providerReference ?? payments.reference(about.id));
        },
        schema,
        { evenIfDisabled: true },
      );
      return { state: result.ok ? result.value : null, configuredAt: result.configuredAt };
    } catch (error) {
      if (!isDomainError(error)) throw error;
      return { state: null, configuredAt: null };
    }
  }

  /**
   * Whether "unknown to the provider" is certain to mean that the call never
   * arrived, and so that nothing can be paid by it: the provider has never
   * said that it has it, the club's settings are those it was started with
   * (another account would not know it either), and it is long since the call
   * ended, after which nothing more was sent (PluginsService.run).
   */
  private neverArrived(x: Awaited, answer: Answer<unknown>, minutes: number): boolean {
    return (
      x.acknowledgedAt === null &&
      this.olderThan(x, minutes) &&
      answer.configuredAt !== null &&
      answer.configuredAt <= x.createdAt
    );
  }

  /** The next question about one the host ended, or null once it is old. */
  private lateCheckAt(x: Awaited): Date | null {
    return this.now().getTime() - x.createdAt.getTime() < LATE_ANSWER_MS
      ? nextCheckAt(x.createdAt, this.now())
      : null;
  }

  /** Tells the treasurers, once, when it is time (or `now`): the column to set, if any. */
  private async attention(
    tx: Tx,
    clubId: string,
    x: { createdAt: Date; attentionAt: Date | null },
    subject: { paymentId: string; refundId: string | null },
    now = false,
  ): Promise<{ attentionAt?: Date }> {
    if (x.attentionAt || !(now || this.olderThan(x, PAYMENT_ATTENTION_MINUTES))) return {};
    await audit.record(tx, {
      action: "payment.needs_attention",
      resourceType: "payment",
      resourceId: subject.paymentId,
      changedFields: [subject.refundId ? "refund" : "status"],
    });
    await outbox.publish(tx, "payment.needs_attention", { clubId, ...subject });
    return { attentionAt: this.now() };
  }

  /** Applies the provider's answer, or that there was none, to a locked pending attempt. */
  private async apply(tx: Tx, p: repo.PaymentRow, answer: Answer<PaymentState>): Promise<void> {
    const { state } = answer;
    if (state?.status === "unknown") {
      if (this.neverArrived(p, answer, PAYMENT_PENDING_MAX_MINUTES)) {
        await this.fail(tx, p, NOT_RECEIVED);
        return;
      }
    } else if (state?.status === "paid") {
      if (state.paidAmountMinor === p.amountMinor && state.paymentReference) {
        await this.paid(tx, p, state.paymentReference);
        return;
      }
    } else if (state && state.status !== "pending") {
      await this.fail(tx, p, state.errorCode ?? `payment.${state.status}`, state.status);
      return;
    }
    // Still waiting: for the payer, for an answer, or for a person when
    // another amount was paid than asked for.
    const known = state !== null && state.status !== "unknown";
    const mismatch = state?.status === "paid" && state.paidAmountMinor !== p.amountMinor;
    await repo.updatePayment(tx, p.id, {
      ...(known ? { providerReference: state.reference } : {}),
      ...(state?.paymentReference ? { paymentReference: state.paymentReference } : {}),
      ...(state?.appSwitchUrl ? { appSwitchUrl: state.appSwitchUrl } : {}),
      acknowledgedAt: p.acknowledgedAt ?? (known ? this.now() : null),
      errorCode: mismatch
        ? AMOUNT_MISMATCH
        : state?.status === "pending"
          ? state.errorCode
          : NO_ANSWER,
      lastCheckedAt: this.now(),
      nextCheckAt: nextCheckAt(p.createdAt, this.now()),
      ...(await this.attention(tx, p.clubId, p, { paymentId: p.id, refundId: null }, mismatch)),
    });
  }

  /**
   * What the provider says about an attempt that was ended without its word:
   * money that came all the same is booked if the request still waits for
   * it; otherwise the treasurers are told.
   */
  private async applyLate(tx: Tx, p: repo.PaymentRow, state: PaymentState | null): Promise<void> {
    if (state?.status !== "paid") {
      const over = state !== null && !["pending", "unknown"].includes(state.status);
      await repo.updatePayment(tx, p.id, {
        lastCheckedAt: this.now(),
        nextCheckAt: over ? null : this.lateCheckAt(p),
      });
      return;
    }
    const request = (await repo.request(tx, p.requestId, true))!;
    if (
      state.paidAmountMinor === p.amountMinor &&
      state.paymentReference &&
      request.status === "open" &&
      !(await repo.pendingOfRequest(tx, request.id))
    ) {
      await this.paid(tx, p, state.paymentReference);
      return;
    }
    await repo.updatePayment(tx, p.id, {
      errorCode: PAID_LATE,
      paymentReference: state.paymentReference,
      lastCheckedAt: this.now(),
      nextCheckAt: null,
      ...(await this.attention(tx, p.clubId, p, { paymentId: p.id, refundId: null }, true)),
    });
  }

  private async fail(
    tx: Tx,
    p: repo.PaymentRow,
    errorCode: string,
    status: "declined" | "error" | "cancelled" = "error",
  ): Promise<void> {
    await repo.updatePayment(tx, p.id, {
      status,
      errorCode: /^[a-z][a-z0-9_.]{0,63}$/.test(errorCode) ? errorCode : "payment.error",
      appSwitchUrl: null,
      lastCheckedAt: this.now(),
      nextCheckAt: ENDED_BY_HOST.has(errorCode) ? this.lateCheckAt(p) : null,
    });
    await audit.record(tx, {
      action: "payment.failed",
      resourceType: "payment",
      resourceId: p.id,
      changedFields: ["status"],
    });
  }

  /** Books a payment, once: the row is locked and is not `paid` yet. */
  private async paid(tx: Tx, p: repo.PaymentRow, paymentReference: string): Promise<void> {
    const request = (await repo.request(tx, p.requestId, true))!;
    const receiptNumber = await repo.nextReceiptNumber(tx, p.clubId);
    const paidAt = this.now();
    const handler = this.purposes.get(request.purpose);
    const method = handler ? null : await this.bookMethod(tx, p.currency);
    const voucherId = method
      ? await this.post(tx, {
          source: "payment",
          sourceId: p.id,
          seriesCode: SERIES,
          date: await this.today(tx),
          text: request.description,
          counterpartPersonId: p.startedByPersonId ?? request.personId,
          // With the accrual method the claim was booked when requested (if the books were on then).
          lines: lines(
            ["bank", p.amountMinor],
            [
              method === "accrual" && request.voucherId ? "receivables" : "event_fees",
              -p.amountMinor,
            ],
          ),
        })
      : null;
    await repo.updatePayment(tx, p.id, {
      status: "paid",
      paidAt,
      receiptNumber,
      paymentReference,
      paidByPersonId: p.startedByPersonId,
      appSwitchUrl: null,
      errorCode: null,
      lastCheckedAt: paidAt,
      nextCheckAt: null,
      voucherId,
    });
    // A request cancelled while its attempt was under way is paid all the same (the money came).
    await repo.updateRequest(tx, request.id, { status: "paid", paidAt, cancelledAt: null });
    await audit.record(tx, {
      action: "payment.paid",
      resourceType: "payment",
      resourceId: p.id,
      changedFields: ["status", "receipt_number"],
    });
    await handler?.paid(tx, request, {
      id: p.id,
      amountMinor: p.amountMinor,
      paidAt,
      paidByPersonId: p.startedByPersonId,
    });
    await outbox.publish(tx, "payment.paid", { clubId: p.clubId, paymentId: p.id });
  }

  private olderThan(x: { createdAt: Date }, minutes: number): boolean {
    return this.now().getTime() - x.createdAt.getTime() > minutes * MINUTE;
  }

  private callbackUrl(token: string): string {
    return new URL(`/api/v1/payments/callbacks/${token}`, this.deps.publicApiUrl).toString();
  }

  /** The book's method on today's date, when its currency is the payment's (no conversion yet). */
  private async bookMethod(tx: Tx, currency: string): Promise<"cash" | "accrual" | null> {
    const book = await this.deps.accounting.bookOnInTx(tx, await this.today(tx));
    return book && book.currency === currency ? book.method : null;
  }

  private async today(tx: Tx): Promise<string> {
    const club = await repo.clubInfo(tx);
    return localDate(this.now(), club.timeZone);
  }

  /**
   * Posts under a savepoint: the books never stop a payment (a locked year,
   * an unmapped role); the failure is logged by IDs and the treasurer posts
   * it by hand.
   */
  private async post(tx: Tx, input: PostingInput): Promise<string | null> {
    try {
      return await savepoint(tx, () => this.deps.accounting.postInTx(tx, input));
    } catch (error) {
      if (!isDomainError(error)) throw error;
      this.deps.logger?.warn(
        { source: input.source, sourceId: input.sourceId, code: error.code },
        "payment not posted",
      );
      return null;
    }
  }

  private inClub<T>(caller: PaymentCaller, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return "system" in caller
      ? this.db.withSystem(caller.system, { clubId: caller.clubId }, fn)
      : this.db.withTenant(caller, fn);
  }
}

/** An event's fee, when it has one and is not cancelled. */
function feeOf(event: EventRow): { amountMinor: number; currency: string } | null {
  return event.status !== "cancelled" && event.priceMinor && event.currency
    ? { amountMinor: event.priceMinor, currency: event.currency }
    : null;
}

function lines(...entries: [PostingRole, number][]): PostingInput["lines"] {
  return entries.map(([role, amountMinor]) => ({ role, amountMinor }));
}

function withRefunds(p: repo.ClubPaymentRow, refunds: repo.RefundRow[]): ClubPaymentView {
  return {
    ...p,
    refunds,
    refundedMinor: refunds
      .filter((f) => f.status !== "failed")
      .reduce((sum, f) => sum + f.amountMinor, 0),
  };
}
