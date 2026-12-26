// SPDX-License-Identifier: AGPL-3.0-only
// Member fees in the worker (P3.7, ADR 0065):
// - fees:render_pdf renders an invoice's, a credit note's or a reminder's
//   PDF once and stores it (the API hands out a short-lived link). Queued
//   for each document by the outbox handler (invoice.issued and
//   invoice.reminded); without S3 nothing is stored and there is no link.
// - fees:daily (06:13 UTC) tells payers a few days before the due date
//   (the club's setting) and marks unpaid invoices past their due date as
//   overdue once, publishing invoice.overdue (P3.18 reacts to it). Club by
//   club where there is work, from the index of pending invoices;
//   idempotent and catching up after downtime.
// - fees:retention (daily 05:49 UTC, the retention role): settled invoices,
//   their credit notes, lines, payments and reminders, with their PDFs,
//   seven years after the end of the calendar year they were settled in
//   (Bokföringslagen 7 kap. 2 §); runs left without invoices too. Open
//   invoices are never deleted.
// - fees:runs (every minute, P3.10): wakes the API's job for a run that
//   stopped in the middle (a restart), and deletes runs nobody confirmed
//   within a week.

import { createHash } from "node:crypto";

import { getCountryPack, isSupportedCountry, normalizeBankAccount } from "@laganda/country-packs";
import { type Database, outbox, type OutboxHandler, sql, type Tx } from "@laganda/db";
import { DEFAULT_LOCALE, localeOf } from "@laganda/i18n";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { DOMAIN_EVENTS, FEE_RUN_DRAFT_DAYS, localDate, z } from "@laganda/shared";
import type { Task } from "graphile-worker";

import { type FeeDocument, renderFeePdf } from "../fees-pdf.ts";
import { useClub } from "../notifications/recipients.ts";
import { visibleName } from "../presenters/mail-names.ts";

const RENDER = "fees:render_pdf";
const DAILY = "fees:daily";
/** Invoices per club and statement in the daily job (more wait for the next run). */
const DAILY_BATCH = 1000;

const RenderPayload = z.union([
  z.object({ clubId: z.uuid(), invoiceId: z.uuid() }),
  z.object({ clubId: z.uuid(), reminderId: z.uuid() }),
]);

/** Queues the PDFs of issued invoices, credit notes and reminders (a job each). */
export function feesDocumentsHandler(): OutboxHandler {
  return {
    name: "fees-documents",
    types: ["invoice.issued", "invoice.reminded"],
    async handle(event, tx) {
      if (event.type === "invoice.issued") {
        const { clubId, invoiceIds } = DOMAIN_EVENTS["invoice.issued"].parse(event.payload);
        await tx.execute(sql`
          SELECT graphile_worker.add_job(${RENDER},
            json_build_object('clubId', ${clubId}::uuid, 'invoiceId', x),
            job_key := 'fees:pdf:' || x, max_attempts := 10)
          FROM unnest(${`{${invoiceIds.join(",")}}`}::uuid[]) AS x`);
        return;
      }
      const { clubId, reminderIds } = DOMAIN_EVENTS["invoice.reminded"].parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${RENDER},
          json_build_object('clubId', ${clubId}::uuid, 'reminderId', x),
          job_key := 'fees:pdf:' || x, max_attempts := 10)
        FROM unnest(${`{${reminderIds.join(",")}}`}::uuid[]) AS x`);
    },
  };
}

type Address = { street?: string; postalCode?: string; city?: string } | null;

type InvoiceRow = {
  id: string;
  kind: "invoice" | "credit_note";
  number: number;
  payer_person_id: string;
  issue_date: string;
  due_date: string;
  reference: string | null;
  currency: string;
  total_minor: string;
  paid_minor: string;
  credited_minor: string;
  reminder_fee_minor: number;
  reason: string | null;
  bank_account_kind: "bankgiro" | "plusgiro" | "iban" | "no_account" | null;
  bank_account: string | null;
  pdf_object_key: string | null;
  club_name: string;
  organization_number: string | null;
  club_address: Address;
  club_email: string | null;
  country: string;
  default_locale: string;
  terms: string | null;
  credited_number: number | null;
  payer_address: Address;
  locale: string | null;
};

async function loadInvoice(tx: Tx, invoiceId: string): Promise<InvoiceRow | null> {
  const { rows } = await tx.execute<InvoiceRow>(sql`
    SELECT i.id, i.kind, i.number, i.payer_person_id, i.issue_date::text AS issue_date,
      i.due_date::text AS due_date, i.reference, i.currency, i.total_minor::text AS total_minor,
      i.paid_minor::text AS paid_minor, i.credited_minor::text AS credited_minor,
      i.reminder_fee_minor, i.reason, i.bank_account_kind, i.bank_account, i.pdf_object_key,
      c.name AS club_name, c.organization_number, c.address AS club_address, c.email AS club_email,
      c.country, c.default_locale, s.terms, cr.number AS credited_number,
      p.address AS payer_address,
      (SELECT a.locale FROM public.accounts a WHERE a.person_id = i.payer_person_id) AS locale
    FROM public.fee_invoices i
    JOIN public.clubs c ON c.id = i.club_id
    JOIN public.people p ON p.id = i.payer_person_id
    LEFT JOIN public.fee_settings s ON s.club_id = i.club_id
    LEFT JOIN public.fee_invoices cr ON cr.id = i.credits_invoice_id
    WHERE i.id = ${invoiceId}::uuid`);
  return rows[0] ?? null;
}

/** The document of an invoice or credit note (reminder: the reminder's facts on top). */
async function documentOf(
  tx: Tx,
  clubId: string,
  i: InvoiceRow,
): Promise<{ doc: FeeDocument; locale: ReturnType<typeof localeOf> }> {
  const { rows: lines } = await tx.execute<{
    person_id: string;
    description: string;
    period_start: string | null;
    period_end: string | null;
    instalment: number;
    instalments: number;
    amount_minor: number;
    vat_minor: number;
  }>(sql`
    SELECT person_id, description, period_start::text AS period_start,
      period_end::text AS period_end, instalment, instalments, amount_minor, vat_minor
    FROM public.fee_invoice_lines WHERE invoice_id = ${i.id}::uuid ORDER BY id`);
  // What the payer had left from earlier invoices, and what this one left them (P3.9).
  const { rows: credits } = await tx.execute<{ from_number: number | null; amount: number }>(sql`
    SELECT o.number AS from_number, -c.amount_minor::float8 AS amount
    FROM public.fee_payer_credits c
    JOIN public.fee_payer_credits k ON k.id = c.credit_id
    JOIN public.fee_invoices o ON o.id = k.invoice_id
    WHERE c.invoice_id = ${i.id}::uuid AND c.source = 'used'
    UNION ALL
    SELECT NULL, c.amount_minor::float8 FROM public.fee_payer_credits c
    WHERE c.invoice_id = ${i.id}::uuid AND c.credit_id IS NULL AND c.invoice_payment_id IS NOT NULL
    ORDER BY 1`);
  const names = new Map<string, string | null>();
  for (const id of new Set([i.payer_person_id, ...lines.map((l) => l.person_id)])) {
    names.set(id, await visibleName(tx, clubId, id));
  }
  const payerName = names.get(i.payer_person_id) ?? null;
  const pack = isSupportedCountry(i.country) ? getCountryPack(i.country) : null;
  const total = Number(i.total_minor);
  const paid = Number(i.paid_minor);
  const credited = Number(i.credited_minor);
  const doc: FeeDocument = {
    kind: i.kind,
    number: i.number,
    date: i.issue_date,
    dueDate: i.due_date,
    step: null,
    originalDueDate: null,
    creditedNumber: i.credited_number,
    reason: i.reason,
    currency: i.currency,
    seller: {
      name: i.club_name,
      organisationNumber: i.organization_number,
      address: i.club_address,
      email: i.club_email,
    },
    // A protected payer: neither name nor address on the document.
    buyer: { name: payerName, address: payerName ? i.payer_address : null },
    lines: lines.map((l) => ({
      description: l.description,
      person: names.get(l.person_id) ?? null,
      periodStart: l.period_start,
      periodEnd: l.period_end,
      instalment: l.instalment,
      instalments: l.instalments,
      amountMinor: l.amount_minor,
      vatMinor: l.vat_minor,
    })),
    totalMinor: total,
    vatMinor: lines.reduce((s, l) => s + l.vat_minor, 0),
    creditedMinor: credited,
    paidMinor: paid,
    creditsUsed: credits.flatMap((c) =>
      c.from_number === null ? [] : [{ fromNumber: c.from_number, amountMinor: c.amount }],
    ),
    creditKeptMinor: credits.reduce((s, c) => s + (c.from_number === null ? c.amount : 0), 0),
    leftMinor: Math.max(total - credited - paid, 0),
    reminderFeeMinor: i.reminder_fee_minor,
    toPayMinor: Math.max(total - credited + i.reminder_fee_minor - paid, 0),
    payment:
      i.bank_account_kind && i.bank_account
        ? {
            accountKind: i.bank_account_kind,
            account:
              i.bank_account_kind === "no_account"
                ? i.bank_account
                : (normalizeBankAccount(i.bank_account_kind, i.bank_account) ?? i.bank_account),
            referenceKind: pack?.invoicing?.reference.kind ?? null,
            reference: i.reference,
          }
        : null,
    terms: i.terms,
  };
  return { doc, locale: localeOf(i.locale) ?? localeOf(i.default_locale) };
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Renders and stores one document's PDF (once; a stored PDF is kept). */
export async function renderFeeDocument(
  db: Database,
  storage: Pick<ObjectStorage, "putObject"> | null,
  payload: z.infer<typeof RenderPayload>,
): Promise<"stored" | "exists" | "missing" | "no_storage"> {
  if (!storage) return "no_storage";
  return db.withSystem(RENDER, { clubId: payload.clubId }, async (tx) => {
    if ("invoiceId" in payload) {
      const invoice = await loadInvoice(tx, payload.invoiceId);
      if (!invoice) return "missing";
      if (invoice.pdf_object_key) return "exists";
      const { doc, locale } = await documentOf(tx, payload.clubId, invoice);
      const pdf = await renderFeePdf(doc, locale ?? DEFAULT_LOCALE);
      const key = `fees/${payload.clubId}/${invoice.id}.pdf`;
      await storage.putObject(key, pdf, "application/pdf");
      await tx.execute(sql`
        UPDATE public.fee_invoices SET pdf_object_key = ${key}, pdf_sha256 = ${sha256(pdf)}
        WHERE id = ${invoice.id}::uuid`);
      return "stored";
    }
    const { rows } = await tx.execute<{
      invoice_id: string;
      step: number;
      sent_on: string;
      due_date: string;
      balance_minor: string;
      fees: number;
      pdf_object_key: string | null;
    }>(sql`
      SELECT r.invoice_id, r.step, r.sent_on::text AS sent_on, r.due_date::text AS due_date,
        r.balance_minor::text AS balance_minor, r.pdf_object_key,
        (SELECT coalesce(sum(o.fee_minor), 0)::integer FROM public.fee_invoice_reminders o
         WHERE o.invoice_id = r.invoice_id AND o.step <= r.step) AS fees
      FROM public.fee_invoice_reminders r WHERE r.id = ${payload.reminderId}::uuid`);
    const reminder = rows[0];
    if (!reminder) return "missing";
    if (reminder.pdf_object_key) return "exists";
    const invoice = await loadInvoice(tx, reminder.invoice_id);
    if (!invoice) return "missing";
    const { doc, locale } = await documentOf(tx, payload.clubId, invoice);
    const left = Number(reminder.balance_minor);
    const pdf = await renderFeePdf(
      {
        ...doc,
        kind: "reminder",
        date: reminder.sent_on,
        dueDate: reminder.due_date,
        step: reminder.step,
        originalDueDate: invoice.due_date,
        leftMinor: left,
        reminderFeeMinor: reminder.fees,
        toPayMinor: left + reminder.fees,
      },
      locale ?? DEFAULT_LOCALE,
    );
    const key = `fees/${payload.clubId}/${invoice.id}-r${reminder.step}.pdf`;
    await storage.putObject(key, pdf, "application/pdf");
    await tx.execute(sql`
      UPDATE public.fee_invoice_reminders SET pdf_object_key = ${key}, pdf_sha256 = ${sha256(pdf)}
      WHERE id = ${payload.reminderId}::uuid`);
    return "stored";
  });
}

export function renderFeePdfTask(db: Database, storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const p = RenderPayload.parse(payload);
    const result = await renderFeeDocument(db, storage, p);
    if (result === "no_storage") {
      helpers.logger.info("fees: no object storage, the PDF is not stored", p);
    }
  };
}

/**
 * The daily work: friendly notices before the due date (the club's days;
 * none when off) and the overdue mark, each once per invoice.
 */
export async function runFeesDaily(
  db: Database,
  now: Date,
): Promise<{ notices: number; overdue: number }> {
  // Clubs with pending invoices due within the longest notice period (30 days).
  const horizon = new Date(now.getTime() + 31 * 86_400_000).toISOString().slice(0, 10);
  const { rows: clubs } = await db.withSystem(DAILY, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT DISTINCT i.club_id FROM public.fee_invoices i
      WHERE i.kind = 'invoice' AND i.status IN ('open', 'partly_paid') AND i.overdue_at IS NULL
        AND i.due_date <= ${horizon}::date`),
  );
  let notices = 0;
  let overdue = 0;
  for (const { club_id: clubId } of clubs) {
    const result = await db.withSystem(DAILY, { clubId }, async (tx) => {
      const { rows: facts } = await tx.execute<{ time_zone: string; days: number | null }>(sql`
        SELECT c.time_zone, CASE WHEN s.id IS NULL THEN 3 ELSE s.due_notice_days END AS days
        FROM public.clubs c LEFT JOIN public.fee_settings s ON s.club_id = c.id
        WHERE c.id = ${clubId}::uuid`);
      const fact = facts[0];
      if (!fact) return { notices: 0, overdue: 0 };
      const today = localDate(now, fact.time_zone);
      const { rows: late } = await tx.execute<{ id: string }>(sql`
        UPDATE public.fee_invoices i SET overdue_at = ${now.toISOString()}::timestamptz
        WHERE i.id IN (
          SELECT x.id FROM public.fee_invoices x
          WHERE x.club_id = ${clubId}::uuid AND x.kind = 'invoice'
            AND x.status IN ('open', 'partly_paid') AND x.overdue_at IS NULL
            AND x.due_date < ${today}::date
          ORDER BY x.due_date LIMIT ${DAILY_BATCH})
        RETURNING i.id`);
      if (late.length > 0) {
        await outbox.publish(tx, "invoice.overdue", {
          clubId,
          invoiceIds: late.map((r) => r.id),
        });
      }
      let soon: { id: string }[] = [];
      if (fact.days !== null) {
        ({ rows: soon } = await tx.execute<{ id: string }>(sql`
          UPDATE public.fee_invoices i SET due_notice_sent_at = ${now.toISOString()}::timestamptz
          WHERE i.id IN (
            SELECT x.id FROM public.fee_invoices x
            WHERE x.club_id = ${clubId}::uuid AND x.kind = 'invoice'
              AND x.status IN ('open', 'partly_paid') AND x.overdue_at IS NULL
              AND x.due_notice_sent_at IS NULL AND x.due_date >= ${today}::date
              AND x.due_date <= ${today}::date + ${fact.days}::integer
              -- Not for an invoice issued within the notice period (just told of it).
              AND x.issue_date < ${today}::date - 1
            ORDER BY x.due_date LIMIT ${DAILY_BATCH})
          RETURNING i.id`));
        if (soon.length > 0) {
          await outbox.publish(tx, "invoice.due_soon", {
            clubId,
            invoiceIds: soon.map((r) => r.id),
          });
        }
      }
      return { notices: soon.length, overdue: late.length };
    });
    notices += result.notices;
    overdue += result.overdue;
  }
  return { notices, overdue };
}

export function feesDailyTask(db: Database): Task {
  return async (_payload, helpers) => {
    const result = await runFeesDaily(db, new Date());
    if (result.notices + result.overdue > 0) helpers.logger.info("fees: daily", result);
  };
}

const RUNS = "fees:runs";
/** A run whose job has not said anything for this long has lost it. */
const RUN_STALLED_MS = 3 * 60_000;

/**
 * Fee runs (P3.10, ADR 0065): the API's job computes and sends them; one
 * that a restart interrupted is taken up again (its batches are written
 * once whatever happens), and runs nobody confirmed are deleted with their
 * drafts. A run that failed on the way keeps its invoices and ends with
 * them; what was left of it is dropped, and the next run invoices those who
 * are missing.
 */
export async function runFeeRuns(
  db: Database,
  now: Date,
): Promise<{ woken: number; deleted: number }> {
  const stalled = new Date(now.getTime() - RUN_STALLED_MS).toISOString();
  const old = new Date(now.getTime() - FEE_RUN_DRAFT_DAYS * 86_400_000).toISOString();
  return db.withSystem(RUNS, {}, async (tx) => {
    const { rows } = await tx.execute<{ id: string; club_id: string; stalled: boolean }>(sql`
      SELECT id, club_id, status IN ('previewing', 'confirming') AS stalled
      FROM public.fee_invoice_runs
      WHERE status <> 'confirmed' AND (
        (status IN ('previewing', 'confirming') AND updated_at < ${stalled}::timestamptz)
        OR (status IN ('previewed', 'failed') AND updated_at < ${old}::timestamptz))
      ORDER BY club_id, id LIMIT 200`);
    let deleted = 0;
    for (const run of rows) {
      if (run.stalled) {
        await tx.execute(sql`
          SELECT graphile_worker.add_job('fees:run',
            json_build_object('clubId', ${run.club_id}::text, 'runId', ${run.id}::text),
            job_key := ${`fees:run:${run.id}`}, max_attempts := 5)`);
        continue;
      }
      await useClub(tx, run.club_id);
      const { rowCount } = await tx.execute(sql`
        DELETE FROM public.fee_invoice_runs
        WHERE id = ${run.id}::uuid AND status IN ('previewed', 'failed') AND verified_at IS NULL`);
      if (rowCount) deleted++;
      else {
        await tx.execute(sql`
          DELETE FROM public.fee_run_drafts WHERE run_id = ${run.id}::uuid
            AND club_id = ${run.club_id}::uuid`);
        await tx.execute(sql`
          UPDATE public.fee_invoice_runs r SET status = 'confirmed', invoice_count = x.n,
            progress = x.n, total_minor = x.total
          FROM (SELECT count(*)::int AS n, coalesce(sum(total_minor), 0) AS total
                FROM public.fee_invoices WHERE run_id = ${run.id}::uuid AND kind = 'invoice') x
          WHERE r.id = ${run.id}::uuid`);
      }
    }
    await tx.execute(sql`SELECT set_config('app.club_id', '', true)`);
    return { woken: rows.filter((r) => r.stalled).length, deleted };
  });
}

export function feesRunsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const result = await runFeeRuns(db, new Date());
    if (result.woken + result.deleted > 0) helpers.logger.info("fees: runs", result);
  };
}

const RETENTION = "fees:retention";
export const FEE_RETENTION_YEARS = 7;

/** The credits kept from these invoices with what they were used for, and what paid them. */
async function deleteCredits(tx: Tx, invoices: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.fee_payer_credits c
    WHERE c.credit_id IS NOT NULL AND (c.invoice_id = ANY (${invoices}::uuid[]) OR EXISTS (
      SELECT 1 FROM public.fee_payer_credits k
      WHERE k.id = c.credit_id AND k.invoice_id = ANY (${invoices}::uuid[])))`);
  await tx.execute(sql`
    DELETE FROM public.fee_payer_credits
    WHERE credit_id IS NULL AND invoice_id = ANY (${invoices}::uuid[])`);
}

/** Deletes settled fee records past their period, in batches (more the next day). */
export async function runFeesRetention(
  retentionDb: Database,
  storage: Pick<ObjectStorage, "deleteObject"> | null,
  now: Date,
): Promise<{ invoices: number }> {
  const cutoff = `${now.getUTCFullYear() - FEE_RETENTION_YEARS}-01-01`;
  const result = await retentionDb.withSystem(RETENTION, {}, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      WITH old AS (
        SELECT i.id FROM public.fee_invoices i
        WHERE i.kind = 'invoice' AND i.status IN ('paid', 'credited')
          AND i.updated_at < ${cutoff}::date AND i.issue_date < ${cutoff}::date
          AND NOT EXISTS (
            SELECT 1 FROM public.fee_invoice_payments p
            WHERE p.invoice_id = i.id AND p.updated_at >= ${cutoff}::date)
          AND NOT EXISTS (
            SELECT 1 FROM public.fee_invoices n
            WHERE n.credits_invoice_id = i.id AND n.updated_at >= ${cutoff}::date)
          -- Money the club still owes the payer from it, or paid back lately (P3.9).
          AND NOT EXISTS (
            SELECT 1 FROM public.fee_payer_credits c
            WHERE c.invoice_id = i.id AND c.credit_id IS NULL
              AND (c.remaining_minor > 0 OR c.updated_at >= ${cutoff}::date))
        LIMIT 2000)
      SELECT id FROM old
      UNION ALL
      SELECT n.id FROM public.fee_invoices n WHERE n.credits_invoice_id IN (SELECT id FROM old)`);
    if (rows.length === 0) return { invoices: 0, keys: [] as string[] };
    const list = `{${rows.map((r) => r.id).join(",")}}`;
    const { rows: objects } = await tx.execute<{ key: string }>(sql`
      SELECT pdf_object_key AS key FROM public.fee_invoices
      WHERE id = ANY (${list}::uuid[]) AND pdf_object_key IS NOT NULL
      UNION ALL
      SELECT pdf_object_key FROM public.fee_invoice_reminders
      WHERE invoice_id = ANY (${list}::uuid[]) AND pdf_object_key IS NOT NULL`);
    await tx.execute(
      sql`DELETE FROM public.fee_invoice_reminders WHERE invoice_id = ANY (${list}::uuid[])`,
    );
    await deleteCredits(tx, list);
    await tx.execute(
      sql`DELETE FROM public.fee_invoice_payments WHERE invoice_id = ANY (${list}::uuid[])`,
    );
    await tx.execute(
      sql`DELETE FROM public.fee_invoice_lines WHERE invoice_id = ANY (${list}::uuid[])`,
    );
    await tx.execute(sql`DELETE FROM public.fee_invoices WHERE id = ANY (${list}::uuid[])`);
    await tx.execute(sql`
      DELETE FROM public.fee_invoice_runs r
      WHERE r.created_at < ${cutoff}::date
        AND NOT EXISTS (SELECT 1 FROM public.fee_invoices i WHERE i.run_id = r.id)`);
    return { invoices: rows.length, keys: objects.map((o) => o.key) };
  });
  // The rows are gone: a PDF not deleted here is unreachable (no link leads to it).
  if (storage) for (const key of result.keys) await storage.deleteObject(key);
  return { invoices: result.invoices };
}

export function feesRetentionTask(
  retentionDb: Database | null,
  storage: ObjectStorage | null,
): Task {
  return async (_payload, helpers) => {
    if (!retentionDb) {
      helpers.logger.error("DATABASE_RETENTION_URL is not set: fees retention does nothing");
      return;
    }
    const result = await runFeesRetention(retentionDb, storage, new Date());
    helpers.logger.info("fees: retention", result);
  };
}
