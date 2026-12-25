// SPDX-License-Identifier: AGPL-3.0-only
// The database's nightly statistics (P3.26, ADR 0084 decision 9;
// docs/operations/production.md, "The database's statistics"): what each
// statement, index and table has cost since the last run, from PostgreSQL's
// own counters, stored per day for 90 days. Read by the two alerts
// (database-metrics.ts) and by `pnpm ops:database-report`.
//
// Privileges: PostgreSQL shows a role the text and ID of its own statements
// only, so the job reads as laganda_app and once more as laganda_retention,
// which together run all that the API and the worker do. Neither gets
// pg_read_all_stats (it would also show Zitadel's statements, and what someone
// typed as the superuser).
//
// Values: pg_stat_statements replaces them by $1, $2 in ordinary statements,
// but not in every utility statement (SET, DO), nor in comments, nor when an
// entry was evicted while its statement ran. So only SELECT, INSERT, UPDATE,
// DELETE and MERGE are kept, and `withoutValues` removes what is left.

import { type Database, databaseError, sql, type Tx } from "@laganda/db";
import type { Task } from "graphile-worker";

export const STATISTICS_DAYS = 90;
const MAX_TEXT = 20_000;

/** When a day's statement counts as much slower or heavier than before (the alerts). */
export const REGRESSION = {
  /** Times the median of the days before. */
  factor: 3,
  /** The four weeks before, of which at least a week with calls. */
  baselineDays: 28,
  minBaselineDays: 7,
  minBaselineCalls: 10,
  /** Calls that day, */
  minCalls: 100,
  /** time lost that day (ms), and pages more per call: less is not worth waking anyone for. */
  minExtraMs: 10_000,
  minExtraPages: 20,
} as const;

// Whole tokens in one pass, so that a quote in a comment (or the reverse) is
// not mistaken for the beginning of something.
const TOKEN =
  /--[^\n]*|\/\*[\s\S]*?\*\/|\$([A-Za-z_]*)\$[\s\S]*?\$\1\$|[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][\w$]*|\$\d+|\d+/g;

/**
 * The text of a statement without comments and without any value that is still
 * in it, or null for what is not stored: utility statements, the transactions'
 * context settings, and a text whose quotes do not match.
 */
export function withoutValues(query: string): { text: string; complete: boolean } | null {
  let complete = true;
  let text = query
    .replace(TOKEN, (token) => {
      if (token.startsWith("--") || token.startsWith("/*")) return " ";
      if (/^(\$[A-Za-z_]*\$|[eE]?')/.test(token)) {
        complete = false;
        return "'…'";
      }
      if (/^\d{5,}$/.test(token)) {
        complete = false;
        return "0";
      }
      return token;
    })
    .replace(/\s+/g, " ")
    .trim();
  // What remains of a quote or comment that never ended, or of a nested one.
  if (/'|\*\/|\/\*/.test(text.replaceAll("'…'", ""))) return null;
  if (!/^\(*\s*(SELECT|INSERT|UPDATE|DELETE|MERGE|WITH)\b/i.test(text)) return null;
  if (/^SELECT\s+set_config\s*\(/i.test(text)) return null;
  if (text.length > MAX_TEXT) {
    text = text.slice(0, MAX_TEXT);
    complete = false;
  }
  return { text, complete };
}

interface StatementReading {
  role: string;
  query_id: string;
  calls: string;
  total_ms: number;
  pages: string;
  counted_since: string;
  text: string;
  complete: boolean;
}

/** The role's own statements in this database, or null without pg_stat_statements. */
async function readStatements(
  db: Database,
): Promise<{ role: string; readAt: string; statements: StatementReading[] } | null> {
  try {
    return await db.withSystem("ops:database_statistics", {}, async (tx) => {
      const { rows: context } = await tx.execute<{ role: string; read_at: string }>(
        sql`SELECT current_user::text AS role, now()::text AS read_at`,
      );
      const { role, read_at: readAt } = context[0]!;
      // Statements sent by the application; those inside functions are part of their caller's cost.
      const { rows } = await tx.execute<{
        query_id: string;
        calls: string;
        total_ms: number;
        pages: string;
        counted_since: string;
        query: string;
      }>(sql`
        SELECT queryid::text AS query_id, calls::text AS calls, total_exec_time AS total_ms,
          (shared_blks_hit + shared_blks_read)::text AS pages,
          stats_since::text AS counted_since, query
        FROM public.pg_stat_statements(true)
        WHERE userid = (SELECT oid FROM pg_roles WHERE rolname = current_user)
          AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND toplevel AND calls > 0 AND queryid IS NOT NULL AND query IS NOT NULL`);
      const statements = rows.flatMap(({ query, ...row }) => {
        const clean = withoutValues(query);
        return clean ? [{ role, ...row, ...clean }] : [];
      });
      return { role, readAt, statements };
    });
  } catch (error) {
    // The function does not exist (no extension), or the server does not load the library.
    if (["42883", "55000"].includes(databaseError(error)?.code ?? "")) return null;
    throw error;
  }
}

export interface StatisticsResult {
  /** The day the figures were added to. */
  day: string;
  /** Statements with calls since the last run; null without pg_stat_statements. */
  statements: number | null;
  indexes: number;
  tables: number;
}

/**
 * Adds what has happened since the last run to the day it was twelve hours
 * ago: the run just after midnight counts for the day that ended, and a
 * second run the same day adds to it. The very first run only notes where the
 * counters stand.
 */
export async function collectDatabaseStatistics(
  db: Database,
  retentionDb: Database | null,
): Promise<StatisticsResult> {
  const readings: NonNullable<Awaited<ReturnType<typeof readStatements>>>[] = [];
  for (const source of [db, retentionDb]) {
    const reading = source ? await readStatements(source) : null;
    if (reading) readings.push(reading);
  }

  return db.withSystem("ops:database_statistics", {}, async (tx) => {
    // Two runs at once (catching up after downtime) would count the same calls twice.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ops:database_statistics'))`);
    const { rows: days } = await tx.execute<{ day: string }>(
      sql`SELECT ((now() - interval '12 hours') AT TIME ZONE 'UTC')::date::text AS day`,
    );
    const day = days[0]!.day;

    let statements: number | null = readings.length > 0 ? 0 : null;
    for (const { role, readAt, statements: rows } of readings) {
      const counted = JSON.stringify(
        rows.map(({ query_id, calls, total_ms, pages, counted_since }) => ({
          query_id,
          calls,
          total_ms,
          pages,
          counted_since,
        })),
      );
      const { rowCount } = await tx.execute(sql`
        WITH now_counted AS (
          SELECT * FROM jsonb_to_recordset(${counted}::jsonb)
            AS r(query_id bigint, calls bigint, total_ms float8, pages bigint, counted_since timestamptz)
        ), last_run AS (
          SELECT max(read_at) AS read_at FROM ops.statement_counters WHERE role = ${role}
        ), since_then AS (
          SELECT n.query_id,
            -- The same count as last time: the difference. A count begun since then: all of it.
            -- Seen for the first time though counted for longer: from now on.
            n.calls - CASE WHEN same THEN c.calls WHEN fresh THEN 0 ELSE n.calls END AS calls,
            n.total_ms - CASE WHEN same THEN c.total_ms WHEN fresh THEN 0 ELSE n.total_ms END AS total_ms,
            n.pages - CASE WHEN same THEN c.pages WHEN fresh THEN 0 ELSE n.pages END AS pages
          FROM now_counted n
          CROSS JOIN last_run l
          LEFT JOIN ops.statement_counters c ON c.role = ${role} AND c.query_id = n.query_id
          CROSS JOIN LATERAL (SELECT
            coalesce(c.counted_since = n.counted_since AND c.calls <= n.calls, false) AS same,
            coalesce(n.counted_since > l.read_at OR c.counted_since <> n.counted_since
              OR c.calls > n.calls, false) AS fresh) AS kind
        )
        INSERT INTO ops.statement_stats AS s (day, query_id, calls, total_ms, pages)
        SELECT ${day}::date, query_id, calls, greatest(total_ms, 0), greatest(pages, 0)
        FROM since_then WHERE calls > 0
        ON CONFLICT (day, query_id) DO UPDATE SET calls = s.calls + excluded.calls,
          total_ms = s.total_ms + excluded.total_ms, pages = s.pages + excluded.pages`);
      statements = (statements ?? 0) + (rowCount ?? 0);
      await tx.execute(sql`DELETE FROM ops.statement_counters WHERE role = ${role}`);
      await tx.execute(sql`
        INSERT INTO ops.statement_counters
          (role, query_id, calls, total_ms, pages, counted_since, read_at)
        SELECT ${role}, query_id, calls, total_ms, pages, counted_since, ${readAt}::timestamptz
        FROM jsonb_to_recordset(${counted}::jsonb)
          AS r(query_id bigint, calls bigint, total_ms float8, pages bigint, counted_since timestamptz)`);
      const { rows: missing } = await tx.execute<{ query_id: string }>(sql`
        SELECT s.query_id::text AS query_id FROM ops.statement_stats s
        WHERE s.day = ${day}::date
          AND NOT EXISTS (SELECT 1 FROM ops.statement_texts t WHERE t.query_id = s.query_id)`);
      const wanted = new Set(missing.map((m) => m.query_id));
      const texts = rows
        .filter((r) => wanted.has(r.query_id))
        .map(({ query_id, text, complete }) => ({ query_id, text, complete }));
      if (texts.length > 0) {
        await tx.execute(sql`
          INSERT INTO ops.statement_texts (query_id, role, text, complete)
          SELECT query_id, ${role}, text, complete
          FROM jsonb_to_recordset(${JSON.stringify(texts)}::jsonb)
            AS r(query_id bigint, text text, complete boolean)
          ON CONFLICT DO NOTHING`);
      }
    }

    // Three times its median of the four weeks before, with enough calls to matter.
    const r = REGRESSION;
    await tx.execute(sql`
      WITH usual AS (
        SELECT query_id,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms / calls) AS ms,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY pages::float8 / calls) AS pages
        FROM ops.statement_stats
        WHERE day >= ${day}::date - ${r.baselineDays}::int AND day < ${day}::date
          AND calls >= ${r.minBaselineCalls}
        GROUP BY query_id HAVING count(*) >= ${r.minBaselineDays}
      )
      UPDATE ops.statement_stats s SET
        slower = s.calls >= ${r.minCalls} AND s.total_ms / s.calls >= ${r.factor} * u.ms
          AND s.total_ms - u.ms * s.calls >= ${r.minExtraMs},
        more_pages = s.calls >= ${r.minCalls} AND s.pages::float8 / s.calls >= ${r.factor} * u.pages
          AND s.pages::float8 / s.calls - u.pages >= ${r.minExtraPages}
      FROM usual u WHERE s.day = ${day}::date AND s.query_id = u.query_id`);

    const relations = await collectRelations(tx, day);

    for (const table of ["statement_stats", "index_stats", "table_stats"]) {
      await tx.execute(
        sql`DELETE FROM ${sql.raw(`ops.${table}`)} WHERE day < ${day}::date - ${STATISTICS_DAYS}::int`,
      );
    }
    await tx.execute(sql`
      DELETE FROM ops.statement_texts t
      WHERE NOT EXISTS (SELECT 1 FROM ops.statement_stats s WHERE s.query_id = t.query_id)`);
    return { day, statements, ...relations };
  });
}

async function collectRelations(tx: Tx, day: string): Promise<{ indexes: number; tables: number }> {
  // One statement reads, compares and stores: the counters move while it runs.
  const { rows } = await tx.execute<{ indexes: number; tables: number }>(sql`
    WITH last_run AS (
      SELECT max(read_at) AS read_at FROM ops.relation_counters
    ), now_counted AS MATERIALIZED (
      SELECT indexrelid AS relation, true AS is_index, relid AS of_table, idx_scan AS scans,
        0::bigint AS rows_read, 0::bigint AS live_rows
      FROM pg_stat_user_indexes
      UNION ALL
      SELECT relid, false, relid, seq_scan, seq_tup_read, n_live_tup FROM pg_stat_user_tables
    ), since_then AS MATERIALIZED (
      SELECT n.*,
        -- As for the statements; counters that went back have been reset.
        n.scans - CASE WHEN c.scans <= n.scans THEN c.scans
          WHEN c.scans IS NULL AND l.read_at IS NULL THEN n.scans ELSE 0 END AS new_scans,
        n.rows_read - CASE WHEN c.rows_read <= n.rows_read THEN c.rows_read
          WHEN c.rows_read IS NULL AND l.read_at IS NULL THEN n.rows_read ELSE 0 END AS new_rows_read,
        coalesce(pg_relation_size(n.relation), 0) AS size_bytes,
        coalesce(pg_partition_root(n.relation)::oid, n.relation) AS stored_as,
        coalesce(pg_partition_root(n.of_table)::oid, n.of_table) AS stored_table
      FROM now_counted n CROSS JOIN last_run l
      LEFT JOIN ops.relation_counters c ON c.relation = n.relation
    ), named AS (
      SELECT s.*, rn.nspname || '.' || rc.relname AS name, tn.nspname || '.' || tc.relname AS table_name
      FROM since_then s
      JOIN pg_class rc ON rc.oid = s.stored_as JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      JOIN pg_class tc ON tc.oid = s.stored_table JOIN pg_namespace tn ON tn.oid = tc.relnamespace
      WHERE tc.relpersistence <> 't'
    ), indexes AS (
      INSERT INTO ops.index_stats AS i (day, index_name, table_name, scans, size_bytes)
      SELECT ${day}::date, name, min(table_name), sum(new_scans), sum(size_bytes)
      FROM named WHERE is_index GROUP BY name
      ON CONFLICT (day, index_name) DO UPDATE
        SET scans = i.scans + excluded.scans, size_bytes = excluded.size_bytes
      RETURNING 1
    ), tables AS (
      INSERT INTO ops.table_stats AS t
        (day, table_name, full_scans, rows_read, live_rows, size_bytes)
      SELECT ${day}::date, name, sum(new_scans), sum(new_rows_read), sum(live_rows), sum(size_bytes)
      FROM named WHERE NOT is_index GROUP BY name
      ON CONFLICT (day, table_name) DO UPDATE
        SET full_scans = t.full_scans + excluded.full_scans,
          rows_read = t.rows_read + excluded.rows_read,
          live_rows = excluded.live_rows, size_bytes = excluded.size_bytes
      RETURNING 1
    ), counted AS (
      INSERT INTO ops.relation_counters AS c (relation, scans, rows_read, read_at)
      SELECT relation, scans, rows_read, now() FROM since_then
      ON CONFLICT (relation) DO UPDATE SET scans = excluded.scans,
        rows_read = excluded.rows_read, read_at = excluded.read_at
    )
    SELECT (SELECT count(*) FROM indexes)::int AS indexes, (SELECT count(*) FROM tables)::int AS tables`);
  // Dropped since the last run.
  await tx.execute(sql`DELETE FROM ops.relation_counters WHERE read_at < now()`);
  return rows[0]!;
}

export function databaseStatisticsTask(db: Database, retentionDb: Database | null): Task {
  return async (_payload, helpers) => {
    const result = await collectDatabaseStatistics(db, retentionDb);
    if (result.statements === null) {
      helpers.logger.warn("pg_stat_statements is not available: no statement statistics");
    }
    helpers.logger.info("database statistics stored", { ...result });
  };
}
