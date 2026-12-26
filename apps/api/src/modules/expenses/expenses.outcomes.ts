// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims as a budget's outcome (P3.10, ADR 0076): the claims the
// club paid (P3.9), per group, in the month of the day they were paid. A
// claim charged to a cash desk is the desk's cost, reported by the cash
// desks: `charge_cash_desk` of a paid claim says that the desk took it.
// A claim booked on another cost centre than its group's counts for that
// one's group (none: the club itself), as in a budget from the books.
// From the club's paid claims (expense_claims_paid_on_idx).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const CLAIM_OUTCOMES: OutcomeProvider = {
  sources: ["claims"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const { rows } = await tx.execute<{ group_id: string | null; month: string; amount: string }>(
      sql`
      SELECT g.id AS group_id, date_trunc('month', c.paid_on)::date::text AS month,
        sum(c.amount_minor)::text AS amount
      FROM public.expense_claims c
      CROSS JOIN LATERAL (SELECT CASE WHEN c.cost_centre_id IS NULL THEN c.group_id ELSE
        (SELECT o.group_id FROM public.accounting_objects o WHERE o.id = c.cost_centre_id) END AS id) g
      WHERE c.club_id = app.current_club_id() AND c.currency = ${q.currency}
        AND c.paid_on BETWEEN ${q.from}::date AND ${q.to}::date
        AND c.status = 'paid' AND NOT c.charge_cash_desk
        ${q.groupIds ? sql`AND g.id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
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
