// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims as a budget's outcome (P3.10, ADR 0076): attested claims
// per group, in the month they were attested. Until claims are paid here
// (P3.9) that is when the club owes the money; P3.9 replaces the date with
// the payout's, in this one place. From the club's decided claims
// (expense_claims_decided_idx).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const CLAIM_OUTCOMES: OutcomeProvider = {
  sources: ["claims"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const { rows } = await tx.execute<{ group_id: string; month: string; amount: string }>(sql`
      SELECT c.group_id,
        date_trunc('month', c.decided_at AT TIME ZONE ${q.timeZone})::date::text AS month,
        sum(c.amount_minor)::text AS amount
      FROM public.expense_claims c
      WHERE c.club_id = app.current_club_id() AND c.currency = ${q.currency}
        AND c.decided_at >= (${q.from}::date::timestamp AT TIME ZONE ${q.timeZone})
        AND c.decided_at < ((${q.to}::date + 1)::timestamp AT TIME ZONE ${q.timeZone})
        AND c.status IN ('approved', 'exported', 'paid')
        ${q.groupIds ? sql`AND c.group_id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
      GROUP BY 1, 2`);
    return rows.map((r) => ({
      source: "claims" as const,
      groupId: r.group_id,
      month: r.month,
      amountMinor: Number(r.amount),
    }));
  },
};
