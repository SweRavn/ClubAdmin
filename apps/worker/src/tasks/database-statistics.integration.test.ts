// SPDX-License-Identifier: AGPL-3.0-only
// The nightly statistics (P3.26): differences between runs, also when the
// counters start over; what an alert is about; no value and no name in what is
// stored or reported; the report's plans.
import { createDatabase, type Database, sql } from "@laganda/db";
import { readDatabaseReport } from "@laganda/db/admin";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readDatabaseMetrics } from "./database-metrics.ts";
import { collectDatabaseStatistics, REGRESSION } from "./database-statistics.ts";

let t: TestDatabase;
let retention: Database;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  retention = createDatabase({ url: t.url("retention"), max: 1 });
});
afterAll(async () => {
  await retention?.close();
  await t?.drop();
});
beforeEach(async () => {
  await t.query(
    "admin",
    `TRUNCATE ops.statement_texts, ops.statement_counters, ops.statement_stats,
       ops.relation_counters, ops.index_stats, ops.table_stats`,
  );
});

const collect = () => collectDatabaseStatistics(t.db, retention);
/** Resets only this database's entries: other test files share the server. */
const reset = () =>
  t.query(
    "admin",
    `SELECT pg_stat_statements_reset(0,
       (SELECT oid FROM pg_database WHERE datname = current_database()), 0)`,
  );
/** Runs the statement whose figures the tests follow. */
const run = (times: number, db: Database = t.db) =>
  db.withSystem("test:statistics", {}, async (tx) => {
    for (let i = 0; i < times; i++) {
      await tx.execute(
        sql`SELECT count(*) AS probe_statement FROM public.clubs WHERE name = ${"x"}`,
      );
    }
  });
const probe = async () =>
  (
    await t.query<{ calls: number; days: number; role: string }>(
      "admin",
      `SELECT sum(s.calls)::int AS calls, count(*)::int AS days, min(t.role) AS role
       FROM ops.statement_stats s JOIN ops.statement_texts t USING (query_id)
       WHERE t.text LIKE '%AS probe_statement%'`,
    )
  ).rows[0]!;

describe("ops:database_statistics", () => {
  it("stores what has happened since the last run, also after a reset", async () => {
    await run(5);
    // The first run cannot know when the calls were made.
    expect((await collect()).statements).toBe(0);
    await run(3);
    await collect();
    expect(await probe()).toEqual({ calls: 3, days: 1, role: "laganda_app" });
    // Nothing since: nothing added, the same day.
    await collect();
    expect((await probe()).calls).toBe(3);
    // Counted from zero again: more calls than before the reset, and none are lost.
    await run(1);
    await collect();
    await reset();
    await run(20);
    await collect();
    expect(await probe()).toEqual({ calls: 24, days: 1, role: "laganda_app" });
  });

  it("counts a new statement whole, and the retention role's own", async () => {
    await collect();
    await reset();
    await run(4, retention);
    await collect();
    expect(await probe()).toEqual({ calls: 4, days: 1, role: "laganda_retention" });
  });

  it("stores the scans of indexes and tables, a partition's with its parent", async () => {
    await collect();
    await t.query("admin", "SET enable_indexscan = off; SELECT count(*) FROM public.chat_messages");
    await t.query("admin", "SELECT count(*) FROM public.seasons");
    const seasons = async () =>
      (
        await t.query<{ n: number }>(
          "admin",
          "SELECT coalesce(sum(full_scans), 0)::int AS n FROM ops.table_stats WHERE table_name = 'public.seasons'",
        )
      ).rows[0]!.n;
    // The counters reach the shared statistics when the session ends.
    await expect.poll(async () => (await collect(), seasons()), { timeout: 15_000 }).toBe(1);
    // Statistics that went back (a crash, pg_stat_reset) start over from zero.
    await t.query("admin", "SELECT pg_stat_reset()");
    await collect();
    expect(await seasons()).toBeLessThanOrEqual(2);
    const { rows } = await t.query<{ partitions: number; parents: number; negative: number }>(
      "admin",
      `SELECT count(*) FILTER (WHERE table_name ~ 'chat_messages_\\d')::int AS partitions,
         count(*) FILTER (WHERE table_name = 'public.chat_messages')::int AS parents,
         count(*) FILTER (WHERE full_scans < 0 OR rows_read < 0)::int AS negative
       FROM ops.table_stats`,
    );
    expect(rows[0]).toEqual({ partitions: 0, parents: 1, negative: 0 });
  });

  it("keeps 90 days, and a text as long as there are figures for it", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.statement_texts VALUES (1, 'laganda_app', 'SELECT old', true),
         (2, 'laganda_app', 'SELECT kept', true)`,
    );
    await t.query(
      "admin",
      `INSERT INTO ops.statement_stats (day, query_id, calls, total_ms, pages)
       VALUES (current_date - 95, 1, 1, 1, 1), (current_date - 95, 2, 1, 1, 1),
         (current_date - 85, 2, 1, 1, 1)`,
    );
    await collect();
    const { rows } = await t.query<{ query_id: string; days: number }>(
      "admin",
      `SELECT t.query_id, count(*)::int AS days FROM ops.statement_texts t
       JOIN ops.statement_stats USING (query_id) WHERE t.query_id IN (1, 2) GROUP BY 1`,
    );
    expect(rows).toEqual([{ query_id: "2", days: 1 }]);
  });

  it("marks a statement far above its four-week median, with enough calls", async () => {
    // Id, calls, ms and pages per call: usual, and on the last day.
    const cases: [number, number, number, number, number, number, boolean, boolean][] = [
      [1, 1_000, 5, 10, 20, 10, true, false], // four times slower
      [2, 1_000, 5, 10, 5, 100, false, true], // ten times the pages
      [3, 1_000, 5, 10, 14, 29, false, false], // less than three times
      [4, REGRESSION.minCalls - 1, 5, 10, 5_000, 900, false, false], // too few calls
      [5, 1_000, 0.1, 1, 1, 10, false, false], // ten times, but nothing to notice
    ];
    for (const [id, calls, ms, pages, lastMs, lastPages] of cases) {
      await t.query(
        "admin",
        `INSERT INTO ops.statement_stats (day, query_id, calls, total_ms, pages)
         SELECT ((now() - interval '12 hours') AT TIME ZONE 'UTC')::date - d, $1, $2::int,
           $2 * CASE WHEN d = 0 THEN $5::float8 WHEN d = 3 THEN 900 ELSE $3::float8 END,
           $2 * CASE WHEN d = 0 THEN $6::int WHEN d = 3 THEN 900 ELSE $4::int END
         FROM generate_series(0, 20) d`,
        [id, calls, ms, pages, lastMs, lastPages],
      );
    }
    // Six days are too few to say what is usual.
    await t.query(
      "admin",
      `INSERT INTO ops.statement_stats (day, query_id, calls, total_ms, pages)
       SELECT ((now() - interval '12 hours') AT TIME ZONE 'UTC')::date - d, 6, 1000,
         CASE WHEN d = 0 THEN 900000 ELSE 1000 END, 1000 FROM generate_series(0, 6) d`,
    );
    await collect();
    const { rows } = await t.query<{ id: number; slower: boolean; more_pages: boolean }>(
      "admin",
      `SELECT query_id::int AS id, slower, more_pages FROM ops.statement_stats
       WHERE query_id BETWEEN 1 AND 6 AND day = (SELECT max(day) FROM ops.statement_stats)
       ORDER BY 1`,
    );
    expect(rows).toEqual([
      ...cases.map(([id, , , , , , slower, more_pages]) => ({ id, slower, more_pages })),
      { id: 6, slower: false, more_pages: false },
    ]);
    expect(await readDatabaseMetrics(t.db)).toMatchObject({
      statementsSlower: 1,
      statementsMorePages: 1,
    });
    // The report puts them first.
    const report = await readDatabaseReport({ url: t.url("app"), days: 7, top: 2, plans: false });
    expect(report.statements.map((s) => s.queryId).sort()).toEqual(["1", "2"]);
  });

  it("stores and reports no value and no name", async () => {
    await collect();
    await reset();
    const name = "Zebulon Qvistberg";
    const session = await t.connect("app");
    try {
      const literal = `'${name}'`;
      await session.query("SELECT set_config('app.actor_kind', 'system_job', false)");
      // As the application sends it, and as it should never be sent.
      await session.query("SELECT id FROM people WHERE given_name || ' ' || family_name = $1", [
        name,
      ]);
      await session.query(`SELECT id FROM people WHERE family_name = ${literal}`);
      await session.query(`SELECT id /* ${name} */ FROM people -- ${name}\n WHERE false`);
      await session.query(`SELECT id FROM people WHERE family_name IN (${literal}, 'x', 'y')`);
      // Utility statements: PostgreSQL does not take the values out of all of them.
      await session.query(`SET application_name = ${literal}`);
      await session.query(`SELECT set_config('app.lookup', ${literal}, false)`);
      await session.query(
        `DO $$ BEGIN PERFORM 1 FROM people WHERE family_name = ${literal}; END $$`,
      );
      await session.query(`PREPARE probe AS SELECT id FROM people WHERE family_name = ${literal}`);
      await session.query("EXECUTE probe");
      await session.query(`EXPLAIN SELECT id FROM people WHERE family_name = ${literal}`);
      await session.query(`COPY (SELECT ${literal}) TO STDOUT`).catch(() => undefined);
      await session.query(`BEGIN; DECLARE c CURSOR FOR SELECT ${literal}; COMMIT`);
    } finally {
      await session.end();
    }
    const left = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM pg_stat_statements WHERE query LIKE $1
         AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      [`%${name}%`],
    );
    // Otherwise the test proves nothing.
    expect(left.rows[0]!.n).toBeGreaterThan(0);

    await collect();
    for (const table of [
      "statement_texts",
      "statement_counters",
      "statement_stats",
      "relation_counters",
      "index_stats",
      "table_stats",
    ]) {
      const { rows } = await t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM ops.${table} x WHERE x::text ~* 'zebulon|qvistberg'`,
      );
      expect(rows[0]!.n, table).toBe(0);
    }
    const { rows: texts } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM ops.statement_texts WHERE text ILIKE '%FROM people%'",
    );
    expect(texts[0]!.n).toBeGreaterThanOrEqual(3);

    const report = await readDatabaseReport({
      url: t.url("app"),
      retentionUrl: t.url("retention"),
      days: 7,
      top: 100,
      plans: true,
    });
    expect(JSON.stringify(report)).not.toMatch(/zebulon|qvistberg/i);
    const explained = report.statements.filter((s) => s.text?.includes("family_name = $1"));
    expect(explained.length).toBeGreaterThan(0);
    for (const s of explained) expect(s.plan?.join("\n"), s.noPlan ?? "").toMatch(/Scan/);
  });

  it("explains without running, and only one statement", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.statement_texts VALUES
         (1, 'laganda_app', 'DELETE FROM ops.table_stats WHERE table_name = $1', true),
         (2, 'laganda_app', 'SELECT 1; DELETE FROM ops.statement_stats', true),
         (3, 'laganda_app', 'SELECT ''…''', false)`,
    );
    await collect();
    await t.query(
      "admin",
      `INSERT INTO ops.statement_texts VALUES
         (1, 'laganda_app', 'DELETE FROM ops.table_stats WHERE table_name = $1', true),
         (2, 'laganda_app', 'SELECT 1; DELETE FROM ops.statement_stats', true),
         (3, 'laganda_app', 'SELECT ''…''', false)
       ON CONFLICT DO NOTHING`,
    );
    await t.query(
      "admin",
      `INSERT INTO ops.statement_stats (day, query_id, calls, total_ms, pages)
       SELECT max(day), q, 1, 100, 1 FROM ops.index_stats, generate_series(1, 3) q GROUP BY q`,
    );
    const report = await readDatabaseReport({ url: t.url("app"), days: 7, top: 100, plans: true });
    const by = (id: string) => report.statements.find((s) => s.queryId === id)!;
    expect(by("1").plan?.[0]).toMatch(/^Delete on table_stats/);
    expect(by("2")).toMatchObject({ plan: null, noPlan: "it is not one statement" });
    expect(by("3")).toMatchObject({ plan: null, noPlan: "its text is not complete" });
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT (SELECT count(*) FROM ops.table_stats)::int AS n",
    );
    expect(rows[0]!.n).toBeGreaterThan(100);
    // Unique indexes are never on the list of the unused.
    expect(report.unused.indexes.length).toBeGreaterThan(0);
    expect(report.unused.indexes.map((i) => i.name)).not.toContain(
      "public.payments_club_id_unique",
    );
  });

  it("does without pg_stat_statements", async () => {
    await t.query("admin", "DROP EXTENSION pg_stat_statements");
    try {
      const result = await collect();
      expect(result.statements).toBeNull();
      expect(result.indexes).toBeGreaterThan(100);
    } finally {
      await t.query("admin", "CREATE EXTENSION pg_stat_statements");
    }
  });
});
