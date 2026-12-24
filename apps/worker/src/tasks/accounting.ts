// SPDX-License-Identifier: AGPL-3.0-only
// The club's books in the worker: reopening requests that expire, and the
// retention of fiscal years and team cash desks (below).
//
// accounting:expire_reopenings (P3.5 decision 16), hourly as a system job:
// reopening requests of adopted years that waited 30 days for their
// signatures expire (the signers and the treasurers are told). Club by
// club where there is work; idempotent, catches up after downtime.
import {
  addDays,
  COUNTRY_PACKS,
  getCountryPack,
  isSupportedCountry,
  retentionCutoff,
  retentionPurgeDate,
} from "@laganda/country-packs";
import { audit, type Database, outbox, sql, type Tx } from "@laganda/db";
import type { Task } from "graphile-worker";

import { purgeBudget } from "./budgets.ts";

const JOB = "accounting:expire_reopenings";

export async function expireReopenings(db: Database): Promise<number> {
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT DISTINCT club_id FROM public.accounting_year_reopenings
      WHERE status = 'pending' AND expires_at <= now()`),
  );
  let expired = 0;
  for (const { club_id: clubId } of clubs) {
    expired += await db.withSystem(JOB, { clubId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        UPDATE public.accounting_year_reopenings SET status = 'expired', decided_at = now()
        WHERE club_id = ${clubId}::uuid AND status = 'pending' AND expires_at <= now()
        RETURNING id`);
      for (const row of rows) {
        await audit.record(tx, {
          action: "accounting.reopening.expired",
          resourceType: "accounting_year_reopening",
          resourceId: row.id,
          changedFields: ["status"],
        });
        await outbox.publish(tx, "accounting.reopening.decided", { clubId, reopeningId: row.id });
      }
      return rows.length;
    });
  }
  return expired;
}

export function expireReopeningsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const expired = await expireReopenings(db);
    if (expired > 0) helpers.logger.info("reopening requests expired", { expired });
  };
}

// accounting:retention (daily 03:37 UTC, the retention role; issues #28 and
// #37, ADR 0063 decision 12, ADR 0068): the club's books and its team cash
// desks are kept for the country pack's period (Sweden seven years after
// the end of the calendar year the fiscal year ended in, Norway five years
// after the fiscal year), then deleted.
// - Cash desks first, club by club: each desk's rows dated through the
//   club's cutoff (retentionCutoff: a day follows its fiscal year, or its
//   calendar year outside the books) go in one transaction per desk
//   (app.purge_cash_desk), a closed desk once nothing of it is left.
// - Fiscal years by their end (keyset): 90 days before a year's purge date
//   those who read the books are told once (they may export it as SIE; they
//   cannot stop it); on the date the whole year goes in one transaction
//   (app.purge_fiscal_year): vouchers, lines, attachments' links, series,
//   opening balances, adoptions and reopenings.
// - Budgets (P3.10, ADR 0076) the same time after their period, whole.
// - The documents attached to what was deleted (receipts) are deleted as
//   ADR 0049 deletes files (rows marked deleted, objects removed by
//   documents:delete_objects) when nothing else links them.
// Each purge is audited in its transaction (IDs, no counts: the log has
// those). Idempotent; catches up after downtime.

const RETENTION = "accounting:retention";
/** The notice to those who read the books comes this many days before the purge. */
export const PURGE_NOTICE_DAYS = 90;
const BATCH = 200;

/** The first day a fiscal year ending on the date is no longer kept, by the club's country pack. */
export function fiscalYearPurgeDate(country: string, endsOn: string): string | null {
  if (!isSupportedCountry(country)) return null;
  return retentionPurgeDate(getCountryPack(country).accounting.retention, endsOn);
}

interface CashDeskPurge {
  receipts: number;
  transfers: number;
  entries: number;
  reconciliations: number;
  shares: number;
  contributions: number;
  deskDeleted: boolean;
  documentIds: string[] | null;
}

interface FiscalYearPurge {
  attachments: number;
  lines: number;
  vouchers: number;
  openingBalances: number;
  adoptions: number;
  reopenings: number;
  documentIds: string[] | null;
}

export interface AccountingRetentionResult {
  noticed: number;
  fiscalYears: number;
  vouchers: number;
  cashDesks: number;
  cashDeskEntries: number;
  desksDeleted: number;
  documents: number;
  budgets: number;
}

/**
 * Marks the documents deleted (ADR 0049) that were linked to purged rows and
 * are linked nowhere else: files only, never a governing document, minutes,
 * a meeting's or a notice's document.
 */
async function deleteUnlinkedDocuments(
  tx: Tx,
  clubId: string,
  documentIds: readonly string[],
): Promise<number> {
  if (documentIds.length === 0) return 0;
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.documents d SET deleted_at = now()
    WHERE d.club_id = ${clubId}::uuid AND d.id = ANY (${`{${documentIds.join(",")}}`}::uuid[])
      AND d.deleted_at IS NULL AND d.kind = 'file' AND d.governing_status IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.accounting_voucher_attachments a WHERE a.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.cash_desk_entry_receipts r WHERE r.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.expense_claim_receipts x WHERE x.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.notice_attachments n WHERE n.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.meeting_minutes m WHERE m.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.budget_papers p WHERE p.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM public.agenda_item_documents i WHERE i.document_id = d.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.accounting_year_adoptions y
        WHERE y.minutes_document_id = d.id OR y.audit_report_document_id = d.id)
    RETURNING d.id`);
  if (rows.length === 0) return 0;
  await audit.recordMany(
    tx,
    rows.map((r) => ({
      action: "document.deleted" as const,
      resourceType: "document",
      resourceId: r.id,
    })),
  );
  for (let i = 0; i < rows.length; i += 1000) {
    await outbox.publish(tx, "documents.deleted", {
      clubId,
      documentIds: rows.slice(i, i + 1000).map((r) => r.id),
    });
  }
  return rows.length;
}

/** The names of what a purge deleted (the audit event's changed fields). */
const deleted = (counts: Record<string, unknown>) =>
  Object.entries(counts)
    .filter(([key, n]) => key !== "documentIds" && key !== "deskDeleted" && Number(n) > 0)
    .map(([key]) => key)
    .sort();

async function purgeCashDesks(
  retentionDb: Database,
  today: string,
  result: AccountingRetentionResult,
): Promise<void> {
  let after: string | null = null;
  for (;;) {
    // Clubs with a cash desk (cash_desks_club_idx), keyset by ID.
    const { rows: clubs } = await retentionDb.withSystem(RETENTION, {}, (tx) =>
      tx.execute<{ id: string; country: string }>(sql`
        SELECT c.id, c.country FROM public.clubs c
        WHERE (${after}::uuid IS NULL OR c.id > ${after}::uuid)
          AND EXISTS (SELECT 1 FROM public.cash_desks d WHERE d.club_id = c.id)
        ORDER BY c.id LIMIT ${BATCH}`),
    );
    if (clubs.length === 0) return;
    after = clubs.at(-1)!.id;
    for (const club of clubs) {
      if (!isSupportedCountry(club.country)) continue;
      const retention = getCountryPack(club.country).accounting.retention;
      const desks = await retentionDb.withSystem(RETENTION, { clubId: club.id }, async (tx) => {
        const { rows: years } = await tx.execute<{ starts_on: string; ends_on: string }>(sql`
          SELECT starts_on::text, ends_on::text FROM public.accounting_fiscal_years
          WHERE club_id = ${club.id}::uuid`);
        const cutoff = retentionCutoff(
          retention,
          today,
          years.map((y) => ({ startsOn: y.starts_on, endsOn: y.ends_on })),
        );
        if (cutoff === null) return { cutoff, ids: [] as string[] };
        // Desks with rows past the cutoff (each by its desk index), or closed.
        const { rows } = await tx.execute<{ id: string }>(sql`
          SELECT d.id FROM public.cash_desks d
          WHERE d.club_id = ${club.id}::uuid AND (
            EXISTS (SELECT 1 FROM public.cash_desk_entries e
              WHERE e.club_id = d.club_id AND e.desk_id = d.id AND e.entry_date <= ${cutoff}::date)
            OR EXISTS (SELECT 1 FROM public.cash_desk_reconciliations r
              WHERE r.desk_id = d.id AND r.through_date <= ${cutoff}::date)
            OR EXISTS (SELECT 1 FROM public.cash_desk_contributions c
              WHERE c.desk_id = d.id AND c.status <> 'open' AND c.due_date <= ${cutoff}::date)
            OR (d.status = 'closed' AND d.closed_at < (${cutoff}::date + 1)::timestamptz))
          ORDER BY d.id`);
        return { cutoff, ids: rows.map((r) => r.id) };
      });
      for (const deskId of desks.ids) {
        await retentionDb.withSystem(RETENTION, { clubId: club.id }, async (tx) => {
          const { rows } = await tx.execute<{ r: CashDeskPurge | null }>(
            sql`SELECT app.purge_cash_desk(${deskId}::uuid, ${desks.cutoff}::date) AS r`,
          );
          const r = rows[0]?.r;
          if (!r) return;
          const fields = deleted({ ...r });
          if (r.deskDeleted) fields.push("desk");
          if (fields.length === 0) return;
          await audit.record(tx, {
            action: "cash_desk.purged",
            resourceType: "cash_desk",
            resourceId: deskId,
            changedFields: fields,
          });
          result.documents += await deleteUnlinkedDocuments(tx, club.id, r.documentIds ?? []);
          result.cashDesks++;
          result.cashDeskEntries += r.entries;
          if (r.deskDeleted) result.desksDeleted++;
        });
      }
    }
  }
}

async function purgeFiscalYears(
  retentionDb: Database,
  today: string,
  result: AccountingRetentionResult,
): Promise<void> {
  // No pack's notice comes before the end plus its shortest period less the notice.
  const shortest = Math.min(
    ...Object.values(COUNTRY_PACKS).map((p) => p.accounting.retention.years),
  );
  const endsBy = addDays(today, PURGE_NOTICE_DAYS - shortest * 365);
  let after: { endsOn: string; id: string } | null = null;
  for (;;) {
    // accounting_fiscal_years_ends_idx, keyset by end and ID.
    const { rows: years } = await retentionDb.withSystem(RETENTION, {}, (tx) =>
      tx.execute<{
        id: string;
        club_id: string;
        ends_on: string;
        noticed: boolean;
        country: string;
      }>(sql`
        SELECT y.id, y.club_id, y.ends_on::text, y.purge_notice_sent_at IS NOT NULL AS noticed,
          c.country
        FROM public.accounting_fiscal_years y JOIN public.clubs c ON c.id = y.club_id
        WHERE y.ends_on <= ${endsBy}::date
          AND (${after?.endsOn ?? null}::date IS NULL
            OR (y.ends_on, y.id) > (${after?.endsOn ?? null}::date, ${after?.id ?? null}::uuid))
        ORDER BY y.ends_on, y.id LIMIT ${BATCH}`),
    );
    if (years.length === 0) return;
    const last = years.at(-1)!;
    after = { endsOn: last.ends_on, id: last.id };
    for (const year of years) {
      const purgeOn = fiscalYearPurgeDate(year.country, year.ends_on);
      if (purgeOn === null) continue;
      if (purgeOn <= today) {
        await retentionDb.withSystem(RETENTION, { clubId: year.club_id }, async (tx) => {
          const { rows } = await tx.execute<{ r: FiscalYearPurge | null }>(
            sql`SELECT app.purge_fiscal_year(${year.id}::uuid) AS r`,
          );
          const r = rows[0]?.r;
          if (!r) return;
          await audit.record(tx, {
            action: "accounting.fiscal_year.purged",
            resourceType: "accounting_fiscal_year",
            resourceId: year.id,
            changedFields: deleted({ ...r }),
          });
          result.documents += await deleteUnlinkedDocuments(tx, year.club_id, r.documentIds ?? []);
          result.fiscalYears++;
          result.vouchers += r.vouchers;
        });
      } else if (!year.noticed && addDays(purgeOn, -PURGE_NOTICE_DAYS) <= today) {
        await retentionDb.withSystem(RETENTION, { clubId: year.club_id }, async (tx) => {
          const { rows } = await tx.execute<{ id: string }>(sql`
            UPDATE public.accounting_fiscal_years SET purge_notice_sent_at = now()
            WHERE id = ${year.id}::uuid AND purge_notice_sent_at IS NULL RETURNING id`);
          if (rows.length === 0) return;
          await outbox.publish(
            tx,
            "accounting.fiscal_year.purge_soon",
            { clubId: year.club_id, fiscalYearId: year.id },
            { idempotencyKey: `accounting.fiscal_year.purge_soon:${year.id}` },
          );
          result.noticed++;
        });
      }
    }
  }
}

/** Budgets are kept as long as the books of their period (P3.10, ADR 0076), with or without books. */
async function purgeBudgets(
  retentionDb: Database,
  today: string,
  result: AccountingRetentionResult,
): Promise<void> {
  // No country keeps books shorter than five years.
  const endsBy = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;
  let after: { endsOn: string; id: string } | null = null;
  for (;;) {
    const { rows: budgets } = await retentionDb.withSystem(RETENTION, {}, (tx) =>
      tx.execute<{ id: string; club_id: string; ends_on: string; country: string }>(sql`
        SELECT b.id, b.club_id, b.ends_on::text, c.country
        FROM public.budgets b JOIN public.clubs c ON c.id = b.club_id
        WHERE b.ends_on < ${endsBy}::date
          AND (${after?.endsOn ?? null}::date IS NULL
            OR (b.ends_on, b.id) > (${after?.endsOn ?? null}::date, ${after?.id ?? null}::uuid))
        ORDER BY b.ends_on, b.id LIMIT ${BATCH}`),
    );
    if (budgets.length === 0) return;
    const last = budgets.at(-1)!;
    after = { endsOn: last.ends_on, id: last.id };
    for (const budget of budgets) {
      const purgeOn = fiscalYearPurgeDate(budget.country, budget.ends_on);
      if (purgeOn === null || purgeOn > today) continue;
      await retentionDb.withSystem(RETENTION, { clubId: budget.club_id }, async (tx) => {
        const documentIds = await purgeBudget(tx, budget.id);
        result.documents += await deleteUnlinkedDocuments(tx, budget.club_id, documentIds);
        result.budgets++;
      });
    }
  }
}

export async function runAccountingRetention(
  retentionDb: Database,
  now: Date,
): Promise<AccountingRetentionResult> {
  const today = now.toISOString().slice(0, 10);
  const result: AccountingRetentionResult = {
    noticed: 0,
    fiscalYears: 0,
    vouchers: 0,
    cashDesks: 0,
    cashDeskEntries: 0,
    desksDeleted: 0,
    documents: 0,
    budgets: 0,
  };
  // Cash desks first: their cutoff follows the fiscal years still there.
  await purgeCashDesks(retentionDb, today, result);
  await purgeFiscalYears(retentionDb, today, result);
  await purgeBudgets(retentionDb, today, result);
  return result;
}

export function accountingRetentionTask(retentionDb: Database | null): Task {
  return async (_payload, helpers) => {
    if (!retentionDb) {
      helpers.logger.error("DATABASE_RETENTION_URL is not set: accounting retention does nothing");
      return;
    }
    const result = await runAccountingRetention(retentionDb, new Date());
    helpers.logger.info("accounting: retention", { ...result });
  };
}
