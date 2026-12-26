// SPDX-License-Identifier: AGPL-3.0-only
// Test helpers for integration tests against a real PostgreSQL
// (`pnpm dev:services`, then `pnpm test:integration`).

import { uuidv7 } from "@laganda/shared";
import pg from "pg";
import { expect } from "vitest";

import type { TenantContext } from "../context.ts";
import { createDatabase, type Database, type Tx } from "../database.ts";
import { appointOperator, type OperatorAppointment } from "../operator-admin.ts";
import type { ROLES } from "../roles.ts";
import { withDatabase } from "../urls.ts";
import { testEnv } from "./env.ts";
import { cloneTemplate, dropDatabase, withAdmin } from "./template.ts";

export { countQueries } from "./query-counter.ts";
export { cheapestCost, costDetails, type StatementCost } from "./statement-cost.ts";

/** A platform operator, with every capability unless some are named (P3.26). */
export async function addOperator(
  t: Pick<TestDatabase, "query">,
  personId: string,
  appointment?: OperatorAppointment,
): Promise<string> {
  const id = await appointOperator((text, v) => t.query("admin", text, v), personId, appointment);
  if (!id) throw new Error("already an operator");
  return id;
}

export interface TestDatabase {
  name: string;
  /** laganda_app, as the API and worker use it. */
  db: Database;
  /** Connection URL for a role, e.g. for the worker or for privilege tests. */
  url(role: keyof typeof ROLES): string;
  /** Runs SQL as a role in its own connection (e.g. owner for fixture tables, admin for "no context" changes). */
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    role: keyof typeof ROLES | "admin",
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
  /** A dedicated connection (e.g. to hold a transaction open across concurrent steps). Call end(). */
  connect(role: keyof typeof ROLES | "admin"): Promise<TestSession>;
  /**
   * A connection pool for code that takes one (Graphile Worker's `pgPool`),
   * with the error listeners of createPool and closed by drop(): a pool the
   * library creates itself may still be closing a connection when drop()
   * terminates it, which Vitest reports as an uncaught error.
   */
  pgPool(role: keyof typeof ROLES): pg.Pool;
  drop(): Promise<void>;
}

export interface TestSession {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
  end(): Promise<void>;
}

/** A fresh, migrated database for one test file. Call drop() in afterAll. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const env = testEnv();
  const name = `laganda_test_${uuidv7().replace(/-/g, "").slice(-16)}`;
  await cloneTemplate(name);
  const db = createDatabase({
    url: env.urlFor("app", name),
    applicationName: "laganda-test",
    max: 5,
  });
  const pools: pg.Pool[] = [];
  return {
    name,
    db,
    url: (role) => env.urlFor(role, name),
    pgPool(role) {
      const pool = new pg.Pool({
        connectionString: env.urlFor(role, name),
        max: 4,
        application_name: "laganda-test",
      });
      // As createPool: no uncaught error when the server ends an idle or closing client.
      pool.on("error", () => undefined);
      pool.on("connect", (client) => {
        client.on("error", () => undefined);
      });
      pools.push(pool);
      return pool;
    },
    async query(role, text, values) {
      if (role === "admin") return withAdmin(name, (client) => client.query(text, values));
      const client = new pg.Client({ connectionString: env.urlFor(role, name) });
      await client.connect();
      try {
        return await client.query(text, values);
      } finally {
        await client.end();
      }
    },
    async connect(role) {
      const client = new pg.Client({
        connectionString:
          role === "admin" ? withDatabase(env.adminUrl, name) : env.urlFor(role, name),
      });
      await client.connect();
      return {
        query: (text, values) => client.query(text, values),
        end: () => client.end(),
      };
    },
    async drop() {
      await Promise.all(pools.map((pool) => pool.end()));
      await db.close();
      await dropDatabase(name);
    },
  };
}

/**
 * Club IDs for infrastructure tests on fixture tables (no clubs rows). Tests
 * of domain tables create real clubs with the API's buildClub() builder.
 */
export function createTestClubs(count: number): string[] {
  return Array.from({ length: count }, () => uuidv7());
}

/** Context of a person (new random ID unless given) acting in a club. */
export function asPerson(
  personId: string = uuidv7(),
  clubId: string,
  extra: Partial<TenantContext> = {},
): TenantContext {
  return { actorKind: "person", personId, clubId, requestId: `test-${uuidv7()}`, ...extra };
}

function isEmptyResult(result: unknown): boolean {
  if (result === null || result === undefined) return true;
  if (Array.isArray(result)) return result.length === 0;
  if (typeof result === "object") {
    const r = result as {
      rowCount?: unknown;
      rows?: unknown;
      statusCode?: unknown;
      status?: unknown;
    };
    if (r.statusCode === 404 || r.status === 404) return true;
    if (typeof r.rowCount === "number") return r.rowCount === 0;
    if (Array.isArray(r.rows)) return r.rows.length === 0;
  }
  return false;
}

/**
 * Runs `fn` as a person of `otherClubId` and asserts it sees or changes nothing
 * (empty array, null/undefined, rowCount 0, or a 404 response).
 */
export async function expectTenantIsolation(
  db: Database,
  otherClubId: string,
  fn: (tx: Tx) => Promise<unknown>,
): Promise<void> {
  const result = await db.withTenant(asPerson(undefined, otherClubId), fn);
  expect(
    isEmptyResult(result),
    `expected no rows from another club, got ${JSON.stringify(result)}`,
  ).toBe(true);
}

export { ensureTemplate, TEMPLATE_DATABASE } from "./template.ts";
