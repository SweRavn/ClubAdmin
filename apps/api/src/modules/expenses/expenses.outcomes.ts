// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims as a budget's outcome (P3.10, ADR 0076): the claims the
// club paid (P3.9), per group, in the month of the day they were paid. A
// claim charged to a cash desk is the desk's cost, reported by the cash
// desks: `charge_cash_desk` of a paid claim says that the desk took it.
// From the club's paid claims (expense_claims_paid_on_idx).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const CLAIM_OUTCOMES: OutcomeProvider = {
  sources: ["claims"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const { rows } = await tx.execute<{ group_id: string | null; month: string; amount: string }>(
      sql`
      SELECT c.group_id, date_trunc('month', c.paid_on)::date::text AS month,
        sum(c.amount_minor)::text AS amount
      FROM public.expense_claims c
      WHERE c.club_id = app.current_club_id() AND c.currency = ${q.currency}
        AND c.paid_on BETWEEN ${q.from}::date AND ${q.to}::date
        AND c.status = 'paid' AND NOT c.charge_cash_desk
        ${q.groupIds ? sql`AND c.group_id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
      GROUP BY 1, 2`,
    );
    return rows.map((r) => ({
      source: "claims" as const,
      groupId: r.group_id,
      month: r.month,
      amountMinor: Number(r.amount),
    }));
  },
};
