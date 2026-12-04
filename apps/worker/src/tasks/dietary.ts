// SPDX-License-Identifier: AGPL-3.0-only
// `dietary:retention` (daily, P3.4, ADR 0062): a person's dietary needs are
// deleted a year after their last club membership ended, when they have no
// open membership anywhere (as clothing sizes). Erasure deletes them at once
// (privacy.erase_person); withdrawing the consent deletes them too.
import { type Database, sql } from "@clubadmin/db";
import type { Task } from "graphile-worker";

export const DIETARY_RETENTION_MONTHS = 12;
/** Rows deleted per statement (the task loops until none are left). */
const BATCH = 1000;

export function dietaryRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    let deleted = 0;
    for (;;) {
      const n = await db.withSystem("dietary:retention", {}, async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          WITH gone AS (
            DELETE FROM public.person_dietary_needs d
            WHERE d.id IN (
              SELECT x.id FROM public.person_dietary_needs x
              WHERE NOT EXISTS (
                  SELECT 1 FROM public.club_memberships m
                  WHERE m.person_id = x.person_id
                    AND (m.valid_to IS NULL
                      OR m.valid_to > now() - make_interval(months => ${DIETARY_RETENTION_MONTHS})))
              LIMIT ${BATCH})
            RETURNING 1)
          SELECT count(*)::int AS n FROM gone`);
        return rows[0]?.n ?? 0;
      });
      deleted += n;
      if (n < BATCH) break;
    }
    if (deleted > 0) helpers.logger.info("dietary needs deleted", { deleted });
  };
}
