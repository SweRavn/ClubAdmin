// SPDX-License-Identifier: AGPL-3.0-only
// What the operator console reads (P3.26 part B, ADR 0084): the state of the
// system every five minutes (with the database's metrics), the clubs' and
// applets' numbers once a night, and each scheduled job's last run. The
// console never counts anything itself.

import { statfs } from "node:fs/promises";

import { type Database, refreshConsoleNumbers, sql } from "@laganda/db";
import { parseCrontab, type Task, type WorkerEvents } from "graphile-worker";

export interface DatabaseMetricsSnapshot {
  /** Dead rows over the number at which autovacuum starts; above 1 it is due. */
  vacuumBacklog: number;
  /** Transactions since the oldest one not yet frozen (multixacts likewise). */
  transactionIdAge: number;
  /** Statements three times slower than their four-week median, the last day measured. */
  statementsSlower: number;
  /** Statements that read three times as many pages. */
  statementsMorePages: number;
}

/** The disk under the worker: the host's, unless the containers' data lives elsewhere. */
async function disk(): Promise<{ free: number; total: number } | null> {
  try {
    const { bavail, blocks, bsize } = await statfs("/");
    return { free: bavail * bsize, total: blocks * bsize };
  } catch {
    return null;
  }
}

/**
 * One row, whatever the installation holds: the queue has only what waits or
 * has failed, the failed messages their own index, and the clubs without a
 * manager are those the night found, looked at again.
 */
export async function writeSystemStatus(
  db: Database,
  metrics: DatabaseMetricsSnapshot,
  billing: boolean,
): Promise<void> {
  const space = await disk();
  await db.withSystem("ops:database_metrics", {}, async (tx) => {
    await tx.execute(sql`
      UPDATE ops.club_stats s SET managers = 1
      WHERE s.managers = 0 AND EXISTS (
        SELECT 1 FROM public.club_role_assignments r
        WHERE r.club_id = s.club_id AND r.role = 'club_manager' AND r.valid_to IS NULL)`);
    // The invoices' lookup for the system (0027).
    await tx.execute(sql`SELECT set_config('app.lookup', 'billing_due', true)`);
    await tx.execute(sql`
      INSERT INTO ops.system_status (one, measured_at, vacuum_backlog, transaction_id_age,
        statements_slower, statements_more_pages, failed_jobs, failed_emails,
        clubs_without_manager, invoices_overdue, payments_failed, database_bytes,
        disk_free_bytes, disk_total_bytes)
      SELECT true, now(), ${metrics.vacuumBacklog}, ${metrics.transactionIdAge},
        ${metrics.statementsSlower}, ${metrics.statementsMorePages},
        (SELECT count(*) FROM graphile_worker._private_jobs
         WHERE attempts >= max_attempts AND locked_at IS NULL),
        (SELECT count(*) FROM public.notification_deliveries
         WHERE status = 'failed' AND created_at > now() - interval '7 days'),
        (SELECT count(*) FROM ops.club_stats WHERE managers = 0),
        ${
          billing
            ? sql`(SELECT count(*) FROM billing.invoices
                   WHERE status = 'open' AND kind = 'invoice' AND due_at < now())`
            : sql`NULL::int`
        },
        ${
          billing
            ? sql`(SELECT count(*) FROM billing.invoices WHERE status = 'open' AND card_attempts > 0)`
            : sql`NULL::int`
        },
        pg_database_size(current_database()), ${space?.free ?? null}::bigint,
        ${space?.total ?? null}::bigint
      ON CONFLICT (one) DO UPDATE SET measured_at = excluded.measured_at,
        vacuum_backlog = excluded.vacuum_backlog,
        transaction_id_age = excluded.transaction_id_age,
        statements_slower = excluded.statements_slower,
        statements_more_pages = excluded.statements_more_pages,
        failed_jobs = excluded.failed_jobs, failed_emails = excluded.failed_emails,
        clubs_without_manager = excluded.clubs_without_manager,
        invoices_overdue = excluded.invoices_overdue, payments_failed = excluded.payments_failed,
        database_bytes = excluded.database_bytes, disk_free_bytes = excluded.disk_free_bytes,
        disk_total_bytes = excluded.disk_total_bytes`);
  });
}

/** Nightly: the numbers per club and applet; the operators' own record as long as the audit log. */
export function consoleNumbersTask(db: Database, auditRetentionMonths: number): Task {
  return async (_payload, helpers) => {
    const { clubs } = await refreshConsoleNumbers(db);
    await db.withSystem("ops:console_numbers", {}, (tx) =>
      tx.execute(sql`
        DELETE FROM ops.operator_actions
        WHERE created_at < now() - make_interval(months => ${auditRetentionMonths})`),
    );
    helpers.logger.info("the console's numbers are counted", { clubs });
  };
}

/** Seconds between two runs of a crontab line: every minutes, hours, a day, a month or a year. */
export function secondsBetween(schedule: string): number {
  const [minute = "*", hour = "*", day = "*", month = "*"] = schedule.split(" ");
  if (month !== "*") return 366 * 86_400;
  if (day !== "*") return 31 * 86_400;
  const step = (field: string) => Number(/^\*\/(\d+)$/.exec(field)?.[1] ?? 1);
  if (hour !== "*") return hour.startsWith("*/") ? step(hour) * 3600 : 86_400;
  if (minute !== "*") return minute.startsWith("*/") ? step(minute) * 60 : 3600;
  return 60;
}

/** The first schedule of each task of the crontab. */
export function schedules(crontab: string): Map<string, string> {
  parseCrontab(crontab);
  const found = new Map<string, string>();
  for (const line of crontab.split("\n")) {
    const fields = line.trim().split(/\s+/);
    const task = fields[5];
    if (task && !found.has(task)) found.set(task, fields.slice(0, 5).join(" "));
  }
  return found;
}

/** At the start: the version that runs now, and the jobs that should run. */
export async function registerWorker(
  db: Database,
  version: string,
  crontab: string,
): Promise<void> {
  const known = JSON.stringify(
    [...schedules(crontab)].map(([task, schedule]) => ({
      task,
      schedule,
      every_seconds: secondsBetween(schedule),
    })),
  );
  await db.withSystem("ops:register", {}, async (tx) => {
    await tx.execute(sql`
      INSERT INTO ops.app_versions (version) VALUES (${version}) ON CONFLICT DO NOTHING`);
    await tx.execute(sql`
      INSERT INTO ops.job_runs (task, schedule, every_seconds)
      SELECT task, schedule, every_seconds FROM jsonb_to_recordset(${known}::jsonb)
        AS j(task text, schedule text, every_seconds int)
      ON CONFLICT (task) DO UPDATE SET schedule = excluded.schedule,
        every_seconds = excluded.every_seconds`);
    await tx.execute(sql`
      DELETE FROM ops.job_runs WHERE task NOT IN (
        SELECT task FROM jsonb_to_recordset(${known}::jsonb) AS j(task text))`);
  });
}

/** Successes of a job that runs often are written at most this often. */
const WRITE_EVERY_MS = 55_000;

/** Writes each scheduled job's result; a job outside the schedule is not followed. */
export function jobRunRecorder(db: Database, crontab: string, onError: (error: unknown) => void) {
  const followed = schedules(crontab);
  const written = new Map<string, { at: number; ok: boolean }>();
  return async (task: string, ok: boolean, ms: number): Promise<void> => {
    if (!followed.has(task)) return;
    const last = written.get(task);
    if (ok && last?.ok && Date.now() - last.at < WRITE_EVERY_MS) return;
    written.set(task, { at: Date.now(), ok });
    try {
      await db.withSystem("ops:job_run", {}, (tx) =>
        tx.execute(sql`
          UPDATE ops.job_runs SET last_run_at = now(), last_ok = ${ok}, last_ms = ${Math.round(ms)},
            last_success_at = CASE WHEN ${ok} THEN now() ELSE last_success_at END,
            failures = CASE WHEN ${ok} THEN 0 ELSE failures + 1 END
          WHERE task = ${task}`),
      );
    } catch (error) {
      written.delete(task);
      onError(error);
    }
  };
}

/** Follows Graphile Worker's events. */
export function followJobs(events: WorkerEvents, record: ReturnType<typeof jobRunRecorder>): void {
  const started = new Map<string, number>();
  events.on("job:start", ({ job }) => started.set(job.id, performance.now()));
  events.on("job:complete", ({ job, error }) => {
    const at = started.get(job.id) ?? performance.now();
    started.delete(job.id);
    void record(job.task_identifier, !error, performance.now() - at);
  });
}
