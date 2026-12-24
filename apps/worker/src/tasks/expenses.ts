// SPDX-License-Identifier: AGPL-3.0-only
// expenses:retention (daily, P3.9, ADR 0048): a payout account is kept while
// its owner belongs to the club. When they no longer do (no membership, own
// or of a ward, role or employment) and no claim of theirs is submitted or
// waits for its payment, it is deleted through the retention role. A payment
// file or list already made keeps only the last digits. Erasure and the
// purge of a former member delete it too.

import { audit, type Database, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

const JOB = "expenses:retention";
const BATCH = 1000;

export async function runExpensesRetention(
  retentionDb: Database,
): Promise<{ payoutAccounts: number }> {
  const { rows: clubs } = await retentionDb.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT DISTINCT club_id FROM public.expense_payout_accounts`),
  );
  let payoutAccounts = 0;
  for (const { club_id: clubId } of clubs) {
    payoutAccounts += await retentionDb.withSystem(JOB, { clubId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        DELETE FROM public.expense_payout_accounts WHERE id IN (
          SELECT a.id FROM public.expense_payout_accounts a
          WHERE a.club_id = ${clubId}::uuid
            AND NOT privacy.has_club_relationship(a.person_id, a.club_id)
            AND NOT EXISTS (
              SELECT 1 FROM public.expense_claims c
              WHERE c.club_id = a.club_id AND c.claimant_person_id = a.person_id
                AND c.status IN ('submitted', 'approved', 'exported'))
          LIMIT ${BATCH})
        RETURNING id`);
      await audit.recordMany(
        tx,
        rows.map((r) => ({
          action: "expense.payout_account.deleted" as const,
          resourceType: "expense_payout_account",
          resourceId: r.id,
        })),
      );
      return rows.length;
    });
  }
  return { payoutAccounts };
}

export function expensesRetentionTask(retentionDb: Database | null): Task {
  return async (_payload, helpers) => {
    if (!retentionDb) {
      helpers.logger.error("DATABASE_RETENTION_URL is not set: expenses retention does nothing");
      return;
    }
    const result = await runExpensesRetention(retentionDb);
    if (result.payoutAccounts > 0) helpers.logger.info("expenses: retention", result);
  };
}
