// SPDX-License-Identifier: AGPL-3.0-only
// Indexes that cost writes for nothing, and foreign keys that read a whole
// table (P3.26, docs/performance.md). Run by the integration tests on a
// freshly migrated database; the exceptions are in index-exceptions.ts.

import type pg from "pg";

import { COVERED_INDEXES, UNINDEXED_FOREIGN_KEYS } from "./index-exceptions.ts";

interface Queryable {
  query<R extends pg.QueryResultRow>(text: string): Promise<pg.QueryResult<R>>;
}

export interface IndexProblem {
  rule: "covered-index" | "foreign-key" | "exception";
  object: string;
  message: string;
}

// Our own tables, not partitions (their indexes follow the parent's).
const OUR_TABLES = `
  SELECT c.oid, n.nspname || '.' || c.relname AS name, n.nspname AS schema
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'graphile_worker')
    AND n.nspname NOT LIKE 'pg_temp%'`;

/**
 * B-tree indexes whose columns, in order, begin another's on the same table,
 * with the same operator class, collation, sort order and condition. A partial
 * index beside a full one is not covered: it is smaller, and made for its query.
 * A unique index is only covered by a unique one of exactly the same columns.
 */
const COVERED_SQL = `
  WITH tables AS (${OUR_TABLES}),
  indexes AS (
    SELECT t.schema || '.' || c.relname AS name, i.indexrelid, i.indrelid, i.indisunique,
      i.indnkeyatts AS n, i.indnatts > i.indnkeyatts AS includes, i.indnullsnotdistinct,
      coalesce(pg_get_expr(i.indpred, i.indrelid), '') AS condition,
      -- One text per column: what is indexed and how it is compared and sorted.
      ARRAY(SELECT concat_ws(' ', pg_get_indexdef(i.indexrelid, k, false), i.indclass[k - 1],
              i.indcollation[k - 1], i.indoption[k - 1])
            FROM generate_series(1, i.indnkeyatts) k ORDER BY k) AS columns
    FROM pg_index i JOIN tables t ON t.oid = i.indrelid
    JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am a ON a.oid = c.relam
    WHERE a.amname = 'btree'
  )
  SELECT DISTINCT ON (a.name) a.name, b.name AS covered_by
  FROM indexes a JOIN indexes b ON b.indrelid = a.indrelid AND b.indexrelid <> a.indexrelid
    AND a.condition = b.condition AND b.columns[1:a.n] = a.columns
  WHERE NOT a.includes AND (
    CASE WHEN a.indisunique
      THEN b.indisunique AND a.n = b.n AND a.indnullsnotdistinct = b.indnullsnotdistinct
        AND a.indexrelid > b.indexrelid
      -- Of two that are the same, the newer goes.
      ELSE b.indisunique OR b.n > a.n OR a.indexrelid > b.indexrelid END)
  ORDER BY a.name, b.name`;

/**
 * Foreign keys without a B-tree index that finds the referencing rows: one that
 * begins with the key's columns (in any order), or with one of them other than
 * club_id. A partial index counts only if it leaves out nothing but nulls of
 * the key. Keys of club_id alone are not checked: clubs are never deleted.
 */
const FOREIGN_KEYS_SQL = `
  WITH tables AS (${OUR_TABLES}),
  keys AS (
    SELECT t.name AS table_name, k.conrelid, k.confrelid::regclass::text AS parent,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY AS c(attnum, o)
            JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = c.attnum
            ORDER BY c.o) AS columns
    FROM pg_constraint k JOIN tables t ON t.oid = k.conrelid
    WHERE k.contype = 'f' AND k.conparentid = 0
  ),
  indexes AS (
    SELECT i.indrelid, pg_get_expr(i.indpred, i.indrelid) AS condition,
      ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, false)
            FROM generate_series(1, i.indnkeyatts) k ORDER BY k) AS columns
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am a ON a.oid = c.relam
    WHERE a.amname = 'btree' AND i.indisvalid
  )
  SELECT DISTINCT k.table_name || '(' || array_to_string(k.columns, ', ') || ')' AS name, k.parent
  FROM keys k
  WHERE k.columns <> ARRAY['club_id']
    AND NOT EXISTS (
      SELECT 1 FROM indexes i
      WHERE i.indrelid = k.conrelid
        AND (i.columns[1:cardinality(k.columns)] @> k.columns
          OR i.columns[1] = ANY (array_remove(k.columns, 'club_id')))
        AND (i.condition IS NULL
          OR i.condition IN (SELECT '(' || c || ' IS NOT NULL)' FROM unnest(k.columns) c)))
  ORDER BY name`;

export async function findIndexProblems(client: Queryable): Promise<IndexProblem[]> {
  const problems: IndexProblem[] = [];
  const { rows: covered } = await client.query<{ name: string; covered_by: string }>(COVERED_SQL);
  for (const { name, covered_by } of covered) {
    if (name in COVERED_INDEXES) continue;
    problems.push({
      rule: "covered-index",
      object: name,
      message: `costs writes for nothing: ${covered_by} begins with the same columns. Leave it out, or add it to index-exceptions.ts with a reason`,
    });
  }
  const { rows: keys } = await client.query<{ name: string; parent: string }>(FOREIGN_KEYS_SQL);
  for (const { name, parent } of keys) {
    if (name in UNINDEXED_FOREIGN_KEYS) continue;
    problems.push({
      rule: "foreign-key",
      object: name,
      message: `has no index that finds the rows of one of ${parent}: add one if erasing, merging, deleting the parent or a list needs it on a table that grows; otherwise add it to index-exceptions.ts with a reason`,
    });
  }
  // An exception that no longer applies would hide the next problem.
  const found = new Set([...covered, ...keys].map((r) => r.name));
  for (const name of [...Object.keys(COVERED_INDEXES), ...Object.keys(UNINDEXED_FOREIGN_KEYS)]) {
    if (found.has(name)) continue;
    problems.push({
      rule: "exception",
      object: name,
      message: "is in index-exceptions.ts but needs no exception: remove it",
    });
  }
  return problems;
}
