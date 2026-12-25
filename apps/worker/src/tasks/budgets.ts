// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of the club's budgets (P3.10, ADR 0076):
// - budgets:papers (outbox: papers for a meeting were asked for): makes each
//   paper's PDF from the figures kept with it and publishes its document.
//   Made by us from our own figures: no virus scan. Idempotent.
// - accounting:check_period_sums (nightly): compares the books' monthly sums
//   with the voucher lines and makes a year's sums again when they differ
//   (they never should: an error in the log). Adopted years cannot change:
//   they are compared on the first of the month.
// - Budgets are deleted with the books of their period
//   (accounting:retention, accounting.ts, calls purgeBudgets).
// IDs and counts only in logs.

import { createHash } from "node:crypto";

import { audit, type Database, type OutboxHandler, sql, type Tx } from "@laganda/db";
import { localeOf } from "@laganda/i18n";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { BudgetPaperContentSchema, DOMAIN_EVENTS, localDate } from "@laganda/shared";
import type { Task } from "graphile-worker";

import { renderBudgetPaper } from "../budget-papers-pdf.ts";

const PAPERS = "budgets:papers";

export function budgetsHandler(): OutboxHandler {
  return {
    name: "budgets",
    types: ["budget.papers.requested"],
    async handle(event, tx) {
      const payload = DOMAIN_EVENTS["budget.papers.requested"].parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${PAPERS}, ${JSON.stringify(payload)}::json,
          job_key := ${`${PAPERS}:${payload.paperIds[0]}`}, max_attempts := 10)`);
    },
  };
}

/** Makes one paper; false when it is made already or its document was deleted. */
export async function makeBudgetPaper(
  db: Database,
  storage: ObjectStorage,
  clubId: string,
  paperId: string,
  now = new Date(),
): Promise<boolean> {
  const paper = await db.withSystem(PAPERS, { clubId }, async (tx) => {
    const { rows } = await tx.execute<{
      content: unknown;
      object_key: string;
      name: string;
      locale: string;
      time_zone: string;
    }>(sql`
      SELECT p.content, v.object_key, c.name, c.default_locale AS locale, c.time_zone
      FROM public.budget_papers p
      JOIN public.document_versions v ON v.id = p.document_version_id
      JOIN public.documents d ON d.id = p.document_id
      JOIN public.clubs c ON c.id = p.club_id
      WHERE p.id = ${paperId}::uuid AND p.club_id = ${clubId}::uuid
        AND p.rendered_at IS NULL AND d.deleted_at IS NULL`);
    return rows[0];
  });
  if (!paper) return false;
  const pdf = await renderBudgetPaper(
    localeOf(paper.locale) ?? "sv",
    paper.name,
    BudgetPaperContentSchema.parse(paper.content),
    localDate(now, paper.time_zone),
  );
  await storage.putObject(paper.object_key, pdf, "application/pdf");
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  return db.withSystem(PAPERS, { clubId }, async (tx) => {
    const { rows } = await tx.execute<{ version_id: string; document_id: string }>(sql`
      UPDATE public.budget_papers SET rendered_at = now()
      WHERE id = ${paperId}::uuid AND club_id = ${clubId}::uuid AND rendered_at IS NULL
      RETURNING document_version_id AS version_id, document_id`);
    const made = rows[0];
    if (!made) return false;
    // Its real size instead of what was held for it.
    await tx.execute(sql`
      UPDATE public.document_versions SET size = ${pdf.length}, sha256 = ${sha256}, status = 'clean'
      WHERE id = ${made.version_id}::uuid`);
    await tx.execute(sql`
      UPDATE public.documents SET current_version_id = ${made.version_id}::uuid, published_at = now()
      WHERE id = ${made.document_id}::uuid`);
    await audit.record(tx, {
      action: "budget.papers.rendered",
      resourceType: "document",
      resourceId: made.document_id,
      changedFields: ["renderedAt"],
    });
    return true;
  });
}

export function budgetPapersTask(db: Database, storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { clubId, paperIds } = DOMAIN_EVENTS["budget.papers.requested"].parse(payload);
    if (!storage) throw new Error("budgets:papers needs object storage (S3_*)");
    let made = 0;
    for (const id of paperIds) if (await makeBudgetPaper(db, storage, clubId, id)) made++;
    helpers.logger.info("budget papers made", { clubId, papers: made });
  };
}

// --- The books' monthly sums ---------------------------------------------------------------------

const CHECK = "accounting:check_period_sums";

/** Years whose sums differed (made again) and how many were compared. */
export async function checkPeriodSums(
  db: Database,
  now: Date,
): Promise<{ checked: number; repaired: { clubId: string; fiscalYearId: string }[] }> {
  const all = now.getUTCDate() === 1;
  const result: Awaited<ReturnType<typeof checkPeriodSums>> = { checked: 0, repaired: [] };
  const { rows: clubs } = await db.withSystem(CHECK, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs ORDER BY id`),
  );
  for (const { id: clubId } of clubs) {
    const { rows: years } = await db.withSystem(CHECK, { clubId }, (tx) =>
      tx.execute<{ id: string }>(sql`
        SELECT id FROM public.accounting_fiscal_years
        WHERE club_id = ${clubId}::uuid AND (${all} OR status <> 'adopted') ORDER BY id`),
    );
    for (const { id } of years) {
      result.checked++;
      const wrong = await db.withSystem(CHECK, { clubId }, async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(
          sql`SELECT app.accounting_period_sums_mismatches(${id}::uuid) AS n`,
        );
        if (!rows[0]?.n) return false;
        await tx.execute(sql`SELECT app.rebuild_accounting_period_sums(${id}::uuid)`);
        return true;
      });
      if (wrong) result.repaired.push({ clubId, fiscalYearId: id });
    }
  }
  return result;
}

export function checkPeriodSumsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const { checked, repaired } = await checkPeriodSums(db, new Date());
    for (const year of repaired) {
      helpers.logger.error("accounting: monthly sums differed from the vouchers; made again", {
        ...year,
      });
    }
    helpers.logger.info("accounting: monthly sums checked", { checked, repaired: repaired.length });
  };
}

// --- Retention -------------------------------------------------------------------------------------

/** Deletes a budget whole; the caller deletes its papers' documents. */
export async function purgeBudget(tx: Tx, budgetId: string): Promise<string[]> {
  const versions = sql`(SELECT id FROM public.budget_versions WHERE budget_id = ${budgetId}::uuid)`;
  const { rows } = await tx.execute<{ document_id: string }>(sql`
    DELETE FROM public.budget_papers WHERE budget_version_id IN ${versions} RETURNING document_id`);
  await tx.execute(sql`DELETE FROM public.budget_lines WHERE version_id IN ${versions}`);
  await tx.execute(sql`DELETE FROM public.budget_versions WHERE budget_id = ${budgetId}::uuid`);
  await tx.execute(sql`DELETE FROM public.budgets WHERE id = ${budgetId}::uuid`);
  await audit.record(tx, {
    action: "budget.purged",
    resourceType: "budget",
    resourceId: budgetId,
  });
  return [...new Set(rows.map((r) => r.document_id))];
}
