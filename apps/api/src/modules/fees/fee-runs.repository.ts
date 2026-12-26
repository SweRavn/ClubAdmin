// SPDX-License-Identifier: AGPL-3.0-only
// A fee run's drafts and its state (P3.10 part B, ADR 0065, #29). A draft
// holds IDs and amounts; it is deleted in the transaction that writes its
// invoice, so what is left is what remains to be sent.
import { sql, type Tx } from "@laganda/db";
import type { FeeInvoiceRunStatus } from "@laganda/shared";

import type { RunDraft } from "./fees.service.ts";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
/** Drafts per INSERT. */
const INSERT_ROWS = 1000;

export type DraftLineJson = RunDraft["lines"][number];

/** A line of someone nobody can pay for: the person and the fee, no amounts. */
export type UnpaidLineJson = Pick<DraftLineJson, "personId" | "planId">;

export async function openRuns(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.fee_invoice_runs
    WHERE club_id = app.current_club_id() AND status <> 'confirmed'`);
  return rows[0]?.n ?? 0;
}

export async function updateRun(
  tx: Tx,
  id: string,
  v: {
    status: FeeInvoiceRunStatus;
    errorCode?: string | null;
    progress?: number;
    verified?: boolean;
    byPersonId?: string;
    computed?: {
      invoiceCount: number;
      totalMinor: number;
      alreadyInvoiced: number;
      exempted: number;
      digest: string;
    };
  },
): Promise<void> {
  const c = v.computed;
  await tx.execute(sql`
    UPDATE public.fee_invoice_runs SET status = ${v.status},
      error_code = CASE WHEN ${v.errorCode !== undefined} THEN ${v.errorCode ?? null}
        ELSE error_code END,
      progress = coalesce(${v.progress ?? null}::int, progress),
      verified_at = CASE ${v.verified ?? null}::boolean WHEN true THEN now()
        WHEN false THEN NULL ELSE verified_at END,
      by_person_id = coalesce(${v.byPersonId ?? null}::uuid, by_person_id),
      invoice_count = coalesce(${c?.invoiceCount ?? null}::int, invoice_count),
      total_minor = coalesce(${c?.totalMinor ?? null}::bigint, total_minor),
      already_invoiced = coalesce(${c?.alreadyInvoiced ?? null}::int, already_invoiced),
      exempted = coalesce(${c?.exempted ?? null}::int, exempted),
      digest = coalesce(${c?.digest ?? null}, digest)
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

/** The run is sent: what it says it sent is what its invoices add up to. */
export async function finishRun(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoice_runs r SET status = 'confirmed', error_code = NULL,
      invoice_count = x.n, progress = x.n, total_minor = x.total
    FROM (SELECT count(*)::int AS n, coalesce(sum(total_minor), 0) AS total
          FROM public.fee_invoices WHERE run_id = ${id}::uuid AND kind = 'invoice') x
    WHERE r.club_id = app.current_club_id() AND r.id = ${id}::uuid`);
}

export async function deleteRun(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.fee_invoice_runs
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid AND status <> 'confirmed'`);
}

export interface NewDraft {
  position: number;
  batch: number | null;
  payerPersonId: string | null;
  dueDate: string | null;
  totalMinor: number;
  creditMinor: number;
  lines: readonly (DraftLineJson | UnpaidLineJson)[];
}

/** Replaces the run's drafts. */
export async function replaceDrafts(
  tx: Tx,
  runId: string,
  drafts: readonly NewDraft[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.fee_run_drafts
    WHERE club_id = app.current_club_id() AND run_id = ${runId}::uuid`);
  for (let i = 0; i < drafts.length; i += INSERT_ROWS) {
    const rows = JSON.stringify(drafts.slice(i, i + INSERT_ROWS));
    await tx.execute(sql`
      INSERT INTO public.fee_run_drafts (club_id, run_id, position, batch, payer_person_id,
        due_date, total_minor, credit_minor, lines)
      SELECT app.current_club_id(), ${runId}::uuid, d.position, d.batch, d."payerPersonId",
        d."dueDate", d."totalMinor", d."creditMinor", d.lines
      FROM jsonb_to_recordset(${rows}::jsonb) AS d(position integer, batch integer,
        "payerPersonId" uuid, "dueDate" date, "totalMinor" bigint, "creditMinor" bigint,
        lines jsonb)`);
  }
}

export interface DraftRow extends RunDraft {
  id: string;
  batch: number;
}

/** The drafts of the run's next batch, in the invoices' order; none: all are written. */
export async function nextBatch(tx: Tx, runId: string): Promise<DraftRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    batch: number;
    payer_person_id: string;
    due_date: string;
    total: string;
    lines: DraftLineJson[];
  }>(sql`
    SELECT id, batch, payer_person_id, due_date::text AS due_date, total_minor::text AS total, lines
    FROM public.fee_run_drafts
    WHERE club_id = app.current_club_id() AND run_id = ${runId}::uuid AND batch = (
      SELECT min(batch) FROM public.fee_run_drafts
      WHERE club_id = app.current_club_id() AND run_id = ${runId}::uuid AND batch IS NOT NULL)
    ORDER BY position`);
  return rows.map((r) => ({
    id: r.id,
    batch: r.batch,
    payerPersonId: r.payer_person_id,
    dueDate: r.due_date,
    totalMinor: Number(r.total),
    lines: r.lines,
  }));
}

export async function deleteDrafts(tx: Tx, ids: readonly string[]): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.fee_run_drafts
    WHERE club_id = app.current_club_id() AND id = ANY (${uuids(ids)}::uuid[])`);
}

export interface DraftListRow {
  id: string;
  payerPersonId: string | null;
  dueDate: string | null;
  totalMinor: number;
  creditMinor: number;
  lines: (Partial<DraftLineJson> & UnpaidLineJson)[];
}

/** A page of a run's drafts in the invoices' order, or of those nobody can pay for. */
export async function drafts(
  tx: Tx,
  f: { runId: string; withoutPayer: boolean; cursor: string | null; limit: number },
): Promise<DraftListRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    payer_person_id: string | null;
    due_date: string | null;
    total: string;
    credit: string;
    lines: DraftListRow["lines"];
  }>(sql`
    SELECT id, payer_person_id, due_date::text AS due_date, total_minor::text AS total,
      credit_minor::text AS credit, lines
    FROM public.fee_run_drafts
    WHERE club_id = app.current_club_id() AND run_id = ${f.runId}::uuid
      AND position > coalesce((SELECT position FROM public.fee_run_drafts
        WHERE club_id = app.current_club_id() AND id = ${f.cursor}::uuid AND run_id = ${f.runId}::uuid),
        ${f.withoutPayer ? sql`-2147483648` : sql`0`})
      ${f.withoutPayer ? sql`AND position < 0` : sql``}
    ORDER BY position LIMIT ${f.limit}`);
  return rows.map((r) => ({
    id: r.id,
    payerPersonId: r.payer_person_id,
    dueDate: r.due_date,
    totalMinor: Number(r.total),
    creditMinor: Number(r.credit),
    lines: r.lines,
  }));
}

/** Wakes the job for a run (one waiting job per run). */
export async function enqueueRun(tx: Tx, clubId: string, runId: string): Promise<void> {
  await tx.execute(sql`
    SELECT graphile_worker.add_job('fees:run',
      json_build_object('clubId', ${clubId}::text, 'runId', ${runId}::text),
      job_key := ${`fees:run:${runId}`}, max_attempts := 5)`);
}

// --- The export (#30) --------------------------------------------------------------------

export interface InvoiceExportRow {
  invoiceId: string;
  lineKey: string;
  kind: "invoice" | "credit_note";
  number: number;
  creditedNumber: number | null;
  issueDate: string;
  dueDate: string;
  description: string;
  groupName: string | null;
  vatCode: string;
  currency: string;
  amountMinor: number;
  vatMinor: number;
  status: string;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  reminderFeeMinor: number;
}

/**
 * Invoices and credit notes issued in a period with their lines summed per
 * fee, group and VAT code (fee_invoices_issue_date_idx; keyset by invoice).
 */
export async function invoicesForExport(
  tx: Tx,
  f: { from: string; to: string; after: { date: string; id: string } | null; limit: number },
): Promise<InvoiceExportRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    line_key: string;
    kind: "invoice" | "credit_note";
    number: number;
    credited_number: number | null;
    issue_date: string;
    due_date: string;
    description: string;
    group_name: string | null;
    vat_code: string;
    currency: string;
    amount: string;
    vat: string;
    status: string;
    total: string;
    paid: string;
    credited: string;
    reminder_fee: number;
  }>(sql`
    WITH page AS (
      SELECT * FROM public.fee_invoices
      WHERE club_id = app.current_club_id()
        AND issue_date BETWEEN ${f.after?.date ?? f.from}::date AND ${f.to}::date
        AND (${f.after?.id ?? null}::uuid IS NULL
          OR (issue_date, id) > (${f.after?.date ?? f.from}::date, ${f.after?.id ?? null}::uuid))
      ORDER BY issue_date, id LIMIT ${f.limit})
    SELECT i.id, min(l.id::text) AS line_key, i.kind, i.number, c.number AS credited_number,
      i.issue_date::text AS issue_date, i.due_date::text AS due_date, l.description,
      g.name AS group_name, l.vat_code, i.currency, sum(l.amount_minor)::text AS amount,
      sum(l.vat_minor)::text AS vat, i.status, i.total_minor::text AS total,
      i.paid_minor::text AS paid, i.credited_minor::text AS credited,
      i.reminder_fee_minor AS reminder_fee
    FROM page i
    JOIN public.fee_invoice_lines l ON l.invoice_id = i.id
    LEFT JOIN public.fee_invoices c ON c.id = i.credits_invoice_id
    LEFT JOIN public.groups g ON g.id = l.group_id
    GROUP BY i.id, i.kind, i.number, c.number, i.issue_date, i.due_date, l.description, g.id,
      g.name, l.vat_code, i.currency, i.status, i.total_minor, i.paid_minor, i.credited_minor,
      i.reminder_fee_minor
    ORDER BY i.issue_date, i.id, line_key`);
  return rows.map((r) => ({
    invoiceId: r.id,
    lineKey: r.line_key,
    kind: r.kind,
    number: r.number,
    creditedNumber: r.credited_number,
    issueDate: r.issue_date,
    dueDate: r.due_date,
    description: r.description,
    groupName: r.group_name,
    vatCode: r.vat_code,
    currency: r.currency,
    amountMinor: Number(r.amount),
    vatMinor: Number(r.vat),
    status: r.status,
    totalMinor: Number(r.total),
    paidMinor: Number(r.paid),
    creditedMinor: Number(r.credited),
    reminderFeeMinor: r.reminder_fee,
  }));
}

export interface PaymentExportRow {
  id: string;
  number: number;
  paidOn: string;
  source: string;
  /** How a payment through the provider was made (a plugin's method). */
  method: string | null;
  currency: string;
  amountMinor: number;
  refund: boolean;
}

/** Payments and refunds of a period (fee_invoice_payments_paid_on_idx; keyset by date and ID). */
export async function paymentsForExport(
  tx: Tx,
  f: { from: string; to: string; after: { date: string; id: string } | null; limit: number },
): Promise<PaymentExportRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    number: number;
    paid_on: string;
    source: string;
    method: string | null;
    currency: string;
    amount: number;
    refund: boolean;
  }>(sql`
    SELECT p.id, i.number, p.paid_on::text AS paid_on, p.source, pay.method, i.currency,
      p.amount_minor AS amount, p.refund_id IS NOT NULL AS refund
    FROM public.fee_invoice_payments p
    JOIN public.fee_invoices i ON i.club_id = p.club_id AND i.id = p.invoice_id
    LEFT JOIN public.payments pay ON pay.id = p.payment_id
    WHERE p.club_id = app.current_club_id()
      AND p.paid_on BETWEEN ${f.after?.date ?? f.from}::date AND ${f.to}::date
      AND (${f.after?.id ?? null}::uuid IS NULL
        OR (p.paid_on, p.id) > (${f.after?.date ?? f.from}::date, ${f.after?.id ?? null}::uuid))
    ORDER BY p.paid_on, p.id LIMIT ${f.limit}`);
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    paidOn: r.paid_on,
    source: r.source,
    method: r.method,
    currency: r.currency,
    amountMinor: r.amount,
    refund: r.refund,
  }));
}
