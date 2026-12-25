// SPDX-License-Identifier: AGPL-3.0-only
// Whether autovacuum keeps up (docs/operations/production.md, "Vacuum and
// memory"), as OpenTelemetry gauges: the largest share of its own limit that
// any table's dead rows have reached, and the age of the oldest transaction ID
// in any of the server's databases. A job every five minutes reads PostgreSQL's
// statistics, which hold table names and counts and no data; the alerts are in
// infra/docker/observability/alerts.yml.

import { type Database, sql } from "@laganda/db";
import { metrics } from "@opentelemetry/api";
import type { Task } from "graphile-worker";

/** Fewer dead rows than this cost nothing, whatever the table's own limit says. */
export const DEAD_ROWS_THAT_MATTER = 10_000;

export interface DatabaseMetricsSnapshot {
  /** Dead rows over the number at which autovacuum starts; above 1 it is due. */
  vacuumBacklog: number;
  /** Transactions since the oldest one not yet frozen (multixacts likewise). */
  transactionIdAge: number;
}

let snapshot: DatabaseMetricsSnapshot | null = null;
let registered = false;

function registerGauges(): void {
  if (registered) return;
  registered = true;
  const meter = metrics.getMeter("laganda-worker");
  const backlog = meter.createObservableGauge("laganda.database.vacuum.backlog", {
    description: "Dead rows over the number at which autovacuum starts, the worst table",
  });
  const age = meter.createObservableGauge("laganda.database.transaction_id.age", {
    description: "Age of the oldest transaction ID not yet frozen, the worst database",
  });
  meter.addBatchObservableCallback(
    (result) => {
      if (!snapshot) return;
      result.observe(backlog, snapshot.vacuumBacklog);
      result.observe(age, snapshot.transactionIdAge);
    },
    [backlog, age],
  );
}

export async function readDatabaseMetrics(db: Database): Promise<DatabaseMetricsSnapshot> {
  return db.withSystem("ops:database_metrics", {}, async (tx) => {
    const { rows } = await tx.execute<{ backlog: number; age: number }>(sql`
      SELECT
        (SELECT coalesce(max(s.n_dead_tup / (
             current_setting('autovacuum_vacuum_threshold')::float8
             + current_setting('autovacuum_vacuum_scale_factor')::float8
               * greatest(c.reltuples, 0))), 0)::float8
         FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid
         WHERE s.n_dead_tup >= ${DEAD_ROWS_THAT_MATTER}) AS backlog,
        (SELECT max(greatest(age(datfrozenxid), mxid_age(datminmxid)))::float8
         FROM pg_database) AS age`);
    return { vacuumBacklog: rows[0]!.backlog, transactionIdAge: rows[0]!.age };
  });
}

export function databaseMetricsTask(db: Database): Task {
  registerGauges();
  return async () => {
    snapshot = await readDatabaseMetrics(db);
  };
}
