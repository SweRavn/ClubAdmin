// SPDX-License-Identifier: AGPL-3.0-only
// Fee runs in a job (P3.10 part B, ADR 0065 as amended, #29). The treasurer
// asks for a run, the job `fees:run` (API process) computes it into drafts,
// the treasurer looks at them and confirms, and the job sends them.
// - Nothing else than what was shown is sent: the run is computed again
//   before its first invoice, and when the fees, the members or the payers
//   have changed since, it goes back to a new preview (`fee_run_changed`).
// - It is sent in batches of RUN_BATCH_PAYERS payers, each its own
//   transaction under the number series' lock: invoices, payment requests,
//   voucher, the payers' credits, audit and events together with deleting
//   the drafts they came from. So a batch tried again, two jobs at once or a
//   restart in the middle neither sends anything twice nor forgets anyone;
//   a payer's invoices are in one batch, so a credit is spent on all of them
//   in order.
// - A refusal (`DomainError`) or a job out of attempts ends in `failed` with
//   a code; confirming a run that failed while it was being sent goes on
//   with the drafts left.

import { createHash } from "node:crypto";

import { audit, type Database, type TenantContext, type Tx } from "@laganda/db";
import {
  type CreateFeeInvoiceRunInput,
  CreateFeeInvoiceRunSchema,
  FEE_OPEN_RUNS_MAX,
  type FeeExportQuery,
  localDate,
  uuidv7,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { creditPerInvoice } from "./fee-credits.ts";
import { lineKey } from "./fee-engine.ts";
import * as runs from "./fee-runs.repository.ts";
import * as repo from "./fees.repository.ts";
import { type ComputedRun, type FeesService, type RunDraft, withGroups } from "./fees.service.ts";

/** Payers per transaction when a run is sent. */
export const RUN_BATCH_PAYERS = 500;
/** Invoices or payments read at a time for the export. */
const EXPORT_PAGE = 2000;

/** What the treasurer was shown: payers, due dates, people, fees, periods and amounts. */
function digestOf(drafts: readonly RunDraft[]): string {
  const hash = createHash("sha256");
  const invoices = drafts.map((d) =>
    JSON.stringify([
      d.payerPersonId,
      d.dueDate,
      d.lines
        .map((l) => [
          l.personId,
          l.planId,
          l.periodStart,
          l.periodEnd,
          l.amountMinor,
          l.discountMinor,
        ])
        .sort(),
    ]),
  );
  for (const invoice of invoices.sort()) hash.update(invoice).update("\n");
  return hash.digest("hex");
}

/** Each payer in one batch, the invoices in their order. */
function batchesOf(drafts: readonly RunDraft[], size: number): number[] {
  const place = new Map<string, number>();
  return drafts.map((d) => {
    const n = place.get(d.payerPersonId) ?? place.size;
    place.set(d.payerPersonId, n);
    return Math.floor(n / size);
  });
}

export class FeeRunsService {
  private readonly db: Database;
  private readonly fees: FeesService;
  private readonly now: () => Date;
  private readonly batchPayers: number;

  constructor(
    db: Database,
    fees: FeesService,
    options: { now?: () => Date; batchPayers?: number } = {},
  ) {
    this.db = db;
    this.fees = fees;
    this.now = options.now ?? (() => new Date());
    this.batchPayers = options.batchPayers ?? RUN_BATCH_PAYERS;
  }

  // --- The treasurer -----------------------------------------------------------------------

  /** Asks for a run: the job computes it. */
  async create(context: TenantContext, input: CreateFeeInvoiceRunInput): Promise<repo.RunRow> {
    const data = parseInput(CreateFeeInvoiceRunSchema, input);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      this.fees.rulesOf(club.country);
      const plans = await repo.plans(tx, data.planIds);
      if (plans.length !== new Set(data.planIds).size) throw new DomainError("not_found");
      if (plans.some((p) => !p.active)) throw new DomainError("fee_plan_inactive");
      if ((await runs.openRuns(tx)) >= FEE_OPEN_RUNS_MAX) throw new DomainError("fee_runs_open");
      const id = uuidv7();
      await repo.insertRun(tx, {
        id,
        name: data.name,
        planIds: data.planIds,
        onDate: data.onDate,
        grouping: data.grouping,
        issueDate: data.issueDate ?? localDate(this.now(), club.timeZone),
        invoiceCount: 0,
        totalMinor: 0,
        currency: club.currency,
        byPersonId: by,
        status: "previewing",
        progress: 0,
      });
      await this.record(tx, "fee.run.queued", id);
      await runs.enqueueRun(tx, context.clubId, id);
      return (await repo.invoiceRun(tx, id))!;
    });
  }

  run(context: TenantContext, runId: string): Promise<repo.RunRow> {
    return this.db.withTenant(context, (tx) => this.find(tx, runId));
  }

  /** The invoices a run will send (or has left to send), or whom nobody can pay for. */
  drafts(
    context: TenantContext,
    runId: string,
    q: { withoutPayer: boolean; cursor: string | null; limit: number },
  ): Promise<{
    items: runs.DraftListRow[];
    nextCursor: string | null;
    planNames: Map<string, string>;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const run = await this.find(tx, runId);
      const rows = await runs.drafts(tx, { runId, ...q, limit: q.limit + 1 });
      const items = rows.slice(0, q.limit);
      const plans = await repo.plans(tx, run.planIds);
      return {
        items,
        nextCursor: rows.length > q.limit ? items.at(-1)!.id : null,
        planNames: new Map(plans.map((p) => [p.id, p.name])),
      };
    });
  }

  /** Sends the run as it was shown, or goes on with one that failed on the way. */
  confirm(context: TenantContext, runId: string): Promise<repo.RunRow> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const run = await this.find(tx, runId, true);
      // Asked twice: it is on its way, or done.
      if (run.status === "confirming" || run.status === "confirmed") return run;
      if (run.status !== "previewed" && !resumable(run)) throw new DomainError("fee_run_state");
      if (run.status === "previewed" && run.invoiceCount === 0)
        throw new DomainError("fee_run_empty");
      await runs.updateRun(tx, runId, { status: "confirming", errorCode: null, byPersonId: by });
      await this.record(tx, "fee.run.confirmed", runId);
      await runs.enqueueRun(tx, context.clubId, runId);
      return (await repo.invoiceRun(tx, runId))!;
    });
  }

  /** Throws away a run nothing has been sent of. */
  cancel(context: TenantContext, runId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const run = await this.find(tx, runId, true);
      if (run.status === "confirming" || run.status === "confirmed" || run.verified)
        throw new DomainError("fee_run_state");
      await runs.deleteRun(tx, runId);
      await this.record(tx, "fee.run.cancelled", runId);
    });
  }

  // --- The job -----------------------------------------------------------------------------

  /**
   * Computes a run or sends it to the end. Safe to run again, and twice at
   * once. `lastAttempt`: an unexpected error is the run's failure.
   */
  async runJob(clubId: string, runId: string, lastAttempt: boolean): Promise<void> {
    const run = await this.db.withSystem("fees:run", { clubId }, (tx) =>
      repo.invoiceRun(tx, runId),
    );
    if (!run?.byPersonId) return;
    const context: TenantContext = {
      actorKind: "person",
      personId: run.byPersonId,
      clubId,
      requestId: `job:fees:run:${runId}`,
    };
    try {
      if (run.status === "previewing") await this.preview(context, runId);
      else if (run.status === "confirming" && (await this.verify(context, runId))) {
        while (await this.sendBatch(context, runId));
      }
    } catch (error) {
      if (isDomainError(error)) await this.fail(context, runId, error.code);
      else {
        if (lastAttempt) await this.fail(context, runId, "fee_run_error");
        throw error;
      }
    }
  }

  private preview(context: TenantContext, runId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const run = await this.find(tx, runId, true);
      if (run.status !== "previewing") return;
      await this.show(tx, run, await this.compute(tx, run), null);
    });
  }

  private compute(tx: Tx, run: repo.RunRow): Promise<ComputedRun> {
    return this.fees.compute(tx, {
      planIds: run.planIds,
      onDate: run.onDate,
      grouping: run.grouping,
      issueDate: run.issueDate,
    });
  }

  /** Stores the computed run as drafts, waiting to be confirmed. */
  private async show(
    tx: Tx,
    run: repo.RunRow,
    computed: ComputedRun,
    errorCode: "fee_run_changed" | null,
  ): Promise<void> {
    const drafts = withGroups(computed);
    const credits = creditPerInvoice(
      await this.fees.creditsForRun(tx, drafts, run.currency, false),
    );
    const batches = batchesOf(drafts, this.batchPayers);
    const without = new Map<string, runs.UnpaidLineJson[]>();
    for (const w of computed.result.withoutPayer)
      without.set(w.personId, [...(without.get(w.personId) ?? []), w]);
    await runs.replaceDrafts(tx, run.id, [
      ...[...without.values()].map((lines, i) => ({
        position: i - without.size,
        batch: null,
        payerPersonId: null,
        dueDate: null,
        totalMinor: 0,
        creditMinor: 0,
        lines,
      })),
      ...drafts.map((d, i) => ({
        position: i + 1,
        batch: batches[i]!,
        payerPersonId: d.payerPersonId,
        dueDate: d.dueDate,
        totalMinor: d.totalMinor,
        creditMinor: credits.get(i) ?? 0,
        lines: d.lines,
      })),
    ]);
    await runs.updateRun(tx, run.id, {
      status: "previewed",
      errorCode,
      verified: false,
      computed: {
        invoiceCount: drafts.length,
        totalMinor: drafts.reduce((s, d) => s + d.totalMinor, 0),
        alreadyInvoiced: computed.result.alreadyInvoiced,
        exempted: computed.result.exempted,
        digest: digestOf(drafts),
      },
    });
    await this.record(tx, "fee.run.previewed", run.id);
  }

  /** Before the first invoice: is the run still what was shown? Otherwise a new preview. */
  private verify(context: TenantContext, runId: string): Promise<boolean> {
    return this.db.withTenant(context, async (tx) => {
      const run = await this.find(tx, runId, true);
      if (run.status !== "confirming") return false;
      if (run.verified) return true;
      const computed = await this.compute(tx, run);
      if (digestOf(withGroups(computed)) !== run.digest) {
        await this.show(tx, run, computed, "fee_run_changed");
        return false;
      }
      await runs.updateRun(tx, runId, { status: "confirming", verified: true });
      return true;
    });
  }

  /** Sends the next batch; false when none was left and the run is done. */
  private sendBatch(context: TenantContext, runId: string): Promise<boolean> {
    return this.db.withTenant(context, async (tx) => {
      // The series' lock first, as a run written at once takes it.
      await repo.takeNumbers(tx, 0);
      const run = await this.find(tx, runId, true);
      if (run.status !== "confirming") return false;
      const batch = await runs.nextBatch(tx, runId);
      if (batch.length === 0) {
        await runs.finishRun(tx, runId);
        // Left are those nobody can pay for: shown before, not needed after.
        await runs.replaceDrafts(tx, runId, []);
        await audit.record(tx, {
          action: "invoice_run.sent",
          resourceType: "fee_invoice_run",
          resourceId: runId,
          changedFields: ["invoice_count", "total_minor"],
        });
        return false;
      }
      // Another run may have invoiced some of it since: those lines are done.
      const people = [...new Set(batch.flatMap((d) => d.lines.map((l) => l.personId)))];
      const invoiced = await repo.invoicedKeys(tx, run.planIds, people);
      const drafts = batch.flatMap((d) => {
        const lines = d.lines.filter(
          (l) => !invoiced.has(lineKey(l.personId, l.planId, l.periodStart, l.periodEnd)),
        );
        return lines.length > 0
          ? [{ ...d, lines, totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0) }]
          : [];
      });
      if (drafts.length > 0) {
        const plans = await repo.plans(tx, run.planIds);
        await this.fees.issueInTx(tx, context, {
          runId,
          name: run.name,
          issueDate: run.issueDate,
          club: await repo.clubFacts(tx),
          plans: new Map(plans.map((p) => [p.id, p])),
          drafts,
          voucherSourceId: batch[0]!.batch === 0 ? runId : uuidv7(),
        });
      }
      await runs.deleteDrafts(
        tx,
        batch.map((d) => d.id),
      );
      await runs.updateRun(tx, runId, {
        status: "confirming",
        progress: run.progress + drafts.length,
      });
      return true;
    });
  }

  private async fail(context: TenantContext, runId: string, code: string): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      const run = await repo.invoiceRun(tx, runId, true);
      if (run?.status !== "previewing" && run?.status !== "confirming") return;
      await runs.updateRun(tx, runId, { status: "failed", errorCode: code });
      await this.record(tx, "fee.run.failed", runId);
    });
  }

  // --- The export (#30) --------------------------------------------------------------------

  /** Invoices and credit notes, or payments, of a period: no names, audited. */
  export(
    context: TenantContext,
    query: FeeExportQuery,
  ): Promise<
    | { kind: "invoices"; rows: runs.InvoiceExportRow[] }
    | { kind: "payments"; rows: runs.PaymentExportRow[] }
  > {
    return this.db.withTenant(context, async (tx) => {
      await audit.record(tx, {
        action: "fee.exported",
        resourceType: "club",
        resourceId: context.clubId,
      });
      const { from, to } = query;
      if (query.kind === "invoices") {
        const rows: runs.InvoiceExportRow[] = [];
        for (let after: { date: string; id: string } | null = null; ;) {
          const page = await runs.invoicesForExport(tx, { from, to, after, limit: EXPORT_PAGE });
          rows.push(...page);
          if (new Set(page.map((r) => r.invoiceId)).size < EXPORT_PAGE) break;
          const last: runs.InvoiceExportRow = page.at(-1)!;
          after = { date: last.issueDate, id: last.invoiceId };
        }
        return { kind: "invoices", rows };
      }
      const rows: runs.PaymentExportRow[] = [];
      for (let after: { date: string; id: string } | null = null; ;) {
        const page = await runs.paymentsForExport(tx, { from, to, after, limit: EXPORT_PAGE });
        rows.push(...page);
        if (page.length < EXPORT_PAGE) break;
        const last: runs.PaymentExportRow = page.at(-1)!;
        after = { date: last.paidOn, id: last.id };
      }
      return { kind: "payments", rows };
    });
  }

  // --- Help --------------------------------------------------------------------------------

  private async find(tx: Tx, runId: string, forUpdate = false): Promise<repo.RunRow> {
    const run = await repo.invoiceRun(tx, runId, forUpdate);
    if (!run) throw new DomainError("not_found");
    return run;
  }

  private record(
    tx: Tx,
    action:
      | "fee.run.queued"
      | "fee.run.previewed"
      | "fee.run.confirmed"
      | "fee.run.failed"
      | "fee.run.cancelled",
    runId: string,
  ): Promise<unknown> {
    return audit.record(tx, { action, resourceType: "fee_invoice_run", resourceId: runId });
  }
}

/** Failed while it was being sent: the drafts left can still be sent. */
export const resumable = (run: Pick<repo.RunRow, "status" | "verified">): boolean =>
  run.status === "failed" && run.verified;
