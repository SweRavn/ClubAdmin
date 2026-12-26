// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims' queries (P2.5 part B, P3.9, ADR 0048). The module owns
// expense_claims, their lines and receipts, and expense_settings (paying
// them: payouts.repository.ts); it reads (never writes) the roles
// that grant attestation, under the caller's tenant RLS. IDs only towards
// people.

import { sql, type Tx } from "@laganda/db";
import type {
  ExpenseClaimKind,
  ExpenseClaimStatus,
  ExpenseLineKind,
  ExpenseReceiptStatus,
} from "@laganda/shared";

const uuidArray = (ids: readonly string[]) => `{${ids.join(",")}}`;

export type CategoryNames = { sv: string; en: string; nb: string };

export interface ClaimLineRow {
  id: string;
  kind: ExpenseLineKind;
  spentOn: string | null;
  categoryId: string | null;
  categoryNames: CategoryNames | null;
  vatMinor: number;
  offerId: string | null;
  description: string;
  quantity: number;
  unitAmountMinor: number;
  amountMinor: number;
}

export interface ClaimRow {
  id: string;
  clubId: string;
  clubName?: string;
  kind: ExpenseClaimKind;
  claimantPersonId: string;
  /** None: for the club itself. */
  groupId: string | null;
  groupName: string;
  activityId: string | null;
  routedToPersonId: string | null;
  amountMinor: number;
  currency: string;
  status: ExpenseClaimStatus;
  decidedByPersonId: string | null;
  decidedAt: Date | null;
  reason: string | null;
  createdAt: Date;
  lines: ClaimLineRow[];
  receiptStatus: ExpenseReceiptStatus;
  explanation: string | null;
  receiptIds: string[];
  chargeCashDesk: boolean;
  payoutBatchId: string | null;
  paidOn: string | null;
  /** The approval's voucher (accrual books). */
  voucherId: string | null;
  projectId: string | null;
  /** Named only by "Mina utlägg"; the queue names them from the accounting module. */
  projectName?: string | null;
  /** Chosen instead of the group's; null: the group's. */
  costCentreId: string | null;
}

type LineDb = {
  id: string;
  kind: ExpenseLineKind;
  offer_id: string | null;
  description: string;
  quantity: string | number | null;
  unit_amount_minor: number | null;
  amount_minor: string | number;
  spent_on: string | null;
  category_id: string | null;
  category_names: CategoryNames | null;
  vat_minor: string | number;
};

type ClaimDb = {
  id: string;
  club_id: string;
  club_name?: string;
  kind: ExpenseClaimKind;
  claimant_person_id: string;
  group_id: string | null;
  group_name: string | null;
  activity_id: string | null;
  routed_to_person_id: string | null;
  amount_minor: string | number;
  currency: string;
  status: ExpenseClaimStatus;
  decided_by_person_id: string | null;
  decided_at: string | Date | null;
  reason: string | null;
  created_at: string | Date;
  lines: LineDb[];
  receipt_status: ExpenseReceiptStatus;
  explanation: string | null;
  receipt_ids: string[];
  charge_cash_desk: boolean;
  payout_batch_id: string | null;
  paid_on: string | null;
  voucher_id: string | null;
  project_id: string | null;
  project_name?: string | null;
  cost_centre_id: string | null;
};

const toLine = (l: LineDb): ClaimLineRow => ({
  id: l.id,
  kind: l.kind,
  spentOn: l.spent_on,
  categoryId: l.category_id,
  categoryNames: l.category_names,
  vatMinor: Number(l.vat_minor),
  offerId: l.offer_id,
  description: l.description,
  quantity: Number(l.quantity ?? 0),
  unitAmountMinor: l.unit_amount_minor ?? 0,
  amountMinor: Number(l.amount_minor),
});

const toClaim = (r: ClaimDb): ClaimRow => ({
  id: r.id,
  clubId: r.club_id,
  ...(r.club_name === undefined ? {} : { clubName: r.club_name }),
  kind: r.kind,
  claimantPersonId: r.claimant_person_id,
  groupId: r.group_id,
  groupName: r.group_name ?? "",
  activityId: r.activity_id,
  routedToPersonId: r.routed_to_person_id,
  amountMinor: Number(r.amount_minor),
  currency: r.currency,
  status: r.status,
  decidedByPersonId: r.decided_by_person_id,
  decidedAt: r.decided_at === null ? null : new Date(r.decided_at),
  reason: r.reason,
  createdAt: new Date(r.created_at),
  lines: r.lines.map(toLine),
  receiptStatus: r.receipt_status,
  explanation: r.explanation,
  receiptIds: r.receipt_ids,
  chargeCashDesk: r.charge_cash_desk,
  payoutBatchId: r.payout_batch_id,
  paidOn: r.paid_on,
  voucherId: r.voucher_id,
  projectId: r.project_id,
  ...(r.project_name === undefined ? {} : { projectName: r.project_name }),
  costCentreId: r.cost_centre_id,
});

const CLAIM_SELECT = sql`
  SELECT c.id, c.club_id, c.kind, c.claimant_person_id, c.group_id,
    (SELECT g.name FROM public.groups g WHERE g.id = c.group_id) AS group_name,
    c.activity_id, c.routed_to_person_id, c.amount_minor, c.currency, c.status,
    c.decided_by_person_id, c.decided_at, c.reason, c.created_at, c.receipt_status, c.explanation,
    c.charge_cash_desk, c.payout_batch_id, c.paid_on::text AS paid_on, c.voucher_id,
    c.project_id, c.cost_centre_id,
    ARRAY(SELECT r.document_id::text FROM public.expense_claim_receipts r
      WHERE r.claim_id = c.id ORDER BY r.id) AS receipt_ids,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'offer_id', l.offer_id,
        'description', l.description, 'quantity', l.quantity, 'spent_on', l.spent_on,
        'category_id', l.category_id, 'vat_minor', l.vat_minor,
        'category_names', (SELECT k.names FROM public.cash_desk_categories k WHERE k.id = l.category_id),
        'unit_amount_minor', l.unit_amount_minor, 'amount_minor', l.amount_minor) ORDER BY l.id)
      FROM public.expense_claim_lines l WHERE l.claim_id = c.id), '[]') AS lines
  FROM public.expense_claims c`;

/** Drives already in a claim that was not rejected. */
export async function claimedOffers(tx: Tx, offerIds: readonly string[]): Promise<Set<string>> {
  if (offerIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ offer_id: string }>(sql`
    SELECT DISTINCT l.offer_id FROM public.expense_claim_lines l
    JOIN public.expense_claims c ON c.id = l.claim_id
    WHERE l.offer_id = ANY (${uuidArray(offerIds)}::uuid[]) AND c.status <> 'rejected'`);
  return new Set(rows.map((r) => r.offer_id));
}

/** Whether the person may attest the group's claims (a group role, or the club's). */
export async function mayAttest(
  tx: Tx,
  clubId: string,
  personId: string,
  groupId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.club_role_assignments r
      JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
      WHERE r.club_id = ${clubId}::uuid AND r.person_id = ${personId}::uuid AND r.valid_to IS NULL
        AND rp.permission = 'club.expenses.attest'
    ) OR EXISTS (
      -- An owner of the group or of a group above it.
      WITH RECURSIVE up AS (
        SELECT g.id, g.parent_group_id FROM public.groups g WHERE g.id = ${groupId}::uuid
        UNION
        SELECT p.id, p.parent_group_id FROM public.groups p JOIN up ON p.id = up.parent_group_id
      )
      SELECT 1 FROM up JOIN public.group_owners o ON o.group_id = up.id
      WHERE o.person_id = ${personId}::uuid AND o.valid_to IS NULL
    ) OR EXISTS (
      SELECT 1 FROM public.group_memberships gm
      JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
      WHERE gm.club_id = ${clubId}::uuid AND gm.group_id = ${groupId}::uuid
        AND gm.person_id = ${personId}::uuid AND gm.valid_to IS NULL
        AND rp.permission = 'group.expenses.attest'
    ) AS ok`);
  return rows[0]?.ok ?? false;
}

/** These groups of the club and every group under them. */
export async function groupsUnder(
  tx: Tx,
  clubId: string,
  groupIds: readonly string[],
): Promise<string[]> {
  if (groupIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH RECURSIVE down AS (
      SELECT g.id FROM public.groups g
      WHERE g.club_id = ${clubId}::uuid AND g.id = ANY (${uuidArray(groupIds)}::uuid[])
      UNION
      SELECT c.id FROM public.groups c JOIN down ON c.club_id = ${clubId}::uuid AND c.parent_group_id = down.id
    )
    SELECT id FROM down`);
  return rows.map((r) => r.id);
}

export async function insertClaim(
  tx: Tx,
  values: {
    clubId: string;
    kind: ExpenseClaimKind;
    claimantPersonId: string;
    groupId: string | null;
    activityId: string | null;
    routedToPersonId: string | null;
    amountMinor: number;
    currency: string;
    receiptStatus: ExpenseReceiptStatus;
    explanation: string | null;
    receiptIds: readonly string[];
    idempotencyKey: string | null;
    projectId: string | null;
    lines: Omit<ClaimLineRow, "id" | "categoryNames">[];
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.expense_claims (club_id, kind, claimant_person_id, group_id, activity_id,
      routed_to_person_id, amount_minor, currency, receipt_status, explanation, idempotency_key,
      project_id)
    VALUES (${values.clubId}::uuid, ${values.kind}, ${values.claimantPersonId}::uuid,
      ${values.groupId}::uuid, ${values.activityId}::uuid, ${values.routedToPersonId}::uuid,
      ${values.amountMinor}, ${values.currency}, ${values.receiptStatus}, ${values.explanation},
      ${values.idempotencyKey}::uuid, ${values.projectId}::uuid)
    RETURNING id`);
  const id = rows[0]!.id;
  await tx.execute(sql`
    INSERT INTO public.expense_claim_lines (club_id, claim_id, kind, offer_id, description,
      quantity, unit_amount_minor, amount_minor, spent_on, category_id, vat_minor)
    SELECT ${values.clubId}::uuid, ${id}::uuid, v.kind, v.offer_id, v.description, v.quantity,
      v.unit_amount_minor, v.amount_minor, v.spent_on, v.category_id, v.vat_minor
    FROM jsonb_to_recordset(${JSON.stringify(
      values.lines.map((l) => ({
        kind: l.kind,
        offer_id: l.offerId,
        description: l.description,
        quantity: l.kind === "drive" ? l.quantity : null,
        unit_amount_minor: l.kind === "drive" ? l.unitAmountMinor : null,
        amount_minor: l.amountMinor,
        spent_on: l.spentOn,
        category_id: l.categoryId,
        vat_minor: l.vatMinor,
      })),
    )}::jsonb) AS v(kind text, offer_id uuid, description text, quantity numeric,
      unit_amount_minor integer, amount_minor bigint, spent_on date, category_id uuid,
      vat_minor bigint)`);
  if (values.receiptIds.length > 0) {
    await tx.execute(sql`
      INSERT INTO public.expense_claim_receipts (club_id, claim_id, document_id)
      SELECT ${values.clubId}::uuid, ${id}::uuid, d
      FROM unnest(${uuidArray(values.receiptIds)}::uuid[]) AS d`);
  }
  return id;
}

/** Serialises submissions with one idempotency key until the transaction ends. */
export async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 39))`);
}

/** The claim the person already made with this key. */
export async function claimByKey(
  tx: Tx,
  clubId: string,
  personId: string,
  key: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.expense_claims
    WHERE club_id = ${clubId}::uuid AND claimant_person_id = ${personId}::uuid
      AND idempotency_key = ${key}::uuid`);
  return rows[0]?.id ?? null;
}

/** The caller (or a ward of theirs) has a relationship with the club. */
export async function inMyClubs(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT ${clubId}::uuid = ANY (app.my_clubs_for(app.self_and_wards())) AS ok`);
  return rows[0]?.ok ?? false;
}

/** An active (not archived) group of the club. */
export async function activeGroup(tx: Tx, clubId: string, groupId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.groups
      WHERE id = ${groupId}::uuid AND club_id = ${clubId}::uuid AND archived_at IS NULL) AS ok`);
  return rows[0]?.ok ?? false;
}

/** Receipts among these already on a claim that was not rejected. */
export async function claimedReceipts(tx: Tx, documentIds: readonly string[]): Promise<number> {
  if (documentIds.length === 0) return 0;
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.expense_claim_receipts r
    JOIN public.expense_claims c ON c.id = r.claim_id
    WHERE r.document_id = ANY (${uuidArray(documentIds)}::uuid[]) AND c.status <> 'rejected'`);
  return rows[0]?.n ?? 0;
}

/** The club's settings row (made on first use), locked: receipts and batch numbers. */
export async function lockSettings(
  tx: Tx,
  clubId: string,
): Promise<{ receiptFolderId: string | null; nextBatchNumber: number }> {
  await tx.execute(sql`
    INSERT INTO public.expense_settings (club_id) VALUES (${clubId}::uuid)
    ON CONFLICT (club_id) DO NOTHING`);
  const { rows } = await tx.execute<{ folder: string | null; next: number }>(sql`
    SELECT receipt_folder_id AS folder, next_batch_number AS next
    FROM public.expense_settings WHERE club_id = ${clubId}::uuid FOR UPDATE`);
  return { receiptFolderId: rows[0]!.folder, nextBatchNumber: rows[0]!.next };
}
export async function receiptFolder(tx: Tx, clubId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ folder: string | null }>(sql`
    SELECT receipt_folder_id AS folder FROM public.expense_settings
    WHERE club_id = ${clubId}::uuid`);
  return rows[0]?.folder ?? null;
}
export async function setReceiptFolder(tx: Tx, clubId: string, folderId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_settings SET receipt_folder_id = ${folderId}::uuid
    WHERE club_id = ${clubId}::uuid`);
}

/** The club's roles that read claims' receipts: attesting, paying, or reading the books. */
export async function receiptRoles(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT r.id FROM public.roles r
    JOIN public.role_permissions p ON p.club_id = r.club_id AND p.role_id = r.id
    WHERE r.club_id = ${clubId}::uuid AND r.archived_at IS NULL AND r.scope = 'club'
      AND p.permission IN ('club.expenses.attest', 'club.expenses.pay', 'club.accounting.read')
    ORDER BY r.id`);
  return rows.map((r) => r.id);
}

export async function setVoucher(tx: Tx, claimId: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_claims SET voucher_id = ${voucherId}::uuid WHERE id = ${claimId}::uuid`);
}

/** These claims, in ID order; locked: two payments of the same claim wait for each other. */
export async function claims(
  tx: Tx,
  claimIds: readonly string[],
  lock = false,
): Promise<ClaimRow[]> {
  if (claimIds.length === 0) return [];
  if (lock) {
    await tx.execute(sql`
      SELECT 1 FROM public.expense_claims WHERE id = ANY (${uuidArray(claimIds)}::uuid[])
      ORDER BY id FOR UPDATE`);
  }
  const { rows } = await tx.execute<ClaimDb>(sql`
    ${CLAIM_SELECT} WHERE c.id = ANY (${uuidArray(claimIds)}::uuid[]) ORDER BY c.id`);
  return rows.map(toClaim);
}

/** Approved claims in no batch, oldest decision first (expense_claims_payable_idx). */
export async function payable(
  tx: Tx,
  clubId: string,
  filter: {
    currency: string;
    groupId: string | null;
    kind: ExpenseClaimKind | null;
    decidedBefore: Date | null;
    limit: number;
  },
): Promise<ClaimRow[]> {
  const { rows } = await tx.execute<ClaimDb>(sql`
    ${CLAIM_SELECT}
    WHERE c.club_id = ${clubId}::uuid AND c.status IN ('approved', 'exported')
      AND c.payout_batch_id IS NULL AND c.currency = ${filter.currency} AND c.amount_minor > 0
      ${filter.groupId ? sql`AND c.group_id = ${filter.groupId}::uuid` : sql``}
      ${filter.kind ? sql`AND c.kind = ${filter.kind}` : sql``}
      ${filter.decidedBefore ? sql`AND c.decided_at < ${filter.decidedBefore}` : sql``}
    ORDER BY c.decided_at, c.id
    LIMIT ${filter.limit}`);
  return rows.map(toClaim);
}

export async function setBatch(
  tx: Tx,
  claimIds: readonly string[],
  batchId: string | null,
): Promise<void> {
  if (claimIds.length === 0) return;
  await tx.execute(sql`
    UPDATE public.expense_claims SET payout_batch_id = ${batchId}::uuid
    WHERE id = ANY (${uuidArray(claimIds)}::uuid[]) AND status IN ('approved', 'exported')`);
}

/** Marks approved claims paid; how many were (each only once). */
export async function markPaid(
  tx: Tx,
  claimIds: readonly string[],
  values: { paidOn: string; by: string | null; note: string | null },
): Promise<number> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.expense_claims SET status = 'paid', paid_on = ${values.paidOn}::date,
      paid_by_person_id = ${values.by}::uuid, paid_note = ${values.note}
    WHERE id = ANY (${uuidArray(claimIds)}::uuid[]) AND status IN ('approved', 'exported')`);
  return rowCount ?? 0;
}
/** Claims no desk took (closed since the approval): the club bears them. */
export async function setNotCharged(tx: Tx, claimIds: readonly string[]): Promise<void> {
  if (claimIds.length === 0) return;
  await tx.execute(sql`
    UPDATE public.expense_claims SET charge_cash_desk = false
    WHERE id = ANY (${uuidArray(claimIds)}::uuid[])`);
}
export async function setPaidVoucher(tx: Tx, claimId: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_claims SET paid_voucher_id = ${voucherId}::uuid
    WHERE id = ${claimId}::uuid`);
}

/** What the claim is booked on: its project, and a cost centre other than its group's. */
export async function setAccounting(
  tx: Tx,
  claimId: string,
  values: { projectId: string | null; costCentreId: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_claims SET project_id = ${values.projectId}::uuid,
      cost_centre_id = ${values.costCentreId}::uuid
    WHERE id = ${claimId}::uuid`);
}

export async function claim(tx: Tx, claimId: string, lock = false): Promise<ClaimRow | null> {
  if (lock) {
    await tx.execute(
      sql`SELECT 1 FROM public.expense_claims WHERE id = ${claimId}::uuid FOR UPDATE`,
    );
  }
  const { rows } = await tx.execute<ClaimDb>(sql`${CLAIM_SELECT} WHERE c.id = ${claimId}::uuid`);
  return rows[0] ? toClaim(rows[0]) : null;
}

/**
 * The club's claims of a status, oldest first (keyset by ID): every group's
 * (`groupIds` null) or these groups'; of one project. By (club, status),
 * (group, status) or (project, status).
 */
export async function queue(
  tx: Tx,
  clubId: string,
  options: {
    status: ExpenseClaimStatus;
    groupIds: readonly string[] | null;
    projectId: string | null;
    cursor: string | null;
    limit: number;
  },
): Promise<ClaimRow[]> {
  if (options.groupIds?.length === 0) return [];
  const { rows } = await tx.execute<ClaimDb>(sql`
    ${CLAIM_SELECT}
    WHERE c.club_id = ${clubId}::uuid AND c.status = ${options.status}
      ${options.groupIds ? sql`AND c.group_id = ANY (${uuidArray(options.groupIds)}::uuid[])` : sql``}
      ${options.projectId ? sql`AND c.project_id = ${options.projectId}::uuid` : sql``}
      ${options.cursor ? sql`AND c.id > ${options.cursor}::uuid` : sql``}
    ORDER BY c.id
    LIMIT ${options.limit}`);
  return rows.map(toClaim);
}

export async function decide(
  tx: Tx,
  claimId: string,
  values: {
    status: "approved" | "rejected";
    by: string;
    reason: string | null;
    chargeCashDesk: boolean;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_claims SET status = ${values.status},
      decided_by_person_id = ${values.by}::uuid, decided_at = now(), reason = ${values.reason},
      charge_cash_desk = ${values.chargeCashDesk}
    WHERE id = ${claimId}::uuid AND status = 'submitted'`);
}

/** The caller's claims across their clubs, newest first (app.my_expense_claims_v3). */
export async function myClaims(
  tx: Tx,
  options: { cursor: string | null; limit: number },
): Promise<ClaimRow[]> {
  const { rows } = await tx.execute<ClaimDb & { claim_id: string }>(sql`
    SELECT club_id, club_name, claim_id, kind, group_id, group_name, activity_id, amount_minor,
      currency, status, routed_to_person_id, decided_by_person_id, decided_at, reason, created_at,
      lines, NULL::uuid AS claimant_person_id, receipt_status, explanation, charge_cash_desk,
      payout_batch_id, paid_on::text AS paid_on, NULL::uuid AS voucher_id,
      receipt_ids::text[] AS receipt_ids, project_id, project_name, NULL::uuid AS cost_centre_id
    FROM app.my_expense_claims_v3(${options.cursor}::uuid, ${options.limit})`);
  return rows
    .map((r) => toClaim({ ...r, id: r.claim_id, claimant_person_id: "" }))
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, options.limit);
}

export interface ExportRow {
  id: string;
  claimantPersonId: string;
  groupName: string;
  kind: ExpenseClaimKind;
  amountMinor: number;
  currency: string;
  status: ExpenseClaimStatus;
  decidedAt: Date;
  quantity: number;
  projectId: string | null;
  costCentreId: string | null;
}

/**
 * Approved (and already exported) claims decided in [from, to), oldest
 * first, at most `limit`; by the club's decided index.
 */
export async function exportRows(
  tx: Tx,
  clubId: string,
  range: { from: Date; to: Date; projectId: string | null },
  limit: number,
): Promise<ExportRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    claimant_person_id: string;
    group_name: string | null;
    kind: ExpenseClaimKind;
    amount_minor: string | number;
    currency: string;
    status: ExpenseClaimStatus;
    decided_at: string | Date;
    quantity: string | number;
    project_id: string | null;
    cost_centre_id: string | null;
  }>(sql`
    SELECT c.id, c.claimant_person_id, (SELECT g.name FROM public.groups g WHERE g.id = c.group_id)
        AS group_name, c.kind, c.amount_minor, c.currency, c.status, c.decided_at,
      c.project_id, c.cost_centre_id,
      (SELECT coalesce(sum(l.quantity), 0) FROM public.expense_claim_lines l WHERE l.claim_id = c.id)
        AS quantity
    FROM public.expense_claims c
    WHERE c.club_id = ${clubId}::uuid AND c.decided_at >= ${range.from} AND c.decided_at < ${range.to}
      AND c.status IN ('approved', 'exported')
      ${range.projectId ? sql`AND c.project_id = ${range.projectId}::uuid` : sql``}
    ORDER BY c.decided_at, c.id
    LIMIT ${limit}`);
  return rows.map((r) => ({
    id: r.id,
    claimantPersonId: r.claimant_person_id,
    groupName: r.group_name ?? "",
    kind: r.kind,
    amountMinor: Number(r.amount_minor),
    currency: r.currency,
    status: r.status,
    decidedAt: new Date(r.decided_at),
    quantity: Number(r.quantity),
    projectId: r.project_id,
    costCentreId: r.cost_centre_id,
  }));
}

export async function markExported(tx: Tx, claimIds: readonly string[]): Promise<void> {
  if (claimIds.length === 0) return;
  await tx.execute(sql`
    UPDATE public.expense_claims SET status = 'exported', exported_at = now()
    WHERE id = ANY (${uuidArray(claimIds)}::uuid[]) AND status = 'approved'`);
}
