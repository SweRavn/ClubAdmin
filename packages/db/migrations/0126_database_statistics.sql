-- P3.26 part A (ADR 0084, decision 9): what the database's statements, indexes
-- and tables cost per day, from PostgreSQL's own statistics, stored by the
-- nightly job `ops:database_statistics` and kept for 90 days.
--
-- No personal data: numbers, names of tables and indexes, and the statements'
-- text without values (the job removes any that PostgreSQL left in).
-- No history (`ops.*` in history-exclusions.ts) and no created_at/updated_at:
-- a row belongs to its day, and there are thousands a day.
--
-- PostgreSQL's counters only grow, and start over when they are reset, when
-- the server crashes, or for one statement when its entry has been evicted.
-- The *_counters tables hold what the job read last; the difference is stored.
--
-- laganda_app reads and writes them with the privileges it has: a role sees
-- its own statements in pg_stat_statements. It gets no pg_read_all_stats,
-- which would also show Zitadel's statements.

-- A statement's text, once.
CREATE TABLE ops.statement_texts (
  query_id bigint PRIMARY KEY,
  -- The role that ran it; its plan is made as the same one.
  role text NOT NULL,
  text text NOT NULL CHECK (char_length(text) <= 20000),
  -- False when something was removed or cut: it cannot be explained.
  complete boolean NOT NULL
);
CREATE TABLE ops.statement_counters (
  role text NOT NULL,
  query_id bigint NOT NULL,
  calls bigint NOT NULL,
  total_ms double precision NOT NULL,
  pages bigint NOT NULL,
  -- Since when PostgreSQL has counted this entry: another time, another count.
  counted_since timestamptz NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (role, query_id)
);
CREATE TABLE ops.statement_stats (
  day date NOT NULL,
  query_id bigint NOT NULL,
  calls bigint NOT NULL CHECK (calls > 0),
  total_ms double precision NOT NULL,
  -- 8 KB pages, from memory or disk.
  pages bigint NOT NULL,
  -- Three times its median of the four weeks before (the alerts).
  slower boolean NOT NULL DEFAULT false,
  more_pages boolean NOT NULL DEFAULT false,
  PRIMARY KEY (day, query_id)
);
--> statement-breakpoint
-- Tables and indexes; a partition is counted by itself and stored with its parent.
CREATE TABLE ops.relation_counters (
  relation oid PRIMARY KEY,
  scans bigint NOT NULL,
  rows_read bigint NOT NULL,
  read_at timestamptz NOT NULL
);
CREATE TABLE ops.index_stats (
  day date NOT NULL,
  index_name text NOT NULL,
  table_name text NOT NULL,
  scans bigint NOT NULL,
  size_bytes bigint NOT NULL,
  PRIMARY KEY (day, index_name)
);
CREATE TABLE ops.table_stats (
  day date NOT NULL,
  table_name text NOT NULL,
  -- Reads from end to end, and the rows they read.
  full_scans bigint NOT NULL,
  rows_read bigint NOT NULL,
  live_rows bigint NOT NULL,
  size_bytes bigint NOT NULL,
  PRIMARY KEY (day, table_name)
);
--> statement-breakpoint
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['statement_texts', 'statement_counters', 'statement_stats',
    'relation_counters', 'index_stats', 'table_stats'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY app_all ON ops.%I TO laganda_app USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ops.%I TO laganda_app', t);
  END LOOP;
END
$grants$;
