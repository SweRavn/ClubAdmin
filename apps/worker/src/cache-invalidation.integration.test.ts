// SPDX-License-Identifier: AGPL-3.0-only
// How soon a permission change reaches the API's caches. Measured in time, so
// it runs alone (vitest.integration.config.ts).
import { outbox } from "@laganda/db";
import {
  asPerson,
  createTestClubs,
  createTestDatabase,
  type TestDatabase,
} from "@laganda/db/testing";
import { createLogger } from "@laganda/server-kit";
import { relationshipVersionKey, uuidv7 } from "@laganda/shared";
import { run } from "graphile-worker";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { graphileLogger } from "./graphile-logger.ts";
import { createOutboxHandlers } from "./outbox-handlers.ts";
import { createTaskList } from "./tasks/index.ts";

let t: TestDatabase;
const logger = graphileLogger(createLogger({ service: "test", level: "silent" }));

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

describe("authorization cache invalidation", () => {
  it("bumps the relationship version within a second of a committed role change", async () => {
    const valkey = new Redis(process.env.VALKEY_URL ?? "redis://127.0.0.1:6379");
    const runner = await run({
      pgPool: t.pgPool("app"),
      concurrency: 2,
      noHandleSignals: true,
      pollInterval: 60_000, // LISTEN/NOTIFY must deliver the job, not polling
      logger,
      taskList: createTaskList({
        db: t.db,
        outboxHandlers: createOutboxHandlers({ valkey }),
        historyRetentionMonths: 24,
        historyPartitionsAhead: 3,
      }),
    });
    try {
      const [club = ""] = createTestClubs(1);
      const personId = uuidv7();
      const key = relationshipVersionKey(personId);
      const started = performance.now();
      await t.db.withTenant(asPerson(uuidv7(), club), (tx) =>
        outbox.publish(tx, "role.changed", { clubId: club, personId }),
      );
      let version: string | null = null;
      while (version === null && performance.now() - started < 5_000) {
        version = await valkey.get(key);
        if (version === null) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(version).toBe("1");
      expect(performance.now() - started).toBeLessThan(1_000);
      expect(await valkey.ttl(key)).toBeGreaterThan(0);
    } finally {
      await runner.stop();
      valkey.disconnect();
    }
  });
});
