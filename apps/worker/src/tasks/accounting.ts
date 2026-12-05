// SPDX-License-Identifier: AGPL-3.0-only
// accounting:expire_reopenings (P3.5 decision 16), hourly as a system job:
// reopening requests of adopted years that waited 30 days for their
// signatures expire (the signers and the treasurers are told). Club by
// club where there is work; idempotent, catches up after downtime.
import { audit, type Database, outbox, sql } from "@clubadmin/db";
import type { Task } from "graphile-worker";

const JOB = "accounting:expire_reopenings";

export async function expireReopenings(db: Database): Promise<number> {
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT DISTINCT club_id FROM public.accounting_year_reopenings
      WHERE status = 'pending' AND expires_at <= now()`),
  );
  let expired = 0;
  for (const { club_id: clubId } of clubs) {
    expired += await db.withSystem(JOB, { clubId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        UPDATE public.accounting_year_reopenings SET status = 'expired', decided_at = now()
        WHERE club_id = ${clubId}::uuid AND status = 'pending' AND expires_at <= now()
        RETURNING id`);
      for (const row of rows) {
        await audit.record(tx, {
          action: "accounting.reopening.expired",
          resourceType: "accounting_year_reopening",
          resourceId: row.id,
          changedFields: ["status"],
        });
        await outbox.publish(tx, "accounting.reopening.decided", { clubId, reopeningId: row.id });
      }
      return rows.length;
    });
  }
  return expired;
}

export function expireReopeningsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const expired = await expireReopenings(db);
    if (expired > 0) helpers.logger.info("reopening requests expired", { expired });
  };
}
