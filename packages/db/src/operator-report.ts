// SPDX-License-Identifier: AGPL-3.0-only
// The database report for the operator console (P3.26): the stored numbers,
// read in the operator's own transaction. Plans are in `pnpm
// ops:database-report` only: the API never runs EXPLAIN.

import { type SQL, sql } from "drizzle-orm";

import type { Tx } from "./database.ts";
import { type DatabaseReport, readStoredReport, type ReportQuery } from "./database-report.ts";

export type { DatabaseReport };

/** `$1`-style text with its values, as a statement of the transaction. */
function statement(text: string, values: readonly unknown[]): SQL {
  const parts = text.split(/\$(\d+)/);
  return sql.join(
    parts.map((part, i) => (i % 2 === 0 ? sql.raw(part) : sql`${values[Number(part) - 1]}`)),
  );
}

export function storedDatabaseReport(
  tx: Tx,
  options: { days: number; top: number },
): Promise<DatabaseReport> {
  const query: ReportQuery = async <T extends Record<string, unknown>>(
    text: string,
    values: readonly unknown[],
  ) => ({ rows: (await tx.execute(statement(text, values))).rows as T[] });
  return readStoredReport(query, options);
}
