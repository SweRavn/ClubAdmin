// SPDX-License-Identifier: AGPL-3.0-only
// `sizes:retention` (daily, P2.11, ADR 0058): a person's clothing sizes are
// deleted a year after their last club membership ended, when they have no
// open membership anywhere (the record history keeps the rows for its own
// period). Erasure deletes them at once (privacy.erase_person).
import { type Database, sql } from "@clubadmin/db";
import type { Task } from "graphile-worker";

export const SIZES_RETENTION_MONTHS = 12;

export function sizesRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await db.withSystem("sizes:retention", {}, async (tx) => {
      const { rows } = await tx.execute<{ n: number }>(sql`
        WITH gone AS (
          DELETE FROM public.person_clothing_sizes s
          WHERE NOT EXISTS (
              SELECT 1 FROM public.club_memberships m
              WHERE m.person_id = s.person_id
                AND (m.valid_to IS NULL
                  OR m.valid_to > now() - make_interval(months => ${SIZES_RETENTION_MONTHS})))
          RETURNING 1)
        SELECT count(*)::int AS n FROM gone`);
      return rows[0]?.n ?? 0;
    });
    if (deleted > 0) helpers.logger.info("clothing sizes deleted", { deleted });
  };
}
