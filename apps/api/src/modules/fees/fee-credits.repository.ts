// SPDX-License-Identifier: AGPL-3.0-only
// The payers' credits (P3.9, #31): a ledger per payer; what is left of a
// kept credit changes only under its row lock.
import { sql, type Tx } from "@laganda/db";
import type { FeeCreditSource } from "@laganda/shared";

import type { CreditLeft } from "./fee-credits.ts";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

export interface CreditRow {
  id: string;
  payerPersonId: string;
  source: FeeCreditSource;
  amountMinor: number;
  remainingMinor: number;
  currency: string;
  invoiceId: string;
  invoiceNumber: number;
  payerLeft: boolean;
  createdAt: Date;
}

/** The payers' credits with something left, oldest first; locked for a run that spends them. */
export async function creditsOf(
  tx: Tx,
  payerIds: readonly string[],
  currency: string,
  lock: boolean,
): Promise<CreditLeft[]> {
  if (payerIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; payer_person_id: string; left: string }>(sql`
    SELECT id, payer_person_id, remaining_minor::text AS left FROM public.fee_payer_credits
    WHERE club_id = app.current_club_id() AND remaining_minor > 0 AND currency = ${currency}
      AND payer_person_id = ANY (${uuids(payerIds)}::uuid[])
    ORDER BY id ${lock ? sql`FOR UPDATE` : sql``}`);
  return rows.map((r) => ({
    id: r.id,
    payerPersonId: r.payer_person_id,
    remainingMinor: Number(r.left),
  }));
}

/** The credits kept from an invoice, locked. */
export async function creditsFromInvoice(
  tx: Tx,
  invoiceId: string,
): Promise<{ id: string; remainingMinor: number }[]> {
  const { rows } = await tx.execute<{ id: string; left: string }>(sql`
    SELECT id, remaining_minor::text AS left FROM public.fee_payer_credits
    WHERE club_id = app.current_club_id() AND invoice_id = ${invoiceId}::uuid
      AND credit_id IS NULL
    ORDER BY id DESC FOR UPDATE`);
  return rows.map((r) => ({ id: r.id, remainingMinor: Number(r.left) }));
}

export async function insertCredit(
  tx: Tx,
  row: {
    id: string;
    payerPersonId: string;
    source: FeeCreditSource;
    amountMinor: number;
    currency: string;
    invoiceId: string;
    creditNoteId: string | null;
    invoicePaymentId: string;
    voucherId: string | null;
    by: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.fee_payer_credits (id, club_id, payer_person_id, source, amount_minor,
      remaining_minor, currency, invoice_id, credit_note_id, invoice_payment_id, voucher_id,
      by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.payerPersonId}::uuid, ${row.source},
      ${row.amountMinor}, ${row.amountMinor}, ${row.currency}, ${row.invoiceId}::uuid,
      ${row.creditNoteId}::uuid, ${row.invoicePaymentId}::uuid, ${row.voucherId}::uuid,
      ${row.by}::uuid)`);
}

/** Takes an amount of a kept credit (its row locked before) into its own row. */
export async function takeCredit(
  tx: Tx,
  row: {
    id: string;
    creditId: string;
    amountMinor: number;
    by: string | null;
  } & (
    | { source: "used"; invoiceId: string; invoicePaymentId: string; voucherId: string | null }
    | { source: "refunded"; refundedOn: string; voucherId: string | null }
  ),
): Promise<boolean> {
  const used = row.source === "used" ? row : null;
  const { rowCount } = await tx.execute(sql`
    WITH kept AS (
      UPDATE public.fee_payer_credits SET remaining_minor = remaining_minor - ${row.amountMinor}
      WHERE club_id = app.current_club_id() AND id = ${row.creditId}::uuid
        AND remaining_minor >= ${row.amountMinor}
      RETURNING payer_person_id, currency
    )
    INSERT INTO public.fee_payer_credits (id, club_id, payer_person_id, source, amount_minor,
      currency, credit_id, invoice_id, invoice_payment_id, refunded_on, voucher_id, by_person_id)
    SELECT ${row.id}::uuid, app.current_club_id(), kept.payer_person_id, ${row.source},
      ${-row.amountMinor}, kept.currency, ${row.creditId}::uuid, ${used?.invoiceId ?? null}::uuid,
      ${used?.invoicePaymentId ?? null}::uuid,
      ${row.source === "refunded" ? row.refundedOn : null}::date, ${row.voucherId}::uuid,
      ${row.by}::uuid
    FROM kept`);
  return (rowCount ?? 0) > 0;
}

type RawCredit = {
  id: string;
  payer_person_id: string;
  source: FeeCreditSource;
  amount: string;
  left: string;
  currency: string;
  invoice_id: string;
  invoice_number: number;
  payer_left: boolean;
  created_at: Date;
};

const toCredit = (r: RawCredit): CreditRow => ({
  id: r.id,
  payerPersonId: r.payer_person_id,
  source: r.source,
  amountMinor: Number(r.amount),
  remainingMinor: Number(r.left),
  currency: r.currency,
  invoiceId: r.invoice_id,
  invoiceNumber: r.invoice_number,
  payerLeft: r.payer_left,
  createdAt: new Date(r.created_at),
});

/**
 * Kept credits: those with something left, newest first (keyset by ID), or
 * one by ID, locked. `payerLeft`: neither the payer nor anyone they act for
 * is a member or in a group today, so no next invoice will come.
 */
export async function credits(
  tx: Tx,
  f: { id: string } | { cursor: string | null; limit: number },
): Promise<CreditRow[]> {
  const { rows } = await tx.execute<RawCredit>(sql`
    SELECT c.id, c.payer_person_id, c.source, c.amount_minor::text AS amount,
      c.remaining_minor::text AS left, c.currency, c.invoice_id, i.number AS invoice_number,
      NOT EXISTS (
        SELECT 1 FROM (
          SELECT c.payer_person_id AS person_id
          UNION ALL
          SELECT g.ward_person_id FROM public.guardianships g
          WHERE g.guardian_person_id = c.payer_person_id AND g.status = 'active'
            AND g.valid_to IS NULL AND 'act_on_behalf' = ANY (g.rights)
        ) p
        WHERE EXISTS (SELECT 1 FROM public.club_memberships m
            WHERE m.club_id = c.club_id AND m.person_id = p.person_id AND m.valid_to IS NULL)
          OR EXISTS (SELECT 1 FROM public.group_memberships gm
            WHERE gm.club_id = c.club_id AND gm.person_id = p.person_id AND gm.valid_to IS NULL)
      ) AS payer_left,
      c.created_at
    FROM public.fee_payer_credits c
    JOIN public.fee_invoices i ON i.club_id = c.club_id AND i.id = c.invoice_id
    WHERE c.club_id = app.current_club_id() AND ${
      "id" in f
        ? sql`c.id = ${f.id}::uuid AND c.credit_id IS NULL FOR UPDATE OF c`
        : sql`c.remaining_minor > 0 AND (${f.cursor}::uuid IS NULL OR c.id < ${f.cursor}::uuid)
          ORDER BY c.id DESC LIMIT ${f.limit}`
    }`);
  return rows.map(toCredit);
}

/** The invoice each credit payment of these came from (its number), by payment ID. */
export async function creditOrigins(
  tx: Tx,
  invoicePaymentIds: readonly string[],
): Promise<Map<string, number>> {
  if (invoicePaymentIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ payment_id: string; number: number }>(sql`
    SELECT u.invoice_payment_id AS payment_id, i.number
    FROM public.fee_payer_credits u
    JOIN public.fee_payer_credits k ON k.club_id = u.club_id AND k.id = u.credit_id
    JOIN public.fee_invoices i ON i.club_id = k.club_id AND i.id = k.invoice_id
    WHERE u.club_id = app.current_club_id() AND u.source = 'used'
      AND u.invoice_payment_id = ANY (${uuids(invoicePaymentIds)}::uuid[])`);
  return new Map(rows.map((r) => [r.payment_id, r.number]));
}

export interface MyCredit {
  clubId: string;
  clubName: string;
  payerPersonId: string;
  amountMinor: number;
  currency: string;
}

/** What the clubs owe the caller and those they act for. */
export async function myCredits(tx: Tx): Promise<MyCredit[]> {
  const { rows } = await tx.execute<{
    club_id: string;
    club_name: string;
    payer_person_id: string;
    amount: string;
    currency: string;
  }>(sql`
    SELECT club_id, club_name, payer_person_id, amount_minor::text AS amount, currency
    FROM app.my_fee_credits() ORDER BY club_name, club_id, payer_person_id`);
  return rows.map((r) => ({
    clubId: r.club_id,
    clubName: r.club_name,
    payerPersonId: r.payer_person_id,
    amountMinor: Number(r.amount),
    currency: r.currency,
  }));
}
