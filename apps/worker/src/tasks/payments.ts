// SPDX-License-Identifier: AGPL-3.0-only
// payments:retention (P3.6, ADR 0064): payment requests, their attempts and
// refunds are kept for seven years after the calendar year they ended in
// (Bokföringslagen 7 kap. 2 §; the receipts are accounting records), then
// deleted daily through the retention role. Open requests are never
// deleted; nor is a request with an attempt or refund inside the period,
// nor one a fee invoice still refers to (fees:retention deletes it first),
// nor one a team cash desk's share still refers to (accounting:retention
// deletes the share, its entries first).

import { type Database, sql } from "@clubadmin/db";
import type { Task } from "graphile-worker";

const JOB = "payments:retention";
export const PAYMENT_RETENTION_YEARS = 7;

export async function runPaymentsRetention(
  retentionDb: Database,
  now: Date,
): Promise<{ requests: number }> {
  const cutoff = `${now.getUTCFullYear() - PAYMENT_RETENTION_YEARS}-01-01`;
  return retentionDb.withSystem(JOB, {}, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      SELECT r.id FROM public.payment_requests r
      WHERE r.status <> 'open'
        AND coalesce(r.paid_at, r.cancelled_at, r.created_at) < ${cutoff}::date
        AND NOT EXISTS (
          SELECT 1 FROM public.payments p
          WHERE p.request_id = r.id AND p.updated_at >= ${cutoff}::date)
        AND NOT EXISTS (
          SELECT 1 FROM public.payments p JOIN public.payment_refunds f ON f.payment_id = p.id
          WHERE p.request_id = r.id AND f.updated_at >= ${cutoff}::date)
        AND NOT EXISTS (SELECT 1 FROM public.fee_invoices i WHERE i.payment_request_id = r.id)
        -- A team cash desk's share refers to it until accounting:retention deletes the share.
        AND NOT EXISTS (
          SELECT 1 FROM public.cash_desk_contribution_shares s WHERE s.payment_request_id = r.id)
      LIMIT 5000`);
    if (rows.length === 0) return { requests: 0 };
    const list = `{${rows.map((r) => r.id).join(",")}}`;
    await tx.execute(sql`
      DELETE FROM public.payment_refunds f USING public.payments p
      WHERE f.payment_id = p.id AND p.request_id = ANY (${list}::uuid[])`);
    await tx.execute(sql`DELETE FROM public.payments WHERE request_id = ANY (${list}::uuid[])`);
    await tx.execute(sql`DELETE FROM public.payment_requests WHERE id = ANY (${list}::uuid[])`);
    return { requests: rows.length };
  });
}

export function paymentsRetentionTask(retentionDb: Database | null): Task {
  return async (_payload, helpers) => {
    if (!retentionDb) {
      helpers.logger.error("DATABASE_RETENTION_URL is not set: payments retention does nothing");
      return;
    }
    const result = await runPaymentsRetention(retentionDb, new Date());
    helpers.logger.info("payments: retention", result);
  };
}
