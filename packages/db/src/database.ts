// SPDX-License-Identifier: AGPL-3.0-only
// Tenant-scoped transactions (CLAUDE.md rule 1, ADR 0004). Every query runs in
// a transaction that first records who is acting and in which club, using
// transaction-local settings (set_config(..., true)), so row-level security,
// record history and audit events see them, and PgBouncer transaction pooling
// keeps working.

import { AsyncLocalStorage } from "node:async_hooks";

import type { DomainEventType } from "@clubadmin/shared";
import { DrizzleQueryError, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";

import { type ActorContext, type Settings, settingsFor, type TenantContext } from "./context.ts";
import { createPool, type PoolOptions } from "./internal/pool.ts";
import { compareMigrations, type MigrationStatus, readMigrationFiles } from "./migrate.ts";

/**
 * The transaction handle passed to withTenant/withActor/withSystem callbacks:
 * a Drizzle database bound to the transaction's connection. Do not nest
 * transactions; use SAVEPOINT through tx.execute if you need one.
 */
export type Tx = Omit<NodePgDatabase, "transaction" | "$client">;

export interface Database {
  /** Runs `fn` in a transaction scoped to one club, as the given actor. */
  withTenant<T>(context: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Runs `fn` as the given actor without a club (global tables such as people and accounts). */
  withActor<T>(context: ActorContext, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Runs `fn` as a background job (actor kind system_job), optionally in a club. */
  withSystem<T>(
    jobName: string,
    options: { clubId?: string; seedTime?: Date; causedBy?: string },
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T>;
  /** Checks connectivity (health checks). */
  ping(): Promise<void>;
  /** Pending or changed migrations compared with the files shipped with this version. */
  migrationStatus(): Promise<MigrationStatus>;
  close(): Promise<void>;
}

/** BEGIN and the context settings in one round trip (values are escaped literals). */
function beginSql(client: pg.PoolClient, settings: Settings, readOnly: boolean): string {
  const assignments = (Object.entries(settings) as [string, string][])
    .map(
      ([name, value]) =>
        `set_config(${client.escapeLiteral(name)}, ${client.escapeLiteral(value)}, true)`,
    )
    .join(", ");
  return `${readOnly ? "BEGIN READ ONLY" : "BEGIN"}; SELECT ${assignments}`;
}

/**
 * Drizzle wraps database errors in a message that includes the query
 * parameters, which may be personal data and would end up in logs. Rethrow
 * the underlying PostgreSQL error instead (its message has no values; its
 * `detail` may, and is redacted by the logger).
 */
export function unwrapQueryError(error: unknown): unknown {
  if (error instanceof DrizzleQueryError && error.cause instanceof Error) return error.cause;
  return error;
}

/** A domain event written in the current transaction (outbox.publish). */
export interface PublishedEvent {
  type: DomainEventType;
  payload: unknown;
}

/**
 * Runs before COMMIT, in the transaction, when it published domain events
 * (the API invalidates the authorization caches it changed, #8). The
 * returned function runs after COMMIT; its errors are ignored (the worker's
 * outbox handlers stay the guarantee).
 */
export type CommitHook = (
  events: readonly PublishedEvent[],
  tx: Tx,
) => Promise<(() => Promise<void>) | undefined>;

interface TransactionState {
  events: PublishedEvent[];
}

/**
 * The transaction this async call chain is in. Opening another one inside it
 * holds two connections for one request: under load the pool runs dry and
 * requests wait on each other (docs/performance.md, "One connection per
 * request"). Outside production that is an error, so tests find it.
 */
const inTransaction = new AsyncLocalStorage<TransactionState>();
const refuseNesting = process.env.NODE_ENV !== "production";

/** Notes an event published in the current transaction (for the commit hook). */
export function notePublished(type: DomainEventType, payload: unknown): void {
  inTransaction.getStore()?.events.push({ type, payload });
}

export interface DatabaseOptions extends PoolOptions {
  /**
   * Every transaction is READ ONLY (the history pool, P1.9: it may point at a
   * streaming replica, and reads must never write).
   */
  readOnly?: boolean;
  /** Called with the events each transaction published (see CommitHook). */
  onCommit?: CommitHook;
}

export function createDatabase(options: DatabaseOptions): Database {
  const pool = createPool(options);
  const migrationFiles = readMigrationFiles();

  const run = async <T>(settings: Settings, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    if (refuseNesting && inTransaction.getStore()) {
      throw new Error(
        "a transaction was opened inside another one (two connections for one request); run them one after the other",
      );
    }
    return inTransaction.run({ events: [] }, () => transaction(settings, fn));
  };

  const transaction = async <T>(settings: Settings, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    let broken: Error | undefined;
    let afterCommit: (() => Promise<void>) | undefined;
    let result: T;
    try {
      await client.query(beginSql(client, settings, options.readOnly ?? false));
      const tx = drizzle({ client, casing: "snake_case" });
      result = await fn(tx);
      const events = inTransaction.getStore()?.events ?? [];
      if (options.onCommit && events.length > 0) afterCommit = await options.onCommit(events, tx);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch((rollbackError: unknown) => {
        broken = rollbackError instanceof Error ? rollbackError : new Error("rollback failed");
      });
      throw unwrapQueryError(error);
    } finally {
      // A connection whose rollback failed is discarded rather than reused.
      client.release(broken);
    }
    // After the connection is back in the pool: never holds it for Valkey.
    if (afterCommit) await afterCommit().catch(() => undefined);
    return result;
  };

  return {
    withTenant: async (context, fn) => {
      if (!context.clubId) throw new Error("withTenant requires clubId");
      return run(
        settingsFor(context, context.clubId, { viewerPrivileged: context.viewerPrivileged }),
        fn,
      );
    },
    withActor: async (context, fn) => run(settingsFor(context), fn),
    withSystem: async (jobName, { clubId, seedTime, causedBy }, fn) =>
      run(
        settingsFor(
          {
            actorKind: "system_job",
            requestId: `job:${jobName}`,
            seedTime: seedTime ?? null,
            causedBy: causedBy ?? null,
          },
          clubId,
        ),
        fn,
      ),
    ping: async () => {
      await pool.query("SELECT 1");
    },
    migrationStatus: async () => {
      const { rows } = await pool.query<{ name: string; checksum: string }>(
        "SELECT name, checksum FROM app_meta.schema_migrations",
      );
      return compareMigrations(migrationFiles, rows);
    },
    close: () => pool.end(),
  };
}

/**
 * Runs `fn` under a savepoint: if it throws (e.g. a unique violation the
 * caller expects), the transaction rolls back to before `fn` and stays usable.
 */
export async function savepoint<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql.raw("SAVEPOINT clubadmin_savepoint"));
  try {
    const result = await fn();
    await tx.execute(sql.raw("RELEASE SAVEPOINT clubadmin_savepoint"));
    return result;
  } catch (error) {
    await tx.execute(sql.raw("ROLLBACK TO SAVEPOINT clubadmin_savepoint"));
    throw error;
  }
}
