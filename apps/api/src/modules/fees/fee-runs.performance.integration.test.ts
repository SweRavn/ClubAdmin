// SPDX-License-Identifier: AGPL-3.0-only
// The budget of a large fee run (P3.10 part B, docs/performance.md): the
// load scenario's club of 10,000 members in 40 teams, charged a membership
// and a training fee, computed, confirmed and written within a minute,
// through the same code as the job. Every payer gets one invoice.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";

import { loadDemoData } from "../../seed/demodata.ts";
import { seed } from "../../seed/runner.ts";
import { SeedClock } from "../../seed/time.ts";
import { actor } from "../../testing/builders.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { FeeRunsService } from "./fee-runs.service.ts";

let t: TestDatabase;
let s: CoreServices;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  await seed(
    {
      db: t.db,
      services: s,
      clock: new SeedClock(),
      addPlatformOperator: () => Promise.resolve(),
      admin: async (sql) => {
        await t.query("admin", sql);
      },
      billingEnabled: false,
    },
    { scenario: "load", size: 1, data: loadDemoData() },
  );
}, 300_000);
afterAll(async () => {
  await t?.drop();
});

it("computes and sends the invoices of 10,000 members in under a minute", async () => {
  const { rows } = await t.query<{ club: string; treasurer: string; plans: string[] }>(
    "admin",
    `SELECT c.id AS club,
       (SELECT person_id FROM club_role_assignments WHERE club_id = c.id AND role = 'treasurer') AS treasurer,
       (SELECT array_agg(id::text) FROM fee_plans WHERE club_id = c.id) AS plans
     FROM clubs c WHERE c.slug = 'load-large'`,
  );
  const { club, treasurer, plans } = rows[0]!;
  const ctx = { ...actor(treasurer), clubId: club };
  const runs = new FeeRunsService(t.db, s.fees);

  let started = Date.now();
  const { id } = await runs.create(ctx, {
    name: "Årets avgifter",
    planIds: plans,
    onDate: new Date().toISOString().slice(0, 10),
  });
  await runs.runJob(club, id, true);
  const previewMs = Date.now() - started;
  const shown = await runs.run(ctx, id);
  expect(shown.status).toBe("previewed");
  // The adults pay for themselves; the children have nobody here.
  expect(shown.invoiceCount).toBeGreaterThan(7_000);

  started = Date.now();
  await runs.confirm(ctx, id);
  await runs.runJob(club, id, true);
  const sendMs = Date.now() - started;
  const done = await runs.run(ctx, id);
  expect(done).toMatchObject({ status: "confirmed", progress: shown.invoiceCount });
  const { rows: invoices } = await t.query<{ n: number; payers: number; total: string }>(
    "admin",
    `SELECT count(*)::int AS n, count(DISTINCT payer_person_id)::int AS payers,
       sum(total_minor)::text AS total FROM fee_invoices WHERE run_id = $1`,
    [id],
  );
  expect(invoices[0]).toEqual({
    n: shown.invoiceCount,
    payers: shown.invoiceCount,
    total: String(shown.totalMinor),
  });
  const summary = `${shown.invoiceCount} invoices: ${previewMs} ms to compute, ${sendMs} ms to write`;
  if (process.env.FEE_RUN_TIMES) process.stdout.write(`${summary}\n`);
  expect(previewMs + sendMs, summary).toBeLessThan(60_000);
}, 300_000);
