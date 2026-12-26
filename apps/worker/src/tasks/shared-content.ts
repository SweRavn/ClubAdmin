// SPDX-License-Identifier: AGPL-3.0-only
// training:reports_retention (nightly): reports of shared content (P3.13
// part D) are deleted 12 months after they were decided (docs/gdpr.md). The
// table keeps no history, so nothing is left of what someone wrote.
import { type Database, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

const JOB = "training:reports_retention";

export const deleteDecidedReports = (db: Database, months = 12): Promise<number> =>
  db.withSystem(JOB, {}, async (tx) => {
    const { rowCount } = await tx.execute(sql`
      DELETE FROM public.shared_content_reports
      WHERE decided_at < now() - make_interval(months => ${months})`);
    return rowCount ?? 0;
  });

export function sharedContentReportsRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await deleteDecidedReports(db);
    if (deleted > 0) helpers.logger.info("decided content reports deleted", { reports: deleted });
  };
}
