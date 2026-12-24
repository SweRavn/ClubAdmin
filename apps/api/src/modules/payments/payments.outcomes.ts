// SPDX-License-Identifier: AGPL-3.0-only
// Event fees as a budget's outcome (P3.10, ADR 0076): payments of event
// registrations when paid, less refunds when given back. Requests of other
// purposes (invoices, cash desk contributions) are reported by the module
// whose record the money ends in. An event of one group is that group's; of
// several groups or the whole club, the club's own. From the period's
// payments (payments_paid_at_idx, payment_refunds_refunded_at_idx).

import { sql, type Tx } from "@laganda/db";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

export const EVENT_FEE_OUTCOMES: OutcomeProvider = {
  sources: ["event_fees"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const from = sql`(${q.from}::date::timestamp AT TIME ZONE ${q.timeZone})`;
    const to = sql`((${q.to}::date + 1)::timestamp AT TIME ZONE ${q.timeZone})`;
    const { rows } = await tx.execute<{ group_id: string | null; month: string; amount: string }>(
      sql`
      WITH money AS (
        SELECT p.request_id, p.currency, p.paid_at AS at, p.amount_minor::bigint AS amount
        FROM public.payments p
        WHERE p.club_id = app.current_club_id() AND p.paid_at >= ${from} AND p.paid_at < ${to}
        UNION ALL
        SELECT p.request_id, p.currency, r.refunded_at, -r.amount_minor::bigint
        FROM public.payment_refunds r JOIN public.payments p ON p.id = r.payment_id
        WHERE r.club_id = app.current_club_id() AND r.refunded_at >= ${from} AND r.refunded_at < ${to}),
      fees AS (
        SELECT q.event_id, date_trunc('month', m.at AT TIME ZONE ${q.timeZone})::date AS month,
          sum(m.amount) AS amount
        FROM money m
        JOIN public.payment_requests q ON q.id = m.request_id AND q.purpose = 'event_registration'
        WHERE m.currency = ${q.currency}
        GROUP BY 1, 2),
      owners AS (
        SELECT e.event_id, CASE WHEN count(g.group_id) = 1 THEN (array_agg(g.group_id))[1] END AS group_id
        FROM (SELECT DISTINCT event_id FROM fees) e
        LEFT JOIN public.event_groups g ON g.event_id = e.event_id
        GROUP BY e.event_id)
      SELECT o.group_id, f.month::text AS month, sum(f.amount)::text AS amount
      FROM fees f LEFT JOIN owners o ON o.event_id = f.event_id
      ${q.groupIds ? sql`WHERE o.group_id = ANY (${`{${q.groupIds.join(",")}}`}::uuid[])` : sql``}
      GROUP BY 1, 2`,
    );
    return rows.map((r) => ({
      source: "event_fees" as const,
      groupId: r.group_id,
      month: r.month,
      amountMinor: Number(r.amount),
    }));
  },
};
