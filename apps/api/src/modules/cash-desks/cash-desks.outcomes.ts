// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks as a budget's outcome (P3.10, ADR 0076): deposits and
// contributions as income, costs as costs, a reversal against what it
// reverses. Transfers and opening balances only move the club's own money.
// From the desks' entries by date (their club, desk and date index).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const CASH_DESK_OUTCOMES: OutcomeProvider = {
  sources: ["cash_desk_income", "cash_desk_costs"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const { rows } = await tx.execute<{
      group_id: string;
      cost: boolean;
      month: string;
      amount: string;
    }>(sql`
      SELECT d.group_id, coalesce(o.kind, e.kind) = 'cost' AS cost,
        date_trunc('month', e.entry_date)::date::text AS month, sum(e.amount_minor)::text AS amount
      FROM public.cash_desks d
      JOIN public.cash_desk_entries e ON e.club_id = d.club_id AND e.desk_id = d.id
        AND e.entry_date BETWEEN ${q.from}::date AND ${q.to}::date
      LEFT JOIN public.cash_desk_entries o ON o.id = e.reverses_entry_id
      WHERE d.club_id = app.current_club_id() AND d.currency = ${q.currency}
        ${q.groupIds ? sql`AND d.group_id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
        AND coalesce(o.kind, e.kind) IN ('deposit', 'contribution', 'cost')
      GROUP BY 1, 2, 3`);
    return rows.map((r) => ({
      source: r.cost ? ("cash_desk_costs" as const) : ("cash_desk_income" as const),
      groupId: r.group_id,
      month: r.month,
      // Entries are signed by the desk's balance: a cost is negative there.
      amountMinor: r.cost ? -Number(r.amount) : Number(r.amount),
    }));
  },
};
