// SPDX-License-Identifier: AGPL-3.0-only
// Member payments in the worker (P3.6, P3.9, ADR 0064).
//
// payments:render_receipt renders the PDF receipt of a paid payment or of a
// refund once and stores it (queued by the outbox handler for payment.paid
// and payment.refunded; the API hands out a short-lived link); without S3
// nothing is stored and there is no link.
//
// payments:retention (P3.6, ADR 0064): payment requests, their attempts and
// refunds are kept for seven years after the calendar year they ended in
// (Bokföringslagen 7 kap. 2 §; the receipts are accounting records), then
// deleted daily through the retention role. Open requests are never
// deleted; nor is a request with an attempt or refund inside the period,
// nor one a fee invoice still refers to (fees:retention deletes it first),
// nor one a team cash desk's share still refers to (accounting:retention
// deletes the share, its entries first). A request's duty buy-out (P3.9)
// and the receipts' PDFs go with it, and buy-outs marked by hand after the
// same period; neither while a cash desk's entry refers to the buy-out.

import { createHash } from "node:crypto";

import { type Database, type OutboxHandler, sql } from "@laganda/db";
import { DEFAULT_LOCALE, localeOf } from "@laganda/i18n";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { DOMAIN_EVENTS, localDate, z } from "@laganda/shared";
import type { Task } from "graphile-worker";

import { renderReceiptPdf } from "../payments-pdf.ts";
import { visibleName } from "../presenters/mail-names.ts";

const RENDER = "payments:render_receipt";
const RenderPayload = z.object({
  clubId: z.uuid(),
  paymentId: z.uuid(),
  refundId: z.uuid().nullable(),
});

/** Queues the receipt of each paid payment and each refund. */
export function paymentReceiptsHandler(): OutboxHandler {
  return {
    name: "payment-receipts",
    types: ["payment.paid", "payment.refunded"],
    async handle(event, tx) {
      const payload =
        event.type === "payment.paid"
          ? { ...DOMAIN_EVENTS["payment.paid"].parse(event.payload), refundId: null }
          : DOMAIN_EVENTS["payment.refunded"].parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${RENDER}, ${JSON.stringify(payload)}::json,
          job_key := ${`${RENDER}:${payload.refundId ?? payload.paymentId}`}, max_attempts := 10)`);
    },
  };
}

/** Renders and stores one receipt (once; a stored one is kept). */
export async function renderPaymentReceipt(
  db: Database,
  storage: Pick<ObjectStorage, "putObject"> | null,
  payload: z.infer<typeof RenderPayload>,
): Promise<"stored" | "exists" | "missing" | "no_storage"> {
  if (!storage) return "no_storage";
  const { clubId, paymentId, refundId } = payload;
  return db.withSystem(RENDER, { clubId }, async (tx) => {
    const { rows } = await tx.execute<{
      receipt_number: number;
      at: Date | string;
      amount_minor: number;
      currency: string;
      method: string;
      reference: string | null;
      payer: string;
      description: string;
      club_name: string;
      organization_number: string | null;
      time_zone: string;
      default_locale: string;
      locale: string | null;
      vat_invoice: number | null;
      stored: boolean;
    }>(sql`
      SELECT p.receipt_number, coalesce(f.refunded_at, p.paid_at) AS at,
        coalesce(f.amount_minor, p.amount_minor) AS amount_minor, p.currency, p.method,
        CASE WHEN f.id IS NULL THEN p.payment_reference ELSE f.provider_reference END AS reference,
        coalesce(p.paid_by_person_id, p.started_by_person_id, r.person_id) AS payer,
        r.description, c.name AS club_name, c.organization_number, c.time_zone, c.default_locale,
        (SELECT a.locale FROM public.accounts a
         WHERE a.person_id = coalesce(p.paid_by_person_id, p.started_by_person_id)) AS locale,
        (SELECT i.number FROM public.fee_invoices i
         WHERE i.payment_request_id = r.id AND EXISTS (
           SELECT 1 FROM public.fee_invoice_lines l
           WHERE l.invoice_id = i.id AND l.vat_minor <> 0)) AS vat_invoice,
        EXISTS (SELECT 1 FROM public.payment_receipt_documents d
          WHERE d.payment_id = p.id
            AND d.refund_id IS NOT DISTINCT FROM ${refundId}::uuid) AS stored
      FROM public.payments p
      JOIN public.payment_requests r ON r.id = p.request_id
      JOIN public.clubs c ON c.id = p.club_id
      LEFT JOIN public.payment_refunds f
        ON f.id = ${refundId}::uuid AND f.payment_id = p.id AND f.status = 'refunded'
      WHERE p.id = ${paymentId}::uuid AND p.status = 'paid' AND p.receipt_number IS NOT NULL
        AND (${refundId}::uuid IS NULL OR f.id IS NOT NULL)`);
    const row = rows[0];
    if (!row) return "missing";
    if (row.stored) return "exists";
    const pdf = await renderReceiptPdf(
      {
        kind: refundId ? "refund" : "payment",
        number: row.receipt_number,
        date: localDate(new Date(row.at), row.time_zone),
        club: { name: row.club_name, organisationNumber: row.organization_number },
        payer: await visibleName(tx, clubId, row.payer),
        description: row.description,
        amountMinor: row.amount_minor,
        currency: row.currency,
        method: row.method,
        reference: row.reference,
        vatInvoiceNumber: row.vat_invoice,
      },
      localeOf(row.locale) ?? localeOf(row.default_locale) ?? DEFAULT_LOCALE,
    );
    const key = `payments/${clubId}/${paymentId}${refundId ? `-${refundId}` : ""}.pdf`;
    await storage.putObject(key, pdf, "application/pdf");
    await tx.execute(sql`
      INSERT INTO public.payment_receipt_documents (club_id, payment_id, refund_id, object_key, sha256)
      VALUES (${clubId}::uuid, ${paymentId}::uuid, ${refundId}::uuid, ${key},
        ${createHash("sha256").update(pdf).digest("hex")})
      ON CONFLICT (payment_id, refund_id) DO NOTHING`);
    return "stored";
  });
}

export function renderReceiptTask(db: Database, storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const p = RenderPayload.parse(payload);
    const result = await renderPaymentReceipt(db, storage, p);
    if (result === "no_storage") {
      helpers.logger.info("payments: no object storage, the receipt is not stored", p);
    }
  };
}

const JOB = "payments:retention";
export const PAYMENT_RETENTION_YEARS = 7;

export async function runPaymentsRetention(
  retentionDb: Database,
  now: Date,
  storage: Pick<ObjectStorage, "deleteObject"> | null = null,
): Promise<{ requests: number; buyouts: number }> {
  const cutoff = `${now.getUTCFullYear() - PAYMENT_RETENTION_YEARS}-01-01`;
  const result = await retentionDb.withSystem(JOB, {}, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      SELECT r.id FROM public.payment_requests r
      WHERE r.status <> 'open'
        AND coalesce(r.paid_at, r.cancelled_at, r.created_at) < ${cutoff}::date
        AND NOT EXISTS (
          SELECT 1 FROM public.payments p
          WHERE p.request_id = r.id AND p.updated_at >= ${cutoff}::date)
        AND NOT EXISTS (
          SELECT 1 FROM public.payments p JOIN public.payment_refunds f ON f.payment_id = p.id
          WHERE p.request_id = r.id AND f.updated_at >= ${cutoff}::date)
        AND NOT EXISTS (SELECT 1 FROM public.fee_invoices i WHERE i.payment_request_id = r.id)
        -- A team cash desk's share refers to it until accounting:retention deletes the share.
        AND NOT EXISTS (
          SELECT 1 FROM public.cash_desk_contribution_shares s WHERE s.payment_request_id = r.id)
        -- So does the deposit of a duty bought out (P3.9).
        AND NOT EXISTS (
          SELECT 1 FROM public.duty_buyouts b JOIN public.cash_desk_entries e ON e.buyout_id = b.id
          WHERE b.payment_request_id = r.id)
      LIMIT 5000`);
    // Buy-outs marked by hand have no request: the same period from when they were paid.
    const manual = await tx.execute(sql`
      DELETE FROM public.duty_buyouts b
      WHERE b.source = 'manual' AND b.paid_on < ${cutoff}::date AND b.updated_at < ${cutoff}::date
        AND NOT EXISTS (SELECT 1 FROM public.cash_desk_entries e WHERE e.buyout_id = b.id)`);
    const byHand = manual.rowCount ?? 0;
    if (rows.length === 0) return { requests: 0, buyouts: byHand, keys: [] as string[] };
    const list = `{${rows.map((r) => r.id).join(",")}}`;
    const receipts = await tx.execute<{ object_key: string }>(sql`
      DELETE FROM public.payment_receipt_documents d USING public.payments p
      WHERE d.payment_id = p.id AND p.request_id = ANY (${list}::uuid[])
      RETURNING d.object_key`);
    const paid = await tx.execute(
      sql`DELETE FROM public.duty_buyouts WHERE payment_request_id = ANY (${list}::uuid[])`,
    );
    await tx.execute(sql`
      DELETE FROM public.payment_refunds f USING public.payments p
      WHERE f.payment_id = p.id AND p.request_id = ANY (${list}::uuid[])`);
    await tx.execute(sql`DELETE FROM public.payments WHERE request_id = ANY (${list}::uuid[])`);
    await tx.execute(sql`DELETE FROM public.payment_requests WHERE id = ANY (${list}::uuid[])`);
    return {
      requests: rows.length,
      buyouts: byHand + (paid.rowCount ?? 0),
      keys: receipts.rows.map((r) => r.object_key),
    };
  });
  // The rows are gone: a PDF not deleted here is unreachable (no link leads to it).
  if (storage) for (const key of result.keys) await storage.deleteObject(key);
  return { requests: result.requests, buyouts: result.buyouts };
}

export function paymentsRetentionTask(
  retentionDb: Database | null,
  storage: ObjectStorage | null = null,
): Task {
  return async (_payload, helpers) => {
    if (!retentionDb) {
      helpers.logger.error("DATABASE_RETENTION_URL is not set: payments retention does nothing");
      return;
    }
    const result = await runPaymentsRetention(retentionDb, new Date(), storage);
    helpers.logger.info("payments: retention", result);
  };
}
