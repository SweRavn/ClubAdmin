// SPDX-License-Identifier: AGPL-3.0-only
// `support_cases:retention` (nightly, P3.26 part D, ADR 0084, part D):
// closes cases that have waited for the club for 30 days, deletes closed ones
// with everything in them 24 months later, and access given before there were
// cases as long after it ended. Logs hold numbers only.
import { audit, type Database, outbox, sql } from "@laganda/db";
import { SUPPORT_CASE_RETENTION_MONTHS, SUPPORT_CASE_WAITING_DAYS } from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "support_cases:retention";
/** Cases a run closes; the next night takes the rest. */
const BATCH = 200;

export function supportCasesRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    const { due, deleted } = await db.withSystem(JOB, {}, async (tx) => {
      const { rowCount: cases } = await tx.execute(sql`
        DELETE FROM public.support_cases WHERE status = 'closed'
          AND closed_at < now() - make_interval(months => ${SUPPORT_CASE_RETENTION_MONTHS})`);
      const { rowCount: old } = await tx.execute(sql`
        DELETE FROM public.support_access_grants WHERE case_id IS NULL
          AND expires_at < now() - make_interval(months => ${SUPPORT_CASE_RETENTION_MONTHS})`);
      const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
        SELECT id, club_id FROM public.support_cases WHERE status = 'waiting'
          AND status_since < now() - make_interval(days => ${SUPPORT_CASE_WAITING_DAYS})
        ORDER BY status_since LIMIT ${BATCH}`);
      return { due: rows, deleted: (cases ?? 0) + (old ?? 0) };
    });
    let closed = 0;
    for (const { id, club_id: clubId } of due) {
      closed += await db.withSystem(JOB, { clubId }, async (tx) => {
        const { rowCount } = await tx.execute(sql`
          UPDATE public.support_cases SET status = 'closed', status_since = now(), closed_at = now()
          WHERE id = ${id}::uuid AND status = 'waiting'
            AND status_since < now() - make_interval(days => ${SUPPORT_CASE_WAITING_DAYS})`);
        if (!rowCount) return 0;
        await audit.record(tx, {
          action: "support.case.closed",
          resourceType: "support_case",
          resourceId: id,
          changedFields: ["status"],
        });
        await outbox.publish(tx, "support.case.changed", {
          clubId,
          caseId: id,
          ref: id,
          to: "club",
        });
        return 1;
      });
    }
    if (closed + deleted > 0) helpers.logger.info("support cases tidied", { closed, deleted });
  };
}
