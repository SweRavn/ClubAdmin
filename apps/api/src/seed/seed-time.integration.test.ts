// SPDX-License-Identifier: AGPL-3.0-only
// The demo scenario's time budget (docs/seed-data.md): measured in the timed
// pass, one file at a time (vitest.integration.config.ts). Beside other
// files loading data in parallel, CI's runner measured itself, not the seed.

import type { OperatorAppointment } from "@laganda/db/admin";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { afterAll, expect, it } from "vitest";

import { createCoreServices } from "../testing/services.ts";
import { loadDemoData } from "./demodata.ts";
import { seed } from "./runner.ts";
import { SeedClock } from "./time.ts";

let t: TestDatabase | undefined;

afterAll(async () => {
  await t?.drop();
});

// The demo has grown with every prompt (P2.10's call-ups and P2.11's sizes
// made CI's runner pass 15 s); each step's time is in the seed's output.
it("seeds the demo in under 20 seconds", async () => {
  t = await createTestDatabase();
  const db = t;
  await db.query("admin", "INSERT INTO app_meta.seed_mode DEFAULT VALUES");
  const started = performance.now();
  await seed(
    {
      db: db.db,
      services: createCoreServices(db.db),
      clock: new SeedClock(),
      addPlatformOperator: async (personId: string, appointment?: OperatorAppointment) => {
        await addOperator(db, personId, appointment);
      },
      admin: async (sql) => {
        await db.query("admin", sql);
      },
      billingEnabled: false,
    },
    { scenario: "demo", data: loadDemoData() },
  );
  expect(performance.now() - started).toBeLessThan(20_000);
}, 60_000);
