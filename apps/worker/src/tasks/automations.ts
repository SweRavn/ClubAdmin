// SPDX-License-Identifier: AGPL-3.0-only
// Automations (P3.18, ADR 0066), the worker's part: the run log and the
// messages' texts are kept 90 days (maintainer decision 5). Runs still
// waiting for a later step are kept until they finish.

import { type Database, sql } from "@clubadmin/db";
import { AUTOMATION_RUN_RETENTION_DAYS } from "@clubadmin/shared";
import type { Task } from "graphile-worker";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes finished runs older than the retention period (their messages go with them). */
export async function deleteOldAutomationRuns(db: Database, now: Date): Promise<number> {
  const before = new Date(now.getTime() - AUTOMATION_RUN_RETENTION_DAYS * DAY_MS).toISOString();
  return db.withSystem("automations:retention", {}, async (tx) => {
    const result = await tx.execute(sql`
      DELETE FROM public.automation_runs
      WHERE created_at < ${before}::timestamptz AND status <> 'scheduled'`);
    return result.rowCount ?? 0;
  });
}

export function automationsRetentionTask(db: Database, now?: () => Date): Task {
  return async (_payload, helpers) => {
    const deleted = await deleteOldAutomationRuns(db, now?.() ?? new Date());
    helpers.logger.info("automation run retention", { deleted });
  };
}
