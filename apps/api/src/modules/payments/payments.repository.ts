// SPDX-License-Identifier: AGPL-3.0-only
// Queries of payments (P3.6, ADR 0064): requests, attempts, refunds and the
// receipt numbers. IDs only towards people; no query here reads names. Every
// read starts from an indexed column (the request, the resource, the event,
// the club's keyset or the pending partial indexes).

import { sql, type Tx } from "@laganda/db";
import type {
  MemberPaymentMethod,
  MemberPaymentStatus,
  PaymentPurpose,
  PaymentRequestStatus,
  RefundStatus,
} from "@laganda/shared";

const iso = (v: Date | string | null): Date | null => (v === null ? null : new Date(v));

// --- Requests ------------------------------------------------------------------------------

export interface RequestRow {
  id: string;
  clubId: string;
  purpose: PaymentPurpose;
  resourceId: string;
  eventId: string | null;
  personId: string;
  payerPersonId: string | null;
  amountMinor: number;
  currency: string;
  description: string;
  dueAt: Date | null;
  status: PaymentRequestStatus;
  paidAt: Date | null;
  cancelledAt: Date | null;
  voucherId: string | null;
  createdAt: Date;
}

type RawRequest = {
  id: string;
  club_id: string;
  purpose: PaymentPurpose;
  resource_id: string;
  event_id: string | null;
  person_id: string;
  payer_person_id: string | null;
  amount_minor: number;
  currency: string;
  description: string;
  due_at: Date | null;
  status: PaymentRequestStatus;
  paid_at: Date | null;
  cancelled_at: Date | null;
  voucher_id: string | null;
  created_at: Date;
};

const requestColumns = sql.raw(`r.id, r.club_id, r.purpose, r.resource_id, r.event_id,
  r.person_id, r.payer_person_id, r.amount_minor, r.currency, r.description, r.due_at,
  r.status, r.paid_at, r.cancelled_at, r.voucher_id, r.created_at`);

const toRequest = (r: RawRequest): RequestRow => ({
  id: r.id,
  clubId: r.club_id,
  purpose: r.purpose,
  resourceId: r.resource_id,
  eventId: r.event_id,
  personId: r.person_id,
  payerPersonId: r.payer_person_id,
  amountMinor: r.amount_minor,
  currency: r.currency,
  description: r.description,
  dueAt: iso(r.due_at),
  status: r.status,
  paidAt: iso(r.paid_at),
  cancelledAt: iso(r.cancelled_at),
  voucherId: r.voucher_id,
  createdAt: new Date(r.created_at),
});

export async function insertRequest(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    purpose: PaymentPurpose;
    resourceId: string;
    eventId: string | null;
    personId: string;
    payerPersonId: string | null;
    amountMinor: number;
    currency: string;
    description: string;
    dueAt: Date | null;
  },
): Promise<RequestRow> {
  const { rows } = await tx.execute<RawRequest>(sql`
    INSERT INTO public.payment_requests AS r (id, club_id, purpose, resource_id, event_id,
      person_id, payer_person_id, amount_minor, currency, description, due_at)
    VALUES (${row.id}::uuid, ${row.clubId}::uuid, ${row.purpose}, ${row.resourceId}::uuid,
      ${row.eventId}::uuid, ${row.personId}::uuid, ${row.payerPersonId}::uuid, ${row.amountMinor},
      ${row.currency}, ${row.description}, ${row.dueAt})
    RETURNING ${requestColumns}`);
  return toRequest(rows[0]!);
}

/** Requests of one purpose in one statement (an invoice run). */
export async function insertRequests(
  tx: Tx,
  purpose: PaymentPurpose,
  rows: readonly {
    id: string;
    clubId: string;
    resourceId: string;
    personId: string;
    payerPersonId: string | null;
    amountMinor: number;
    currency: string;
    description: string;
    dueAt: Date | null;
  }[],
): Promise<void> {
  const json = JSON.stringify(rows.map((r) => ({ ...r, dueAt: r.dueAt?.toISOString() ?? null })));
  await tx.execute(sql`
    INSERT INTO public.payment_requests (id, club_id, purpose, resource_id, person_id,
      payer_person_id, amount_minor, currency, description, due_at)
    SELECT r.id, r."clubId", ${purpose}, r."resourceId", r."personId", r."payerPersonId",
      r."amountMinor", r.currency, r.description, r."dueAt"
    FROM jsonb_to_recordset(${json}::jsonb) AS r(id uuid, "clubId" uuid, "resourceId" uuid,
      "personId" uuid, "payerPersonId" uuid, "amountMinor" integer, currency text,
      description text, "dueAt" timestamptz)`);
}

export async function request(tx: Tx, id: string, forUpdate = false): Promise<RequestRow | null> {
  const { rows } = await tx.execute<RawRequest>(sql`
    SELECT ${requestColumns} FROM public.payment_requests r WHERE r.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toRequest(rows[0]) : null;
}

/**
 * Locks requests in ID order (P3.16): the lock another module takes before
 * the rows it keeps for them, as the payment of a request does (request,
 * then the purpose's rows). With `skipLocked`, those locked by others are
 * left out. Returns the IDs locked.
 */
export async function lockRequests(
  tx: Tx,
  ids: readonly string[],
  skipLocked: boolean,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT r.id FROM public.payment_requests r
    WHERE r.club_id = app.current_club_id()
      AND r.id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[])
    ORDER BY r.id FOR UPDATE ${skipLocked ? sql`SKIP LOCKED` : sql``}`);
  return rows.map((r) => r.id);
}

/** The open or paid request of a resource (at most one is open), newest first. */
export async function liveRequestOf(
  tx: Tx,
  purpose: PaymentPurpose,
  resourceId: string,
): Promise<RequestRow | null> {
  const { rows } = await tx.execute<RawRequest>(sql`
    SELECT ${requestColumns} FROM public.payment_requests r
    WHERE r.club_id = app.current_club_id() AND r.resource_id = ${resourceId}::uuid
      AND r.purpose = ${purpose} AND r.status IN ('open', 'paid')
    ORDER BY r.id DESC LIMIT 1 FOR UPDATE`);
  return rows[0] ? toRequest(rows[0]) : null;
}

/** The open requests of an event, locked, with whether an attempt is under way. */
export async function openRequestsOfEvent(
  tx: Tx,
  eventId: string,
): Promise<(RequestRow & { pending: boolean })[]> {
  const { rows } = await tx.execute<RawRequest & { pending: boolean }>(sql`
    SELECT ${requestColumns}, EXISTS (
      SELECT 1 FROM public.payments p WHERE p.request_id = r.id AND p.status = 'pending'
    ) AS pending
    FROM public.payment_requests r
    WHERE r.club_id = app.current_club_id() AND r.event_id = ${eventId}::uuid
      AND r.status = 'open'
    ORDER BY r.id FOR UPDATE OF r`);
  return rows.map((r) => ({ ...toRequest(r), pending: r.pending }));
}

export async function updateRequest(
  tx: Tx,
  id: string,
  next: {
    status?: PaymentRequestStatus;
    amountMinor?: number;
    paidAt?: Date | null;
    cancelledAt?: Date | null;
    voucherId?: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.payment_requests SET
      status = coalesce(${next.status ?? null}, status),
      amount_minor = coalesce(${next.amountMinor ?? null}::integer, amount_minor),
      paid_at = ${"paidAt" in next ? sql`${next.paidAt ?? null}::timestamptz` : sql`paid_at`},
      cancelled_at = ${
        "cancelledAt" in next ? sql`${next.cancelledAt ?? null}::timestamptz` : sql`cancelled_at`
      },
      voucher_id = ${"voucherId" in next ? sql`${next.voucherId ?? null}::uuid` : sql`voucher_id`}
    WHERE id = ${id}::uuid`);
}

/** The latest request of each resource, with whether an attempt is under way. */
export async function latestOfResources(
  tx: Tx,
  resourceIds: readonly string[],
): Promise<(RequestRow & { pending: boolean })[]> {
  if (resourceIds.length === 0) return [];
  const { rows } = await tx.execute<RawRequest & { pending: boolean }>(sql`
    SELECT DISTINCT ON (r.resource_id) ${requestColumns}, EXISTS (
      SELECT 1 FROM public.payments p WHERE p.request_id = r.id AND p.status = 'pending'
    ) AS pending
    FROM public.payment_requests r
    WHERE r.club_id = app.current_club_id()
      AND r.resource_id = ANY (${`{${resourceIds.join(",")}}`}::uuid[])
    ORDER BY r.resource_id, r.id DESC`);
  return rows.map((r) => ({ ...toRequest(r), pending: r.pending }));
}

/** The latest request of each registration of an event (the organiser's column). */
export async function latestOfEvent(
  tx: Tx,
  eventId: string,
): Promise<(RequestRow & { pending: boolean })[]> {
  const { rows } = await tx.execute<RawRequest & { pending: boolean }>(sql`
    SELECT DISTINCT ON (r.resource_id) ${requestColumns}, EXISTS (
      SELECT 1 FROM public.payments p WHERE p.request_id = r.id AND p.status = 'pending'
    ) AS pending
    FROM public.payment_requests r
    WHERE r.club_id = app.current_club_id() AND r.event_id = ${eventId}::uuid
    ORDER BY r.resource_id, r.id DESC`);
  return rows.map((r) => ({ ...toRequest(r), pending: r.pending }));
}

// --- Payments ------------------------------------------------------------------------------

export interface PaymentRow {
  id: string;
  clubId: string;
  requestId: string;
  provider: string;
  method: MemberPaymentMethod;
  providerReference: string | null;
  paymentReference: string | null;
  status: MemberPaymentStatus;
  amountMinor: number;
  currency: string;
  appSwitchUrl: string | null;
  paidAt: Date | null;
  errorCode: string | null;
  receiptNumber: number | null;
  startedByPersonId: string | null;
  paidByPersonId: string | null;
  voucherId: string | null;
  lastCheckedAt: Date | null;
  nextCheckAt: Date | null;
  acknowledgedAt: Date | null;
  attentionAt: Date | null;
  createdAt: Date;
}

type RawPayment = {
  id: string;
  club_id: string;
  request_id: string;
  provider: string;
  method: MemberPaymentMethod;
  provider_reference: string | null;
  payment_reference: string | null;
  status: MemberPaymentStatus;
  amount_minor: number;
  currency: string;
  app_switch_url: string | null;
  paid_at: Date | null;
  error_code: string | null;
  receipt_number: number | null;
  started_by_person_id: string | null;
  paid_by_person_id: string | null;
  voucher_id: string | null;
  last_checked_at: Date | null;
  next_check_at: Date | null;
  acknowledged_at: Date | null;
  attention_at: Date | null;
  created_at: Date;
};

const paymentColumns = sql.raw(`p.id, p.club_id, p.request_id, p.provider, p.method,
  p.provider_reference, p.payment_reference, p.status, p.amount_minor, p.currency,
  p.app_switch_url, p.paid_at, p.error_code, p.receipt_number, p.started_by_person_id,
  p.paid_by_person_id, p.voucher_id, p.last_checked_at, p.next_check_at, p.acknowledged_at,
  p.attention_at, p.created_at`);

const toPayment = (r: RawPayment): PaymentRow => ({
  id: r.id,
  clubId: r.club_id,
  requestId: r.request_id,
  provider: r.provider,
  method: r.method,
  providerReference: r.provider_reference,
  paymentReference: r.payment_reference,
  status: r.status,
  amountMinor: r.amount_minor,
  currency: r.currency,
  appSwitchUrl: r.app_switch_url,
  paidAt: iso(r.paid_at),
  errorCode: r.error_code,
  receiptNumber: r.receipt_number,
  startedByPersonId: r.started_by_person_id,
  paidByPersonId: r.paid_by_person_id,
  voucherId: r.voucher_id,
  lastCheckedAt: iso(r.last_checked_at),
  nextCheckAt: iso(r.next_check_at),
  acknowledgedAt: iso(r.acknowledged_at),
  attentionAt: iso(r.attention_at),
  createdAt: new Date(r.created_at),
});

export async function insertPayment(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    requestId: string;
    provider: string;
    method: MemberPaymentMethod;
    providerReference: string;
    amountMinor: number;
    currency: string;
    callbackTokenHash: string;
    nextCheckAt: Date;
    startedByPersonId: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.payments (id, club_id, request_id, provider, method, provider_reference,
      amount_minor, currency, callback_token_hash, next_check_at, started_by_person_id)
    VALUES (${row.id}::uuid, ${row.clubId}::uuid, ${row.requestId}::uuid, ${row.provider},
      ${row.method}, ${row.providerReference}, ${row.amountMinor}, ${row.currency},
      ${row.callbackTokenHash}, ${row.nextCheckAt}, ${row.startedByPersonId}::uuid)`);
}

export async function payment(tx: Tx, id: string, forUpdate = false): Promise<PaymentRow | null> {
  const { rows } = await tx.execute<RawPayment>(sql`
    SELECT ${paymentColumns} FROM public.payments p WHERE p.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toPayment(rows[0]) : null;
}

/** The latest attempt of each request. */
export async function latestPayments(
  tx: Tx,
  requestIds: readonly string[],
): Promise<Map<string, PaymentRow>> {
  if (requestIds.length === 0) return new Map();
  const { rows } = await tx.execute<RawPayment>(sql`
    SELECT DISTINCT ON (p.request_id) ${paymentColumns} FROM public.payments p
    WHERE p.request_id = ANY (${`{${requestIds.join(",")}}`}::uuid[])
    ORDER BY p.request_id, p.id DESC`);
  return new Map(rows.map((r) => [r.request_id, toPayment(r)]));
}

export async function pendingOfRequest(tx: Tx, requestId: string): Promise<PaymentRow | null> {
  const { rows } = await tx.execute<RawPayment>(sql`
    SELECT ${paymentColumns} FROM public.payments p
    WHERE p.request_id = ${requestId}::uuid AND p.status = 'pending'`);
  return rows[0] ? toPayment(rows[0]) : null;
}

export async function updatePayment(
  tx: Tx,
  id: string,
  next: {
    status?: MemberPaymentStatus;
    providerReference?: string | null;
    paymentReference?: string | null;
    appSwitchUrl?: string | null;
    paidAt?: Date | null;
    errorCode?: string | null;
    receiptNumber?: number | null;
    paidByPersonId?: string | null;
    voucherId?: string | null;
    lastCheckedAt?: Date | null;
    nextCheckAt?: Date | null;
    acknowledgedAt?: Date | null;
    attentionAt?: Date | null;
  },
): Promise<void> {
  const keep = <K extends keyof typeof next>(key: K, column: string, cast: string) =>
    key in next ? sql`${next[key] ?? null}::${sql.raw(cast)}` : sql.raw(column);
  await tx.execute(sql`
    UPDATE public.payments SET
      status = coalesce(${next.status ?? null}, status),
      provider_reference = ${keep("providerReference", "provider_reference", "text")},
      payment_reference = ${keep("paymentReference", "payment_reference", "text")},
      app_switch_url = ${keep("appSwitchUrl", "app_switch_url", "text")},
      paid_at = ${keep("paidAt", "paid_at", "timestamptz")},
      error_code = ${keep("errorCode", "error_code", "text")},
      receipt_number = ${keep("receiptNumber", "receipt_number", "integer")},
      paid_by_person_id = ${keep("paidByPersonId", "paid_by_person_id", "uuid")},
      voucher_id = ${keep("voucherId", "voucher_id", "uuid")},
      last_checked_at = ${keep("lastCheckedAt", "last_checked_at", "timestamptz")},
      next_check_at = ${keep("nextCheckAt", "next_check_at", "timestamptz")},
      acknowledged_at = ${keep("acknowledgedAt", "acknowledged_at", "timestamptz")},
      attention_at = ${keep("attentionAt", "attention_at", "timestamptz")}
    WHERE id = ${id}::uuid`);
}

/** The next receipt number of the club, under the series row's lock (gapless per club). */
export async function nextReceiptNumber(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ number: number }>(sql`
    INSERT INTO public.payment_receipt_series AS s (club_id, next_number)
    VALUES (${clubId}::uuid, 2)
    ON CONFLICT (club_id) DO UPDATE SET next_number = s.next_number + 1
    RETURNING s.next_number - 1 AS number`);
  return rows[0]!.number;
}

/** A payment's club and ID by its callback token's hash (a system read across clubs). */
export async function paymentByTokenHash(
  tx: Tx,
  hash: string,
): Promise<{ id: string; clubId: string } | null> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.payments WHERE callback_token_hash = ${hash}`);
  return rows[0] ? { id: rows[0].id, clubId: rows[0].club_id } : null;
}

/** Attempts to ask the provider about now, longest due first (a system read across clubs). */
export async function duePayments(
  tx: Tx,
  now: Date,
  limit: number,
): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.payments
    WHERE next_check_at <= ${now}
    ORDER BY next_check_at LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

export interface ClubPaymentRow extends PaymentRow {
  description: string;
  personId: string;
  payerPersonId: string | null;
}

/** The club's attempts, newest first (keyset by ID). */
export async function clubPayments(
  tx: Tx,
  query: {
    status: MemberPaymentStatus | null;
    method: MemberPaymentMethod | null;
    cursor: string | null;
    limit: number;
  },
): Promise<ClubPaymentRow[]> {
  const { rows } = await tx.execute<
    RawPayment & { description: string; person_id: string; payer_person_id: string | null }
  >(sql`
    SELECT ${paymentColumns}, r.description, r.person_id, r.payer_person_id
    FROM public.payments p JOIN public.payment_requests r ON r.id = p.request_id
    WHERE p.club_id = app.current_club_id()
      ${query.status ? sql`AND p.status = ${query.status}` : sql``}
      ${query.method ? sql`AND p.method = ${query.method}` : sql``}
      ${query.cursor ? sql`AND p.id < ${query.cursor}::uuid` : sql``}
    ORDER BY p.id DESC LIMIT ${query.limit}`);
  return rows.map((r) => ({
    ...toPayment(r),
    description: r.description,
    personId: r.person_id,
    payerPersonId: r.payer_person_id,
  }));
}

// --- Refunds -------------------------------------------------------------------------------

export interface RefundRow {
  id: string;
  clubId: string;
  paymentId: string;
  amountMinor: number;
  status: RefundStatus;
  providerReference: string | null;
  reason: string;
  errorCode: string | null;
  byPersonId: string | null;
  refundedAt: Date | null;
  voucherId: string | null;
  nextCheckAt: Date | null;
  acknowledgedAt: Date | null;
  attentionAt: Date | null;
  createdAt: Date;
}

type RawRefund = {
  id: string;
  club_id: string;
  payment_id: string;
  amount_minor: number;
  status: RefundStatus;
  provider_reference: string | null;
  reason: string;
  error_code: string | null;
  by_person_id: string | null;
  refunded_at: Date | null;
  voucher_id: string | null;
  next_check_at: Date | null;
  acknowledged_at: Date | null;
  attention_at: Date | null;
  created_at: Date;
};

const refundColumns = sql.raw(`f.id, f.club_id, f.payment_id, f.amount_minor, f.status,
  f.provider_reference, f.reason, f.error_code, f.by_person_id, f.refunded_at, f.voucher_id,
  f.next_check_at, f.acknowledged_at, f.attention_at, f.created_at`);

const toRefund = (r: RawRefund): RefundRow => ({
  id: r.id,
  clubId: r.club_id,
  paymentId: r.payment_id,
  amountMinor: r.amount_minor,
  status: r.status,
  providerReference: r.provider_reference,
  reason: r.reason,
  errorCode: r.error_code,
  byPersonId: r.by_person_id,
  refundedAt: iso(r.refunded_at),
  voucherId: r.voucher_id,
  nextCheckAt: iso(r.next_check_at),
  acknowledgedAt: iso(r.acknowledged_at),
  attentionAt: iso(r.attention_at),
  createdAt: new Date(r.created_at),
});

export async function insertRefund(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    paymentId: string;
    providerReference: string;
    callbackTokenHash: string;
    nextCheckAt: Date;
    amountMinor: number;
    reason: string;
    byPersonId: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.payment_refunds (id, club_id, payment_id, provider_reference,
      callback_token_hash, next_check_at, amount_minor, reason, by_person_id)
    VALUES (${row.id}::uuid, ${row.clubId}::uuid, ${row.paymentId}::uuid, ${row.providerReference},
      ${row.callbackTokenHash}, ${row.nextCheckAt}, ${row.amountMinor}, ${row.reason},
      ${row.byPersonId}::uuid)`);
}

/** A refund's club and ID by its callback token's hash (a system read across clubs). */
export async function refundByTokenHash(
  tx: Tx,
  hash: string,
): Promise<{ id: string; clubId: string } | null> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.payment_refunds WHERE callback_token_hash = ${hash}`);
  return rows[0] ? { id: rows[0].id, clubId: rows[0].club_id } : null;
}

export async function refund(tx: Tx, id: string, forUpdate = false): Promise<RefundRow | null> {
  const { rows } = await tx.execute<RawRefund>(sql`
    SELECT ${refundColumns} FROM public.payment_refunds f WHERE f.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toRefund(rows[0]) : null;
}

/** The refunds of these attempts, oldest first. */
export async function refundsOf(
  tx: Tx,
  paymentIds: readonly string[],
): Promise<Map<string, RefundRow[]>> {
  const out = new Map<string, RefundRow[]>();
  if (paymentIds.length === 0) return out;
  const { rows } = await tx.execute<RawRefund>(sql`
    SELECT ${refundColumns} FROM public.payment_refunds f
    WHERE f.payment_id = ANY (${`{${paymentIds.join(",")}}`}::uuid[])
    ORDER BY f.payment_id, f.id`);
  for (const r of rows) out.set(r.payment_id, [...(out.get(r.payment_id) ?? []), toRefund(r)]);
  return out;
}

export async function updateRefund(
  tx: Tx,
  id: string,
  next: {
    status?: RefundStatus;
    providerReference?: string | null;
    errorCode?: string | null;
    refundedAt?: Date | null;
    voucherId?: string | null;
    nextCheckAt?: Date | null;
    acknowledgedAt?: Date | null;
    attentionAt?: Date | null;
  },
): Promise<void> {
  const keep = <K extends keyof typeof next>(key: K, column: string, cast: string) =>
    key in next ? sql`${next[key] ?? null}::${sql.raw(cast)}` : sql.raw(column);
  await tx.execute(sql`
    UPDATE public.payment_refunds SET
      status = coalesce(${next.status ?? null}, status),
      provider_reference = ${keep("providerReference", "provider_reference", "text")},
      error_code = ${keep("errorCode", "error_code", "text")},
      refunded_at = ${keep("refundedAt", "refunded_at", "timestamptz")},
      voucher_id = ${keep("voucherId", "voucher_id", "uuid")},
      next_check_at = ${keep("nextCheckAt", "next_check_at", "timestamptz")},
      acknowledged_at = ${keep("acknowledgedAt", "acknowledged_at", "timestamptz")},
      attention_at = ${keep("attentionAt", "attention_at", "timestamptz")}
    WHERE id = ${id}::uuid`);
}

/** Refunds to ask the provider about now, longest due first (a system read across clubs). */
export async function dueRefunds(
  tx: Tx,
  now: Date,
  limit: number,
): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.payment_refunds
    WHERE next_check_at <= ${now}
    ORDER BY next_check_at LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

// --- The club and "Mina betalningar" -------------------------------------------------------

export async function clubInfo(
  tx: Tx,
): Promise<{ name: string; organisationNumber: string | null; timeZone: string }> {
  const { rows } = await tx.execute<{
    name: string;
    organization_number: string | null;
    time_zone: string;
  }>(sql`
    SELECT name, organization_number, time_zone FROM public.clubs
    WHERE id = app.current_club_id()`);
  const r = rows[0]!;
  return { name: r.name, organisationNumber: r.organization_number, timeZone: r.time_zone };
}

export interface MyRequestRow extends RequestRow {
  clubName: string;
  payment: {
    id: string;
    method: MemberPaymentMethod;
    status: MemberPaymentStatus;
    amountMinor: number;
    createdAt: Date;
    paidAt: Date | null;
    errorCode: string | null;
    appSwitchUrl: string | null;
    receiptNumber: number | null;
    refundedMinor: number;
    startedByPersonId: string | null;
  } | null;
}

/** The caller's and their wards' requests across clubs (app.my_payment_requests), newest first. */
export async function myRequests(
  tx: Tx,
  cursor: string | null,
  limit: number,
): Promise<MyRequestRow[]> {
  const { rows } = await tx.execute<
    RawRequest & {
      request_id: string;
      club_name: string;
      payment_id: string | null;
      payment_method: MemberPaymentMethod | null;
      payment_status: MemberPaymentStatus | null;
      payment_amount_minor: number | null;
      payment_created_at: Date | null;
      payment_paid_at: Date | null;
      payment_error_code: string | null;
      payment_app_switch_url: string | null;
      payment_receipt_number: number | null;
      payment_refunded_minor: string | number | null;
      payment_started_by: string | null;
    }
  >(sql`
    SELECT request_id, request_id AS id, club_id, club_name, purpose, resource_id, event_id,
      description, person_id, payer_person_id, amount_minor, currency, due_at, status, paid_at,
      NULL::timestamptz AS cancelled_at, NULL::uuid AS voucher_id, created_at, payment_id,
      payment_method, payment_status, payment_amount_minor, payment_created_at, payment_paid_at,
      payment_error_code, payment_app_switch_url, payment_receipt_number, payment_refunded_minor,
      payment_started_by
    FROM app.my_payment_requests(${cursor}::uuid, ${limit})`);
  return rows
    .map((r) => ({
      ...toRequest(r),
      clubName: r.club_name,
      payment: r.payment_id
        ? {
            id: r.payment_id,
            method: r.payment_method!,
            status: r.payment_status!,
            amountMinor: r.payment_amount_minor!,
            createdAt: new Date(r.payment_created_at!),
            paidAt: iso(r.payment_paid_at),
            errorCode: r.payment_error_code,
            appSwitchUrl: r.payment_app_switch_url,
            receiptNumber: r.payment_receipt_number,
            refundedMinor: Number(r.payment_refunded_minor ?? 0),
            startedByPersonId: r.payment_started_by,
          }
        : null,
    }))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, limit);
}

/** Refunded sums (pending and done) of these attempts. */
export async function refundedSums(
  tx: Tx,
  paymentIds: readonly string[],
): Promise<Map<string, number>> {
  if (paymentIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ payment_id: string; sum: string }>(sql`
    SELECT payment_id, sum(amount_minor) AS sum FROM public.payment_refunds
    WHERE payment_id = ANY (${`{${paymentIds.join(",")}}`}::uuid[]) AND status <> 'failed'
    GROUP BY payment_id`);
  return new Map(rows.map((r) => [r.payment_id, Number(r.sum)]));
}

/** The stored PDF of a payment's receipt, or of one of its refunds (P3.9). */
export async function receiptDocument(
  tx: Tx,
  paymentId: string,
  refundId: string | null,
): Promise<string | null> {
  const { rows } = await tx.execute<{ object_key: string }>(sql`
    SELECT object_key FROM public.payment_receipt_documents
    WHERE payment_id = ${paymentId}::uuid AND refund_id IS NOT DISTINCT FROM ${refundId}::uuid`);
  return rows[0]?.object_key ?? null;
}
