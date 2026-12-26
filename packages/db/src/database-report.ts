// SPDX-License-Identifier: AGPL-3.0-only
// What `pnpm ops:database-report` shows (P3.26, ADR 0084 decision 9): the
// dearest statements, indexes nobody has used and large tables read from end
// to end, from what the nightly job has stored (`ops.*_stats`). Connects as
// laganda_app, not as a superuser: a statement's plan is then the one it gets,
// with row-level security.

import pg from "pg";

export interface ReportOptions {
  /** laganda_app. */
  url: string;
  /** laganda_retention, for the plans of the retention jobs' statements. */
  retentionUrl?: string | undefined;
  /** The statements and tables of the last so many days. */
  days: number;
  /** Indexes without a scan since this day (YYYY-MM-DD); default: all that is kept. */
  unusedSince?: string | undefined;
  top: number;
  plans: boolean;
}

export interface StatementCost {
  queryId: string;
  role: string | null;
  text: string | null;
  calls: number;
  totalMs: number;
  pages: number;
  /** Of all statements' time, 0–1. */
  share: number;
  /** Days on which it was three times slower, or read three times as much, as usual. */
  slowerDays: number;
  morePagesDays: number;
  plan: string[] | null;
  /** Why there is no plan. */
  noPlan: string | null;
}

export interface DatabaseReport {
  /** The days with figures, YYYY-MM-DD; null before the first night's run. */
  period: { from: string; to: string; days: number } | null;
  statements: StatementCost[];
  unused: { since: string | null; indexes: { name: string; table: string; sizeBytes: number }[] };
  tables: {
    name: string;
    scans: number;
    rowsRead: number;
    liveRows: number;
    sizeBytes: number;
  }[];
}

/** A table smaller than this is best read whole. */
export const LARGE_TABLE_ROWS = 10_000;

async function withClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({
    connectionString: url,
    application_name: "laganda-database-report",
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * The plan PostgreSQL would make without knowing the values. EXPLAIN does not
 * run the statement, and the transaction may not write.
 */
async function genericPlan(
  client: pg.Client,
  text: string,
): Promise<{ plan: string[] | null; noPlan: string | null }> {
  // The simple protocol, as the other would plan for the values sent (nulls); it
  // takes several statements, which a stored text never holds.
  if (text.includes(";")) return { plan: null, noPlan: "it is not one statement" };
  await client.query("BEGIN READ ONLY");
  try {
    await client.query("SET LOCAL statement_timeout = '5s'");
    const { rows } = await client.query<{ "QUERY PLAN": string }>(`EXPLAIN (GENERIC_PLAN) ${text}`);
    return { plan: rows.map((r) => r["QUERY PLAN"]), noPlan: null };
  } catch (error) {
    // The code only: a message can quote the statement.
    return {
      plan: null,
      noPlan: `PostgreSQL refused (${(error as { code?: string }).code ?? "?"})`,
    };
  } finally {
    await client.query("ROLLBACK");
  }
}

/** Runs a statement: a client of its own, or a transaction of the API's. */
export type ReportQuery = <T extends Record<string, unknown>>(
  text: string,
  values: readonly unknown[],
) => Promise<{ rows: T[] }>;

/** The report without plans, from the stored numbers alone (also the console's page). */
export async function readStoredReport(
  query: ReportQuery,
  options: Pick<ReportOptions, "days" | "unusedSince" | "top">,
): Promise<DatabaseReport> {
  // index_stats has a row per index and day, also when nothing was used.
  const { rows: periods } = await query<{
    from: string | null;
    to: string | null;
    days: number;
  }>(
    `SELECT min(day)::text AS "from", max(day)::text AS "to", count(DISTINCT day)::int AS days
     FROM ops.index_stats
     WHERE day > (SELECT max(day) FROM ops.index_stats) - $1::int`,
    [options.days],
  );
  const { from, to, days } = periods[0]!;
  if (!from || !to) {
    return { period: null, statements: [], unused: { since: null, indexes: [] }, tables: [] };
  }

  const { rows: statements } = await query<
    Omit<StatementCost, "plan" | "noPlan"> & {
      complete: boolean | null;
    }
  >(
    `SELECT s.query_id::text AS "queryId", t.role, t.text, t.complete,
       sum(s.calls)::float8 AS calls, sum(s.total_ms) AS "totalMs", sum(s.pages)::float8 AS pages,
       sum(s.total_ms) / nullif(sum(sum(s.total_ms)) OVER (), 0) AS share,
       count(*) FILTER (WHERE s.slower)::int AS "slowerDays",
       count(*) FILTER (WHERE s.more_pages)::int AS "morePagesDays"
     FROM ops.statement_stats s LEFT JOIN ops.statement_texts t USING (query_id)
     WHERE s.day BETWEEN $1::date AND $2::date
     GROUP BY s.query_id, t.role, t.text, t.complete
     -- What an alert was about first, then the dearest.
     ORDER BY bool_or(s.slower OR s.more_pages) DESC, sum(s.total_ms) DESC
     LIMIT $3`,
    [from, to, options.top],
  );
  // Whole period: an index used once a year is still used, so the more days the better.
  // Unique indexes and those behind constraints do their work without being read.
  const { rows: unused } = await query<{ name: string; table: string; sizeBytes: number }>(
    `WITH counted AS (
       SELECT index_name, sum(scans) AS scans FROM ops.index_stats
       WHERE $1::date IS NULL OR day >= $1::date GROUP BY index_name)
     SELECT i.index_name AS name, i.table_name AS "table", i.size_bytes::float8 AS "sizeBytes"
     FROM ops.index_stats i JOIN counted c USING (index_name)
     JOIN pg_namespace n ON n.nspname = split_part(i.index_name, '.', 1)
     JOIN pg_class r ON r.relnamespace = n.oid AND r.relname = split_part(i.index_name, '.', 2)
     JOIN pg_index x ON x.indexrelid = r.oid
     WHERE i.day = $2::date AND c.scans = 0 AND NOT x.indisunique AND NOT x.indisexclusion
       AND i.table_name NOT LIKE 'graphile_worker.%'
     ORDER BY i.size_bytes DESC, i.index_name`,
    [options.unusedSince ?? null, to],
  );
  const { rows: since } = await query<{ since: string | null }>(
    "SELECT min(day)::text AS since FROM ops.index_stats WHERE $1::date IS NULL OR day >= $1::date",
    [options.unusedSince ?? null],
  );
  const { rows: tables } = await query<DatabaseReport["tables"][number]>(
    `SELECT table_name AS name, sum(full_scans)::float8 AS scans, sum(rows_read)::float8 AS "rowsRead",
       max(live_rows)::float8 AS "liveRows", max(size_bytes)::float8 AS "sizeBytes"
     FROM ops.table_stats WHERE day BETWEEN $1::date AND $2::date
     GROUP BY table_name HAVING sum(full_scans) > 0 AND max(live_rows) >= $3
     ORDER BY sum(rows_read) DESC LIMIT $4`,
    [from, to, LARGE_TABLE_ROWS, options.top],
  );
  return {
    period: { from, to, days },
    statements: statements.map(({ complete, ...s }) => ({
      ...s,
      plan: null,
      noPlan: complete ? null : "its text is not complete",
    })),
    unused: { since: since[0]!.since, indexes: unused },
    tables,
  };
}

export async function readDatabaseReport(options: ReportOptions): Promise<DatabaseReport> {
  const report = await withClient(options.url, (client) =>
    readStoredReport((text, values) => client.query(text, [...values]), options),
  );

  if (options.plans) {
    const urls: [string, string | undefined][] = [
      ["laganda_app", options.url],
      ["laganda_retention", options.retentionUrl],
    ];
    for (const [role, url] of urls) {
      const wanted = report.statements.filter((s) => s.role === role && s.text && !s.noPlan);
      if (wanted.length === 0) continue;
      if (!url) {
        for (const s of wanted) s.noPlan = `run by ${role}, whose address is not set`;
        continue;
      }
      await withClient(url, async (client) => {
        for (const s of wanted) Object.assign(s, await genericPlan(client, s.text!));
      });
    }
  }
  return report;
}
