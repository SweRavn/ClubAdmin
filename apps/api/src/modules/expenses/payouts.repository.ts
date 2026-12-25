// SPDX-License-Identifier: AGPL-3.0-only
// Payout accounts, batches and their items (P3.9, ADR 0048 as amended), in
// the caller's tenant (or system) transaction. An account's number and
// holder are only ever read here sealed; the service opens them.

import { sql, type Tx } from "@laganda/db";
import type {
  ExpenseClaimKind,
  PayoutAccountKind,
  PayoutBatchStatus,
  PayoutItemStatus,
  PayoutMethod,
} from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
const time = (v: string | Date | null): Date | null => (v === null ? null : new Date(v));

// --- Accounts --------------------------------------------------------------------------------

export interface PayoutAccountRow {
  id: string;
  personId: string;
  kind: PayoutAccountKind;
  numberSealed: string;
  holderSealed: string;
  lastDigits: string;
  fingerprint: string;
  changedAt: Date;
}

const accountColumns = sql`id, person_id AS "personId", kind, number_encrypted AS "numberSealed",
  holder_encrypted AS "holderSealed", last_digits AS "lastDigits", fingerprint,
  changed_at AS "changedAt"`;
const toAccount = (r: PayoutAccountRow): PayoutAccountRow => ({
  ...r,
  changedAt: new Date(r.changedAt),
});

/** These people's accounts in the club, by person. */
export async function accountsOf(
  tx: Tx,
  personIds: readonly string[],
): Promise<Map<string, PayoutAccountRow>> {
  if (personIds.length === 0) return new Map();
  const { rows } = await tx.execute<PayoutAccountRow & Record<string, unknown>>(sql`
    SELECT ${accountColumns} FROM public.expense_payout_accounts
    WHERE club_id = app.current_club_id() AND person_id = ANY (${uuids(personIds)}::uuid[])`);
  return new Map(rows.map((r) => [r.personId, toAccount(r)]));
}

/** Writes the person's account; the row's ID (the sealed values' AAD) is given. */
export async function insertAccount(
  tx: Tx,
  row: Omit<PayoutAccountRow, "changedAt">,
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.expense_payout_accounts (id, club_id, person_id, kind, number_encrypted,
      holder_encrypted, last_digits, fingerprint)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.personId}::uuid, ${row.kind},
      ${row.numberSealed}, ${row.holderSealed}, ${row.lastDigits}, ${row.fingerprint})
    ON CONFLICT (club_id, person_id) DO NOTHING`);
  return (rowCount ?? 0) > 0;
}

/** `changed`: another number (the holder's name alone is not another account). */
export async function updateAccount(
  tx: Tx,
  row: Omit<PayoutAccountRow, "changedAt" | "personId">,
  changed: boolean,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_accounts SET kind = ${row.kind},
      number_encrypted = ${row.numberSealed}, holder_encrypted = ${row.holderSealed},
      last_digits = ${row.lastDigits}, fingerprint = ${row.fingerprint},
      changed_at = CASE WHEN ${changed} THEN now() ELSE changed_at END
    WHERE id = ${row.id}::uuid AND club_id = app.current_club_id()`);
}

export async function deleteAccount(tx: Tx, personId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.expense_payout_accounts
    WHERE club_id = app.current_club_id() AND person_id = ${personId}::uuid RETURNING id`);
  return rows[0]?.id ?? null;
}

// --- Batches ---------------------------------------------------------------------------------

export interface BatchRow {
  id: string;
  clubId: string;
  number: number;
  method: PayoutMethod;
  provider: string | null;
  status: PayoutBatchStatus;
  payOn: string;
  currency: string;
  totalMinor: number;
  paymentCount: number;
  sentAt: Date | null;
  paidOn: string | null;
  cancelledAt: Date | null;
  voucherId: string | null;
  createdByPersonId: string | null;
  createdAt: Date;
}

const batchColumns = sql`b.id, b.club_id AS "clubId", b.number, b.method, b.provider, b.status,
  b.pay_on::text AS "payOn", b.currency, b.total_minor::float8 AS "totalMinor",
  b.payment_count AS "paymentCount", b.sent_at AS "sentAt", b.paid_on::text AS "paidOn",
  b.cancelled_at AS "cancelledAt", b.voucher_id AS "voucherId",
  b.created_by_person_id AS "createdByPersonId", b.created_at AS "createdAt"`;
const toBatch = (r: BatchRow): BatchRow => ({
  ...r,
  totalMinor: Number(r.totalMinor),
  sentAt: time(r.sentAt),
  cancelledAt: time(r.cancelledAt),
  createdAt: new Date(r.createdAt),
});

export async function batch(tx: Tx, id: string, lock = false): Promise<BatchRow | null> {
  const { rows } = await tx.execute<BatchRow & Record<string, unknown>>(sql`
    SELECT ${batchColumns} FROM public.expense_payout_batches b
    WHERE b.id = ${id}::uuid AND b.club_id = app.current_club_id()
    ${lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toBatch(rows[0]) : null;
}

export async function batchByKey(tx: Tx, key: string): Promise<BatchRow | null> {
  const { rows } = await tx.execute<BatchRow & Record<string, unknown>>(sql`
    SELECT ${batchColumns} FROM public.expense_payout_batches b
    WHERE b.club_id = app.current_club_id() AND b.idempotency_key = ${key}::uuid`);
  return rows[0] ? toBatch(rows[0]) : null;
}

/** The club's batches, newest first (keyset by ID, expense_payout_batches_club_id_unique). */
export async function batchesPage(
  tx: Tx,
  cursor: string | null,
  limit: number,
): Promise<BatchRow[]> {
  const { rows } = await tx.execute<BatchRow & Record<string, unknown>>(sql`
    SELECT ${batchColumns} FROM public.expense_payout_batches b
    WHERE b.club_id = app.current_club_id() AND (${cursor}::uuid IS NULL OR b.id < ${cursor}::uuid)
    ORDER BY b.id DESC LIMIT ${limit}`);
  return rows.map(toBatch);
}

/** Takes the club's next batch number (the settings row is locked by the caller). */
export async function takeNumber(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ number: number }>(sql`
    UPDATE public.expense_settings SET next_batch_number = next_batch_number + 1
    WHERE club_id = app.current_club_id() RETURNING next_batch_number - 1 AS number`);
  return rows[0]!.number;
}

export async function insertBatch(
  tx: Tx,
  row: {
    id: string;
    number: number;
    method: PayoutMethod;
    provider: string | null;
    payOn: string;
    currency: string;
    totalMinor: number;
    paymentCount: number;
    idempotencyKey: string | null;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.expense_payout_batches (id, club_id, number, method, provider, pay_on,
      currency, total_minor, payment_count, idempotency_key, created_by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.number}, ${row.method}, ${row.provider},
      ${row.payOn}::date, ${row.currency}, ${row.totalMinor}, ${row.paymentCount},
      ${row.idempotencyKey}::uuid, ${row.by}::uuid)`);
}

export async function markSent(tx: Tx, id: string, fileSha256: string | null): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_batches SET status = 'sent', sent_at = coalesce(sent_at, now()),
      file_sha256 = coalesce(${fileSha256}, file_sha256)
    WHERE id = ${id}::uuid AND status IN ('draft', 'sent')`);
}

export async function markBatchPaid(
  tx: Tx,
  id: string,
  paidOn: string,
  voucherId: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_batches SET status = 'paid', paid_on = ${paidOn}::date,
      voucher_id = ${voucherId}::uuid
    WHERE id = ${id}::uuid AND status IN ('draft', 'sent')`);
}

export async function markBatchCancelled(tx: Tx, id: string, reason: string | null): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_batches SET status = 'cancelled', cancelled_at = now(),
      cancel_reason = ${reason}
    WHERE id = ${id}::uuid AND status IN ('draft', 'sent')`);
}

/** Swish batches under way, across clubs (expense_payout_batches_provider_idx; system). */
export async function dueBatches(tx: Tx, limit: number): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; clubId: string }>(sql`
    SELECT id, club_id AS "clubId" FROM public.expense_payout_batches
    WHERE method = 'swish' AND status = 'sent' ORDER BY sent_at LIMIT ${limit}`);
  return rows;
}

// --- Items -----------------------------------------------------------------------------------

export interface ItemRow {
  id: string;
  batchId: string;
  claimId: string;
  personId: string;
  payoutId: string;
  amountMinor: number;
  lastDigits: string | null;
  fingerprint: string | null;
  providerReference: string | null;
  status: PayoutItemStatus;
  errorCode: string | null;
  kind: ExpenseClaimKind;
  groupId: string | null;
  groupName: string;
  decidedAt: Date;
  /** Of a mileage claim: its highest rate per kilometre. */
  rateMinor: number | null;
}

/** A batch's items with their claims (at most PAYOUT_BATCH_MAX_CLAIMS), one read. */
export async function items(tx: Tx, batchId: string): Promise<ItemRow[]> {
  const { rows } = await tx.execute<ItemRow & Record<string, unknown>>(sql`
    SELECT i.id, i.batch_id AS "batchId", i.claim_id AS "claimId", i.person_id AS "personId",
      i.payout_id AS "payoutId", i.amount_minor::float8 AS "amountMinor",
      i.last_digits AS "lastDigits", i.fingerprint, i.provider_reference AS "providerReference",
      i.status, i.error_code AS "errorCode", c.kind, c.group_id AS "groupId",
      coalesce(g.name, '') AS "groupName", c.decided_at AS "decidedAt",
      (SELECT max(l.unit_amount_minor) FROM public.expense_claim_lines l
        WHERE l.claim_id = c.id) AS "rateMinor"
    FROM public.expense_payout_items i
    JOIN public.expense_claims c ON c.id = i.claim_id
    LEFT JOIN public.groups g ON g.id = c.group_id
    WHERE i.batch_id = ${batchId}::uuid AND i.club_id = app.current_club_id()
    ORDER BY i.id`);
  return rows.map((r) => ({
    ...r,
    amountMinor: Number(r.amountMinor),
    decidedAt: new Date(r.decidedAt),
  }));
}

export async function insertItems(
  tx: Tx,
  batchId: string,
  by: string,
  rows: readonly {
    id: string;
    claimId: string;
    personId: string;
    payoutId: string;
    amountMinor: number;
    lastDigits: string | null;
    fingerprint: string | null;
  }[],
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.expense_payout_items (id, club_id, batch_id, claim_id, person_id,
      created_by_person_id, payout_id, amount_minor, last_digits, fingerprint)
    SELECT r.id, app.current_club_id(), ${batchId}::uuid, r.claim_id, r.person_id, ${by}::uuid,
      r.payout_id, r.amount_minor, r.last_digits, r.fingerprint
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({
        id: r.id,
        claim_id: r.claimId,
        person_id: r.personId,
        payout_id: r.payoutId,
        amount_minor: r.amountMinor,
        last_digits: r.lastDigits,
        fingerprint: r.fingerprint,
      })),
    )}::jsonb) AS r (id uuid, claim_id uuid, person_id uuid, payout_id uuid, amount_minor bigint,
      last_digits text, fingerprint text)`);
}

/** Every pending item of the batch. */
export async function settleItems(
  tx: Tx,
  batchId: string,
  status: "paid" | "cancelled",
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_items SET status = ${status}
    WHERE batch_id = ${batchId}::uuid AND status = 'pending'`);
}

/** One payout's items (a provider's answer). */
export async function updatePayout(
  tx: Tx,
  batchId: string,
  payoutId: string,
  values: { status: PayoutItemStatus; reference: string | null; errorCode: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_items SET status = ${values.status},
      provider_reference = coalesce(provider_reference, ${values.reference}),
      error_code = ${values.errorCode}
    WHERE batch_id = ${batchId}::uuid AND payout_id = ${payoutId}::uuid AND status = 'pending'`);
}
