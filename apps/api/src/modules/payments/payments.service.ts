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
//   provider, and a paid amount other than the request's is refused.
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
import { type PaymentState, PaymentStateSchema, RefundStateSchema } from "@laganda/plugin-api";
import type { Logger } from "@laganda/server-kit";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type ClubPaymentsQuery,
  ClubPaymentsQuerySchema,
  localDate,
  type MemberPaymentMethod,
  type MyPaymentsQuery,
  PAYMENT_PENDING_MAX_MINUTES,
  type PaymentPurpose,
  type PaymentReceiptLink,
  type PaymentReceiptQuery,
  type PostingRole,
  type RefundPaymentInput,
  RefundPaymentSchema,
  type StartPaymentInput,
  StartPaymentSchema,
  swishPhone,
  uuidv7,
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
/** A pending attempt is asked about again after this long (the job runs every minute). */
const RECHECK_MS = 20_000;
const PER_RUN = 200;

export type PaymentCaller = PluginCaller;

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
   * provider outside the transaction, then its answer. A provider that
   * cannot be reached leaves the attempt failed and answers 503.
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
        amountMinor: r.amountMinor,
        currency: r.currency,
        callbackTokenHash: sha256(token),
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
    const result = await this.deps.plugins.run(
      context,
      pluginId,
      (p, ctx) =>
        p.payments!.start(ctx, {
          paymentId,
          amountMinor: request.amountMinor,
          currency: request.currency,
          message: request.description.slice(0, 50),
          callbackUrl: this.callbackUrl(token),
          payerPhone: phone,
        }),
      PaymentStateSchema,
    );
    const view = await this.db.withTenant(context, async (tx) => {
      const payment = (await repo.payment(tx, paymentId, true))!;
      if (result.ok) await this.apply(tx, payment, result.value);
      else await this.fail(tx, payment, "payment.provider_unavailable");
      return this.requestViewInTx(tx, requestId);
    });
    if (!result.ok) throw new DomainError("payment_provider_unavailable");
    return view;
  }

  /** Asks the provider about an attempt now (the payer's "check", a callback, the job). */
  async refresh(caller: PaymentCaller, paymentId: string): Promise<void> {
    const current = await this.inClub(caller, (tx) => repo.payment(tx, paymentId));
    if (!current) throw new DomainError("not_found");
    if (current.status !== "pending") return;
    if (!current.providerReference) {
      await this.inClub(caller, async (tx) => {
        const p = await repo.payment(tx, paymentId, true);
        if (p?.status === "pending" && this.expired(p)) await this.fail(tx, p, "payment.expired");
      });
      return;
    }
    const reference = current.providerReference;
    const result = await this.deps.plugins.run(
      caller,
      current.provider,
      (p, ctx) => p.payments!.status(ctx, reference),
      PaymentStateSchema,
    );
    let state = result.ok ? result.value : null;
    // Given up after PAYMENT_PENDING_MAX_MINUTES: cancelled at the provider where it can be.
    if (state?.status === "pending" && this.expired(current)) {
      const cancelled = await this.deps.plugins.run(
        caller,
        current.provider,
        (p, ctx) =>
          p.payments!.cancel
            ? p.payments!.cancel(ctx, reference)
            : p.payments!.status(ctx, reference),
        PaymentStateSchema,
      );
      state = cancelled.ok ? cancelled.value : state;
    }
    await this.inClub(caller, async (tx) => {
      const p = await repo.payment(tx, paymentId, true);
      if (!p || p.status !== "pending") return;
      if (state) await this.apply(tx, p, state);
      else await repo.updatePayment(tx, p.id, { lastCheckedAt: this.now() });
      if (state?.status === "pending" && this.expired(p)) {
        const again = await repo.payment(tx, paymentId, true);
        if (again?.status === "pending") await this.fail(tx, again, "payment.expired");
      }
    });
  }

  /** The payer asks to check now: the provider, then the request's view. */
  async refreshForPayer(context: TenantContext, paymentId: string): Promise<RequestView> {
    await this.refresh(context, paymentId);
    return this.db.withTenant(context, async (tx) => {
      const p = await repo.payment(tx, paymentId);
      if (!p) throw new DomainError("not_found");
      return this.requestViewInTx(tx, p.requestId);
    });
  }

  /** A provider's callback: a hint to ask the provider (an unknown token does nothing). */
  async callback(token: string): Promise<void> {
    if (token.length < 20 || token.length > 100) return;
    const found = await this.db.withSystem("payments:callback", {}, (tx) =>
      repo.paymentByTokenHash(tx, sha256(token)),
    );
    if (!found) return;
    await this.refresh({ system: "payments:callback", clubId: found.clubId }, found.id);
  }

  /** The job (every minute): pending attempts and refunds asked about again. */
  async refreshDue(): Promise<number> {
    const before = new Date(this.now().getTime() - RECHECK_MS);
    const due = await this.db.withSystem("payments:refresh", {}, async (tx) => ({
      payments: await repo.duePending(tx, before, PER_RUN),
      refunds: await repo.duePendingRefunds(tx, before, PER_RUN),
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

  /** Gives back all or part of a paid payment (the treasurer, with a second factor). */
  async refund(
    context: TenantContext,
    paymentId: string,
    input: RefundPaymentInput,
  ): Promise<ClubPaymentView> {
    const data = parseInput(RefundPaymentSchema, input);
    const refundId = uuidv7();
    const payment = await this.db.withTenant(context, async (tx) => {
      const p = await repo.payment(tx, paymentId, true);
      if (!p) throw new DomainError("not_found");
      if (p.status !== "paid" || !p.providerReference || !p.paymentReference) {
        throw new DomainError("payment_not_paid");
      }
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
        amountMinor: data.amountMinor,
        reason: data.reason,
        byPersonId: actorPersonId(context),
      });
      return p;
    });
    const result = await this.deps.plugins.run(
      context,
      payment.provider,
      (p, ctx) =>
        p.payments!.refund(ctx, {
          refundId,
          paymentReference: payment.paymentReference!,
          providerReference: payment.providerReference!,
          amountMinor: data.amountMinor,
          currency: payment.currency,
          message: "Återbetalning",
          callbackUrl: this.callbackUrl(randomBytes(32).toString("base64url")),
        }),
      RefundStateSchema,
    );
    const view = await this.db.withTenant(context, async (tx) => {
      const f = (await repo.refund(tx, refundId, true))!;
      await this.applyRefund(
        tx,
        f,
        result.ok
          ? result.value
          : { reference: refundId, status: "failed", errorCode: "payment.provider_unavailable" },
      );
      return this.clubPaymentInTx(tx, paymentId);
    });
    if (!result.ok) throw new DomainError("payment_provider_unavailable");
    return view;
  }

  private async refreshRefund(caller: PaymentCaller, refundId: string): Promise<void> {
    const current = await this.inClub(caller, async (tx) => {
      const f = await repo.refund(tx, refundId);
      const p = f ? await repo.payment(tx, f.paymentId) : null;
      return f && p ? { f, p } : null;
    });
    if (!current || current.f.status !== "pending") return;
    const reference = current.f.providerReference ?? refundId;
    const result = await this.deps.plugins.run(
      caller,
      current.p.provider,
      (p, ctx) => p.payments!.refundStatus(ctx, reference),
      RefundStateSchema,
    );
    if (!result.ok) return;
    await this.inClub(caller, async (tx) => {
      const f = await repo.refund(tx, refundId, true);
      if (f?.status === "pending") await this.applyRefund(tx, f, result.value);
    });
  }

  private async applyRefund(
    tx: Tx,
    f: repo.RefundRow,
    state: {
      reference: string;
      status: "pending" | "refunded" | "failed";
      errorCode: string | null;
    },
  ): Promise<void> {
    if (f.status !== "pending") return;
    if (state.status === "pending") {
      await repo.updateRefund(tx, f.id, { status: "pending", providerReference: state.reference });
      return;
    }
    if (state.status === "failed") {
      await repo.updateRefund(tx, f.id, {
        status: "failed",
        providerReference: state.reference,
        errorCode: state.errorCode ?? "payment.refund_failed",
      });
      await audit.record(tx, {
        action: "payment.refund_failed",
        resourceType: "payment",
        resourceId: f.paymentId,
        changedFields: ["refund"],
      });
      return;
    }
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
      providerReference: state.reference,
      refundedAt,
      voucherId,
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

  /** Applies the provider's answer to a locked pending attempt (once). */
  private async apply(tx: Tx, p: repo.PaymentRow, state: PaymentState): Promise<void> {
    if (p.status !== "pending") return;
    const checked = {
      providerReference: p.providerReference ?? state.reference,
      lastCheckedAt: this.now(),
    };
    switch (state.status) {
      case "pending":
        await repo.updatePayment(tx, p.id, { ...checked, appSwitchUrl: state.appSwitchUrl });
        return;
      case "paid":
        await repo.updatePayment(tx, p.id, checked);
        if (state.paidAmountMinor !== p.amountMinor || !state.paymentReference) {
          await this.fail(tx, p, "payment.amount_mismatch");
          return;
        }
        await this.paid(tx, p, state.paymentReference);
        return;
      default:
        await repo.updatePayment(tx, p.id, checked);
        await this.fail(tx, p, state.errorCode ?? `payment.${state.status}`, state.status);
    }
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
    });
    await audit.record(tx, {
      action: "payment.failed",
      resourceType: "payment",
      resourceId: p.id,
      changedFields: ["status"],
    });
  }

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

  private expired(p: repo.PaymentRow): boolean {
    return this.now().getTime() - p.createdAt.getTime() > PAYMENT_PENDING_MAX_MINUTES * 60_000;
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
