// SPDX-License-Identifier: AGPL-3.0-only
// The right to the test server (S.4) is deleted twelve months after it ended.
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, expect, it } from "vitest";

import { testServerRetentionTask } from "./test-server.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

it("deletes what ended a year ago, and nothing else", async () => {
  const person = uuidv7();
  await t.query("admin", "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'P', 'Q')", [
    person,
  ]);
  await t.query(
    "admin",
    `INSERT INTO test_server_users (person_id, label, reason, valid_from, valid_to) VALUES
      ($1, 'old', 'r', now() - interval '3 years', now() - interval '13 months'),
      ($1, 'recent', 'r', now() - interval '3 years', now() - interval '11 months'),
      ($1, 'open', 'r', now() - interval '3 years', NULL)`,
    [person],
  );
  const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
  await testServerRetentionTask(t.db)({}, helpers);
  const { rows } = await t.query("admin", "SELECT label FROM test_server_users ORDER BY label");
  expect(rows).toEqual([{ label: "open" }, { label: "recent" }]);
});
