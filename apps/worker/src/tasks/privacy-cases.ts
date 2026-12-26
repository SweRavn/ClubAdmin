// SPDX-License-Identifier: AGPL-3.0-only
// The daily job of questions about personal data (P3.31, ADR 0091,
// docs/gdpr.md): a reminder a week before the last day, one after it and
// again every week while nobody answers (also to the club managers),
// answered questions nobody writes in close by themselves, and closed ones
// are deleted 24 months later with their conversation. It finds the clubs
// with something to do through the partial indexes on the dates, so clubs
// without questions cost nothing. Events carry IDs only.

import { audit, type Database, outbox, sql } from "@laganda/db";
import {
  PRIVACY_CASE_AUTO_CLOSE_DAYS,
  PRIVACY_CASE_REMINDER_DAYS,
  PRIVACY_CASE_RETENTION_MONTHS,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "privacy:cases";
/** Clubs handled in one run; the rest the next day (a last day is a month away). */
const CLUBS_PER_RUN = 1000;
const CASES_PER_CLUB = 200;
/** A sealed email the worker could not send in this time is taken away. */
const UNSENT_EMAIL_DAYS = 14;

const reminders = sql.raw(String(PRIVACY_CASE_REMINDER_DAYS));
/** The condition of each kind of work, as its partial index has it. */
const SOON = sql`state = 'waiting' AND reminded_at IS NULL AND due_at >= now()
  AND due_at < now() + interval '${reminders} days'`;
const LATE = sql`state = 'waiting' AND due_at < now()
  AND (late_told_at IS NULL OR late_told_at < now() - interval '${reminders} days' + interval '1 hour')`;
const QUIET = sql`state = 'answered'
  AND answered_at < now() - make_interval(days => ${PRIVACY_CASE_AUTO_CLOSE_DAYS})`;
const OLD = sql`state = 'closed'
  AND closed_at < now() - make_interval(months => ${PRIVACY_CASE_RETENTION_MONTHS})`;
const UNSENT = sql`email_sealed IS NOT NULL
  AND created_at < now() - make_interval(days => ${UNSENT_EMAIL_DAYS})`;

export interface PrivacyCasesRun {
  reminded: number;
  late: number;
  closed: number;
  deleted: number;
}

export async function runPrivacyCases(db: Database): Promise<PrivacyCasesRun> {
  const run: PrivacyCasesRun = { reminded: 0, late: 0, closed: 0, deleted: 0 };
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.privacy_cases WHERE ${SOON}
      UNION SELECT club_id FROM public.privacy_cases WHERE ${LATE}
      UNION SELECT club_id FROM public.privacy_cases WHERE ${QUIET}
      UNION SELECT club_id FROM public.privacy_cases WHERE ${OLD}
      UNION SELECT club_id FROM public.privacy_case_messages WHERE ${UNSENT}
      LIMIT ${CLUBS_PER_RUN}`),
  );
  for (const { club_id: clubId } of clubs) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      const pick = (what: typeof SOON) => sql`club_id = ${clubId}::uuid AND id IN (
        SELECT id FROM public.privacy_cases WHERE club_id = ${clubId}::uuid AND ${what}
        LIMIT ${CASES_PER_CLUB} FOR UPDATE SKIP LOCKED)`;
      const soon = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_cases SET reminded_at = now() WHERE ${pick(SOON)} RETURNING id`);
      const late = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_cases SET late_told_at = now() WHERE ${pick(LATE)} RETURNING id`);
      const quiet = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_cases SET state = 'closed', closed_at = now(), outcome = 'done'
        WHERE ${pick(QUIET)} RETURNING id`);
      const old = await tx.execute(sql`DELETE FROM public.privacy_cases WHERE ${pick(OLD)}`);
      await tx.execute(sql`
        UPDATE public.privacy_case_messages SET email_sealed = NULL
        WHERE club_id = ${clubId}::uuid AND ${UNSENT}`);
      for (const { id: caseId } of soon.rows) {
        await outbox.publish(tx, "privacy_case.due_soon", { clubId, caseId });
      }
      for (const { id: caseId } of late.rows) {
        await outbox.publish(tx, "privacy_case.overdue", { clubId, caseId });
      }
      for (const { id } of quiet.rows) {
        await audit.record(tx, {
          action: "privacy_case.closed",
          resourceType: "privacy_case_managers",
          resourceId: id,
          changedFields: ["state", "outcome"],
        });
      }
      run.reminded += soon.rows.length;
      run.late += late.rows.length;
      run.closed += quiet.rows.length;
      run.deleted += old.rowCount ?? 0;
    });
  }
  return run;
}

export function privacyCasesTask(db: Database): Task {
  return async (_payload, helpers) => {
    helpers.logger.info("questions about personal data checked", {
      ...(await runPrivacyCases(db)),
    });
  };
}
