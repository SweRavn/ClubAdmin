// SPDX-License-Identifier: AGPL-3.0-only
// `test_server:retention` (daily, S.4, ADR 0086): the right to switch the app
// to the test server is deleted a year after it ended (the record history
// keeps the rows for its own period). Erasure deletes it at once.
import { type Database, sql } from "@laganda/db";
import { TEST_SERVER_USER_RETENTION_MONTHS } from "@laganda/shared";
import type { Task } from "graphile-worker";

export function testServerRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await db.withSystem("test_server:retention", {}, async (tx) => {
      const { rows } = await tx.execute(sql`
        DELETE FROM public.test_server_users
        WHERE valid_to < now() - make_interval(months => ${TEST_SERVER_USER_RETENTION_MONTHS})
        RETURNING id`);
      return rows.length;
    });
    if (deleted > 0) helpers.logger.info("ended rights to the test server deleted", { deleted });
  };
}
