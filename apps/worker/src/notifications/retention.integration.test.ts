// SPDX-License-Identifier: AGPL-3.0-only
// notifications:retention removes revoked app sessions (ADR 0028) once they
// have expired, and no earlier.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { notificationsRetentionTask } from "./tasks.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

it("deletes expired revocations and keeps the others", async () => {
  const [expired, kept] = [`m-${"a".repeat(22)}`, `m-${"b".repeat(22)}`];
  await t.query(
    "admin",
    `INSERT INTO revoked_app_sessions (handle, created_at, expires_at)
     VALUES ($1, now() - interval '91 days', now() - interval '1 day'),
       ($2, now() - interval '89 days', now() + interval '1 day')`,
    [expired, kept],
  );
  const info = vi.fn();
  await notificationsRetentionTask(t.db)({}, { logger: { info } } as unknown as JobHelpers);
  const { rows } = await t.query("admin", "SELECT handle FROM revoked_app_sessions");
  expect(rows).toEqual([{ handle: kept }]);
  expect(info).toHaveBeenCalledWith(
    "notification retention",
    expect.objectContaining({ revokedSessions: 1 }),
  );
});
