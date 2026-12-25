// SPDX-License-Identifier: AGPL-3.0-only
// Payments (P3.6, ADR 0064): the payer's requests and attempts, the club's
// payments and refunds, the organiser's fee column and the providers'
// callbacks. People appear only through the presenter (ADR 0022); the
// receipt names the payer the viewer may see.

import {
  ClubParamsSchema,
  type ClubPayment,
  type ClubPaymentPage,
  ClubPaymentPageSchema,
  ClubPaymentSchema,
  type ClubPaymentsQuery,
  ClubPaymentsQuerySchema,
  type EventFeeState,
  type EventPayments,
  EventPaymentsSchema,
  type MemberPaymentMethod,
  type MyPayments,
  type MyPaymentsQuery,
  MyPaymentsQuerySchema,
  MyPaymentsSchema,
  type Payment,
  type PaymentReceiptLink,
  PaymentReceiptLinkSchema,
  type PaymentReceiptQuery,
  PaymentReceiptQuerySchema,
  type PaymentRequest,
  PaymentRequestSchema,
  type PersonSummary,
  RefundPaymentSchema,
  SettlePaymentSchema,
  SettleRefundSchema,
  StartPaymentSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  type Actor,
  CurrentAuthorization,
  paysFor,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { EventsService } from "../events/index.ts";
import { RequireMfa } from "../identity/index.ts";
import { PeopleService } from "../people/index.ts";
import type { MyRequestRow, PaymentRow, RefundRow, RequestRow } from "./payments.repository.ts";
import {
  type ClubPaymentView,
  needsAttention,
  PaymentsService,
  type RequestView,
} from "./payments.service.ts";

const TAGS = ["payments"];
const RequestParamsSchema = ClubParamsSchema.extend({ requestId: z.uuid() });
const PaymentParamsSchema = ClubParamsSchema.extend({ paymentId: z.uuid() });
const RefundParamsSchema = PaymentParamsSchema.extend({ refundId: z.uuid() });
const EventParamsSchema = ClubParamsSchema.extend({ eventId: z.uuid() });
const CallbackParamsSchema = z.object({ token: z.string().min(1).max(200) });

/** Event fees in Sweden and Norway are exempt from VAT for non-profit sport (ADR 0064). */
const EVENT_FEE_VAT = { vatRateBp: 0, vatExempt: true };

const iso = (d: Date) => d.toISOString();
const iso_ = (d: Date | null) => (d ? d.toISOString() : null);

type PaymentFacts = Pick<
  PaymentRow,
  | "id"
  | "requestId"
  | "method"
  | "status"
  | "amountMinor"
  | "currency"
  | "createdAt"
  | "paidAt"
  | "errorCode"
  | "appSwitchUrl"
  | "receiptNumber"
  | "startedByPersonId"
> & { refundedMinor: number };

/** An attempt; the app switch only for the one who started it. */
function toPayment(p: PaymentFacts, actor: Actor): Payment {
  return {
    id: p.id,
    requestId: p.requestId,
    method: p.method,
    status: p.status,
    amountMinor: p.amountMinor,
    currency: p.currency,
    createdAt: iso(p.createdAt),
    paidAt: iso_(p.paidAt),
    errorCode: p.errorCode,
    appSwitchUrl:
      p.status === "pending" && p.startedByPersonId && actor.isSelf(p.startedByPersonId)
        ? p.appSwitchUrl
        : null,
    receiptNumber: p.receiptNumber,
    refundedMinor: p.refundedMinor,
  };
}

@Controller()
export class PaymentsController {
  private readonly payments: PaymentsService;
  private readonly events: EventsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    payments: PaymentsService,
    events: EventsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.payments = payments;
    this.events = events;
    this.people = people;
    this.presenter = presenter;
  }

  // --- The payer -----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/payments",
    summary: "My and my wards' payment requests across my clubs, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: MyPaymentsQuerySchema },
    response: MyPaymentsSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MyPaymentsQuery,
  ): Promise<MyPayments> {
    const page = await this.payments.mine(authz.context, query);
    const ids = page.items.flatMap((r) => [
      r.personId,
      r.payerPersonId,
      r.payment?.startedByPersonId,
    ]);
    const people = await this.presentMine(authz, ids);
    return {
      items: page.items.flatMap((r) => {
        const person = people.get(r.personId);
        if (!person) return [];
        return [this.toMine(authz.actor, r, person, people)];
      }),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payment-requests/:requestId",
    summary: "A payment request: its latest attempt, the receipt and the methods offered",
    tags: TAGS,
    access: { permission: "payment.pay", resource: "payment_request" },
    request: { params: RequestParamsSchema },
    response: PaymentRequestSchema,
  })
  @RequiresEntitlement("payments")
  async request(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RequestParamsSchema>,
  ): Promise<PaymentRequest> {
    const context = tenantContext(authz, params.clubId);
    const view = await this.payments.requestView(context, params.requestId);
    return this.toRequest(authz, view, await this.payments.methods(context));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payment-requests/:requestId/payments",
    summary: "Pays a request: starts an attempt with the chosen method",
    tags: TAGS,
    access: { permission: "payment.pay", resource: "payment_request" },
    request: { params: RequestParamsSchema, body: StartPaymentSchema },
    response: PaymentRequestSchema,
    status: 201,
    rateLimit: { max: 20, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("payments")
  async start(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RequestParamsSchema>,
    @Body() body: z.input<typeof StartPaymentSchema>,
  ): Promise<PaymentRequest> {
    const context = tenantContext(authz, params.clubId);
    const view = await this.payments.start(context, params.requestId, body);
    return this.toRequest(authz, view, []);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payments/:paymentId/refresh",
    summary: "Asks the provider about an attempt now; answers with its request",
    tags: TAGS,
    access: { permission: "payment.read", resource: "payment" },
    request: { params: PaymentParamsSchema },
    response: PaymentRequestSchema,
    status: 200,
    rateLimit: { max: 60, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("payments")
  async refresh(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PaymentParamsSchema>,
  ): Promise<PaymentRequest> {
    const context = tenantContext(authz, params.clubId);
    const view = await this.payments.refreshForPayer(context, params.paymentId);
    return this.toRequest(authz, view, []);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payment-requests/:requestId/receipt",
    summary: "A short-lived link to the PDF receipt of a paid request, or of a refund",
    tags: TAGS,
    access: { permission: "payment.pay", resource: "payment_request" },
    request: { params: RequestParamsSchema, query: PaymentReceiptQuerySchema },
    response: PaymentReceiptLinkSchema,
  })
  @RequiresEntitlement("payments")
  requestReceipt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RequestParamsSchema>,
    @Query() query: PaymentReceiptQuery,
  ): Promise<PaymentReceiptLink> {
    return this.payments.requestReceipt(
      tenantContext(authz, params.clubId),
      params.requestId,
      query,
    );
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payments/:paymentId/receipt",
    summary: "The same link for the club's treasurer",
    tags: TAGS,
    access: { permission: "club.payments.read", resource: "club" },
    request: { params: PaymentParamsSchema, query: PaymentReceiptQuerySchema },
    response: PaymentReceiptLinkSchema,
  })
  @RequiresEntitlement("payments")
  paymentReceipt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PaymentParamsSchema>,
    @Query() query: PaymentReceiptQuery,
  ): Promise<PaymentReceiptLink> {
    return this.payments.paymentReceipt(
      tenantContext(authz, params.clubId),
      params.paymentId,
      query,
    );
  }

  // --- The club ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payments",
    summary: "The club's payments, newest first, with their refunds",
    tags: TAGS,
    access: { permission: "club.payments.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ClubPaymentsQuerySchema },
    response: ClubPaymentPageSchema,
    bulkRead: true,
  })
  @RequiresEntitlement("payments")
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: ClubPaymentsQuery,
  ): Promise<ClubPaymentPage> {
    const page = await this.payments.clubPayments(tenantContext(authz, params.clubId), query);
    const people = await this.persons(authz, params.clubId, page.items.flatMap(peopleOfPayment));
    return {
      items: page.items.flatMap((p) => this.toClubPayment(authz.actor, p, people)),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/payments/:paymentId",
    summary: "A payment with its refunds",
    tags: TAGS,
    access: { permission: "payment.read", resource: "payment" },
    request: { params: PaymentParamsSchema },
    response: ClubPaymentSchema,
  })
  @RequiresEntitlement("payments")
  async payment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PaymentParamsSchema>,
  ): Promise<ClubPayment> {
    const view = await this.payments.clubPayment(
      tenantContext(authz, params.clubId),
      params.paymentId,
    );
    return this.oneClubPayment(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payments/:paymentId/refunds",
    summary: "Refunds all or part of a paid payment through its provider",
    tags: TAGS,
    access: { permission: "club.payments.manage", resource: "club" },
    request: { params: PaymentParamsSchema, body: RefundPaymentSchema },
    response: ClubPaymentSchema,
    status: 201,
  })
  @RequiresEntitlement("payments")
  @RequireMfa()
  async refund(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PaymentParamsSchema>,
    @Body() body: z.input<typeof RefundPaymentSchema>,
  ): Promise<ClubPayment> {
    const view = await this.payments.refund(
      tenantContext(authz, params.clubId),
      params.paymentId,
      body,
    );
    return this.oneClubPayment(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payments/:paymentId/settle",
    summary: "Ends a payment the provider has not answered about, by a treasurer who has looked",
    tags: TAGS,
    access: { permission: "club.payments.manage", resource: "club" },
    request: { params: PaymentParamsSchema, body: SettlePaymentSchema },
    response: ClubPaymentSchema,
    status: 200,
  })
  @RequiresEntitlement("payments")
  @RequireMfa()
  async settlePayment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PaymentParamsSchema>,
    @Body() body: z.input<typeof SettlePaymentSchema>,
  ): Promise<ClubPayment> {
    const context = tenantContext(authz, params.clubId);
    const view = await this.payments.settlePayment(context, params.paymentId, body);
    return this.oneClubPayment(authz, params.clubId, view);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/payments/:paymentId/refunds/:refundId/settle",
    summary: "Ends a refund the provider has not answered about, by a treasurer who has looked",
    tags: TAGS,
    access: { permission: "club.payments.manage", resource: "club" },
    request: { params: RefundParamsSchema, body: SettleRefundSchema },
    response: ClubPaymentSchema,
    status: 200,
  })
  @RequiresEntitlement("payments")
  @RequireMfa()
  async settleRefund(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof RefundParamsSchema>,
    @Body() body: z.input<typeof SettleRefundSchema>,
  ): Promise<ClubPayment> {
    const view = await this.payments.settleRefund(
      tenantContext(authz, params.clubId),
      params.paymentId,
      params.refundId,
      body,
    );
    return this.oneClubPayment(authz, params.clubId, view);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/events/:eventId/payments",
    summary: "Where each place's fee stands, for the event's organisers",
    tags: TAGS,
    access: { permission: "event.registrations.read", resource: "event" },
    request: { params: EventParamsSchema },
    response: EventPaymentsSchema,
  })
  @RequiresEntitlement("payments")
  async eventPayments(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof EventParamsSchema>,
  ): Promise<EventPayments> {
    const context = tenantContext(authz, params.clubId);
    const view = await this.events.getEvent(context, params.eventId);
    const rows = await this.payments.eventRequests(context, params.eventId);
    const people = await this.persons(
      authz,
      params.clubId,
      rows.map((r) => r.personId),
    );
    const counts = { paid: 0, pending: 0, open: 0, refunded: 0 };
    const items: EventPayments["items"] = [];
    for (const r of rows) {
      const state = feeState(r);
      if (state !== "none") counts[state] += 1;
      const person = people.get(r.personId);
      if (person && state !== "none") items.push({ person, state });
    }
    return {
      priceMinor: view.event.priceMinor,
      currency: view.event.currency,
      items,
      counts,
    };
  }

  // --- The provider --------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "payments/callbacks/:token",
    summary: "A payment provider's callback: a hint to ask the provider (the body is not read)",
    tags: TAGS,
    access: { public: true },
    request: { params: CallbackParamsSchema },
    response: z.null(),
    status: 204,
    rateLimit: { max: 600, timeWindowMs: 60_000 },
  })
  async callback(@Param() params: z.infer<typeof CallbackParamsSchema>): Promise<null> {
    await this.payments.callback(params.token);
    return null;
  }

  // --- Mapping -------------------------------------------------------------------------

  private async toRequest(
    authz: RequestAuthorization,
    view: RequestView,
    methods: MemberPaymentMethod[],
  ): Promise<PaymentRequest> {
    const r = view.request;
    const p = view.payment;
    const people = await this.persons(authz, r.clubId, [
      r.personId,
      r.payerPersonId,
      p?.startedByPersonId ?? null,
      p?.paidByPersonId ?? null,
    ]);
    const person = people.get(r.personId);
    if (!person) throw new ProblemError("not-found");
    return {
      ...requestFields(r),
      clubName: view.club.name,
      person,
      payer: r.payerPersonId ? (people.get(r.payerPersonId) ?? null) : null,
      payment: p ? toPayment(p, authz.actor) : null,
      receipt:
        p?.status === "paid" && p.receiptNumber && p.paidAt && p.paymentReference
          ? {
              number: p.receiptNumber,
              clubName: view.club.name,
              organisationNumber: view.club.organisationNumber,
              description: r.description,
              amountMinor: p.amountMinor,
              currency: p.currency,
              ...EVENT_FEE_VAT,
              paidAt: iso(p.paidAt),
              method: p.method,
              providerReference: p.paymentReference,
              paidBy: p.paidByPersonId ? (people.get(p.paidByPersonId) ?? null) : null,
              pdfAvailable: view.receiptPdf,
            }
          : null,
      canPay: canPay(authz.actor, r, p?.status === "pending"),
      methods,
    };
  }

  private toMine(
    actor: Actor,
    r: MyRequestRow,
    person: PersonSummary,
    people: ReadonlyMap<string, PersonSummary>,
  ): PaymentRequest {
    const p = r.payment;
    return {
      ...requestFields(r),
      clubName: r.clubName,
      person,
      payer: r.payerPersonId ? (people.get(r.payerPersonId) ?? null) : null,
      payment: p
        ? toPayment(
            {
              ...p,
              requestId: r.id,
              currency: r.currency,
            },
            actor,
          )
        : null,
      receipt: null,
      canPay: canPay(actor, r, p?.status === "pending"),
      methods: [],
    };
  }

  private async oneClubPayment(
    authz: RequestAuthorization,
    clubId: string,
    view: ClubPaymentView,
  ): Promise<ClubPayment> {
    const people = await this.persons(authz, clubId, peopleOfPayment(view));
    const [one] = this.toClubPayment(authz.actor, view, people);
    if (!one) throw new ProblemError("not-found");
    return one;
  }

  private toClubPayment(
    actor: Actor,
    p: ClubPaymentView,
    people: ReadonlyMap<string, PersonSummary>,
  ): ClubPayment[] {
    const person = people.get(p.personId);
    if (!person) return [];
    return [
      {
        ...toPayment(p, actor),
        description: p.description,
        person,
        paidBy: p.paidByPersonId ? (people.get(p.paidByPersonId) ?? null) : null,
        voucherId: p.voucherId,
        needsAttention: needsAttention(p),
        refunds: p.refunds.map((f: RefundRow) => ({
          id: f.id,
          paymentId: f.paymentId,
          amountMinor: f.amountMinor,
          status: f.status,
          reason: f.reason,
          by: f.byPersonId ? (people.get(f.byPersonId) ?? null) : null,
          createdAt: iso(f.createdAt),
          errorCode: f.errorCode,
          needsAttention: needsAttention(f),
        })),
      },
    ];
  }

  /** People the viewer may see in a club, by ID (hidden ones are missing). */
  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null | undefined)[],
  ): Promise<Map<string, PersonSummary>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), wanted);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  /** The caller's own and their wards' people, across clubs. */
  private async presentMine(
    authz: RequestAuthorization,
    ids: readonly (string | null | undefined)[],
  ): Promise<Map<string, PersonSummary>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await this.people.summaries(authz.context, wanted);
    return new Map((await this.presenter.present(authz, null, rows)).map((p) => [p.id, p]));
  }
}

function requestFields(r: RequestRow) {
  return {
    id: r.id,
    clubId: r.clubId,
    purpose: r.purpose,
    resourceId: r.resourceId,
    eventId: r.eventId,
    description: r.description,
    amountMinor: r.amountMinor,
    currency: r.currency,
    dueAt: iso_(r.dueAt),
    status: r.status,
    paidAt: iso_(r.paidAt),
    createdAt: iso(r.createdAt),
  };
}

function canPay(actor: Actor, r: RequestRow, pending: boolean): boolean {
  return r.status === "open" && !pending && paysFor(actor, r);
}

function peopleOfPayment(p: ClubPaymentView): (string | null)[] {
  return [p.personId, p.paidByPersonId, ...p.refunds.map((f) => f.byPersonId)];
}

function feeState(r: RequestRow & { pending: boolean }): EventFeeState {
  if (r.status === "paid") return "paid";
  if (r.status === "refunded") return "refunded";
  if (r.status === "open") return r.pending ? "pending" : "open";
  return "none";
}
