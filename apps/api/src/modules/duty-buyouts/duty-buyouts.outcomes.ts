// SPDX-License-Identifier: AGPL-3.0-only
// Duties bought out as a budget's outcome (P3.10, ADR 0076): what was paid,
// in the month of the day it was paid, less refunds in the month the money
// went back (also a part of it: the buy-out itself only says that there was
// one). Money that went to a cash desk is the desk's deposit, and its
// reversal, reported by the cash desks: `to_cash_desk` of a paid buy-out says
// that the desk took it. From the club's paid buy-outs and the period's
// refunds (duty_buyouts_paid_on_idx, payment_refunds_refunded_at_idx).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const BUYOUT_OUTCOMES: OutcomeProvider = {
  sources: ["buyouts"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const { rows } = await tx.execute<{ group_id: string; month: string; amount: string }>(sql`
      WITH money AS (
        SELECT b.group_id, date_trunc('month', b.paid_on)::date AS month, b.amount_minor::bigint AS amount
        FROM public.duty_buyouts b
        WHERE b.club_id = app.current_club_id() AND b.currency = ${q.currency}
          AND b.paid_on BETWEEN ${q.from}::date AND ${q.to}::date
          AND b.status IN ('paid', 'refunded') AND NOT b.to_cash_desk
        UNION ALL
        SELECT b.group_id, date_trunc('month', r.refunded_at AT TIME ZONE ${q.timeZone})::date,
          -r.amount_minor::bigint
        FROM public.payment_refunds r
        JOIN public.payments p ON p.id = r.payment_id
        JOIN public.duty_buyouts b ON b.payment_request_id = p.request_id AND NOT b.to_cash_desk
        WHERE r.club_id = app.current_club_id() AND b.currency = ${q.currency}
          AND r.refunded_at >= (${q.from}::date::timestamp AT TIME ZONE ${q.timeZone})
          AND r.refunded_at < ((${q.to}::date + 1)::timestamp AT TIME ZONE ${q.timeZone}))
      SELECT group_id, month::text AS month, sum(amount)::text AS amount
      FROM money
      ${q.groupIds ? sql`WHERE group_id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
      GROUP BY 1, 2`);
    return rows.map((r) => ({
      source: "buyouts" as const,
      groupId: r.group_id,
      month: r.month,
      amountMinor: Number(r.amount),
    }));
  },
};
