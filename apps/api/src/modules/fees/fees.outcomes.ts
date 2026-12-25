// SPDX-License-Identifier: AGPL-3.0-only
// Fees as a budget's outcome (P3.10, ADR 0076): invoiced (accrual: the
// lines by invoice date, credit notes negative) or paid (cash: payments and
// refunds by date, each spread over its invoice's lines in proportion to
// what is left of them after credit notes, to the last minor unit). By the
// plan's kind and the line's group. A whole club from the period's invoices
// or payments (fee_invoices_issue_date_idx, fee_invoice_payments_paid_on_idx),
// a few groups from their own lines (fee_invoice_lines_group_idx).

import { sql, type Tx } from "@laganda/db";
import type { BudgetSource } from "@laganda/shared";

import type { OutcomeProvider, OutcomeQuery, OutcomeRow } from "../budget-outcomes/index.ts";

type Row = { source: BudgetSource; group_id: string | null; month: string; amount: string };

const SOURCE = sql`CASE coalesce(p.kind, 'other') WHEN 'membership' THEN 'fees_membership'
  WHEN 'training' THEN 'fees_training' ELSE 'fees_other' END`;

const groupsOf = (q: OutcomeQuery) => `{${(q.groupIds ?? []).join(",")}}`;

async function invoiced(tx: Tx, q: OutcomeQuery): Promise<Row[]> {
  const { rows } = await tx.execute<Row>(sql`
    SELECT ${SOURCE} AS source, l.group_id, date_trunc('month', i.issue_date)::date::text AS month,
      sum(l.amount_minor)::text AS amount
    FROM public.fee_invoices i
    JOIN public.fee_invoice_lines l ON l.invoice_id = i.id
    LEFT JOIN public.fee_plans p ON p.id = l.plan_id
    WHERE i.club_id = app.current_club_id() AND i.currency = ${q.currency}
      AND i.issue_date BETWEEN ${q.from}::date AND ${q.to}::date
      ${
        q.groupIds
          ? sql`AND l.club_id = app.current_club_id() AND l.group_id = ANY (${groupsOf(q)}::uuid[])`
          : sql``
      }
    GROUP BY 1, 2, 3`);
  return rows;
}

async function paid(tx: Tx, q: OutcomeQuery): Promise<Row[]> {
  const { rows } = await tx.execute<Row>(sql`
    WITH paid AS (
      SELECT f.id, f.invoice_id, f.amount_minor, date_trunc('month', f.paid_on)::date AS month
      FROM public.fee_invoice_payments f
      JOIN public.fee_invoices i ON i.id = f.invoice_id AND i.currency = ${q.currency}
      WHERE f.club_id = app.current_club_id()
        AND f.paid_on BETWEEN ${q.from}::date AND ${q.to}::date
        ${
          q.groupIds
            ? sql`AND f.invoice_id IN (SELECT g.invoice_id FROM public.fee_invoice_lines g
                WHERE g.club_id = app.current_club_id()
                  AND g.group_id = ANY (${groupsOf(q)}::uuid[]))`
            : sql``
        }),
    lines AS (
      SELECT l.id, l.invoice_id, l.group_id, l.plan_id, l.amount_minor,
        l.amount_minor - l.credited_minor AS net,
        sum(l.amount_minor - l.credited_minor) OVER (PARTITION BY l.invoice_id) AS net_total
      FROM public.fee_invoice_lines l WHERE l.invoice_id IN (SELECT invoice_id FROM paid)),
    -- An invoice credited in full (its payment given back): what the lines were.
    weights AS (
      SELECT l.*, CASE WHEN l.net_total > 0 THEN l.net ELSE l.amount_minor END AS weight FROM lines l),
    shares AS (
      SELECT w.*, sum(w.weight) OVER (PARTITION BY w.invoice_id) AS total,
        sum(w.weight) OVER (PARTITION BY w.invoice_id ORDER BY w.id) AS upto
      FROM weights w)
    SELECT ${SOURCE} AS source, s.group_id, paid.month::text AS month,
      sum(round(paid.amount_minor * s.upto::numeric / s.total)
        - round(paid.amount_minor * (s.upto - s.weight)::numeric / s.total))::bigint::text AS amount
    FROM paid
    JOIN shares s ON s.invoice_id = paid.invoice_id AND s.total > 0
    LEFT JOIN public.fee_plans p ON p.id = s.plan_id
    ${q.groupIds ? sql`WHERE s.group_id = ANY (${groupsOf(q)}::uuid[])` : sql``}
    GROUP BY 1, 2, 3`);
  return rows;
}

export const FEE_OUTCOMES: OutcomeProvider = {
  sources: ["fees_membership", "fees_training", "fees_other"],
  async outcome(tx: Tx, q: OutcomeQuery): Promise<OutcomeRow[]> {
    const rows = q.method === "accrual" ? await invoiced(tx, q) : await paid(tx, q);
    return rows.map((r) => ({
      source: r.source,
      groupId: r.group_id,
      month: r.month,
      amountMinor: Number(r.amount),
    }));
  },
};
