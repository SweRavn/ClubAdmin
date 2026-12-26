// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8): the module's tables, in the caller's tenant (or
// system) transaction. Amounts in minor units; the running balances are
// bigint columns read as numbers (exact far beyond any team's money).

import { sql, type Tx } from "@laganda/db";
import type {
  CashDeskCategoryKind,
  CashDeskContributionStatus,
  CashDeskEntryKind,
  CashDeskHolding,
  CashDeskReceiptStatus,
  CashDeskShareStatus,
  CashDeskStatus,
  GroupKind,
} from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
const day = (v: string | Date | null): string | null =>
  v === null ? null : typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10);

// --- Club facts ------------------------------------------------------------------------------

export type ClubFacts = {
  timeZone: string;
  country: string;
  currency: string;
};

export async function clubFacts(tx: Tx): Promise<ClubFacts> {
  const { rows } = await tx.execute<{ time_zone: string; country: string; currency: string }>(sql`
    SELECT time_zone, country, currency FROM public.clubs WHERE id = app.current_club_id()`);
  const r = rows[0]!;
  return { timeZone: r.time_zone, country: r.country, currency: r.currency };
}

/** The group's name and whether it is in the club and not archived. */
export async function groupOf(
  tx: Tx,
  groupId: string,
): Promise<{ name: string; archived: boolean } | null> {
  const { rows } = await tx.execute<{ name: string; archived: boolean }>(sql`
    SELECT name, archived_at IS NOT NULL AS archived FROM public.groups
    WHERE id = ${groupId}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ?? null;
}

/** The group's season containing the date (its latest), if any. */
export async function groupSeasonOn(
  tx: Tx,
  groupId: string,
  on: string,
): Promise<{ from: string; to: string } | null> {
  const { rows } = await tx.execute<{ starts_on: string; ends_on: string }>(sql`
    SELECT s.starts_on::text, s.ends_on::text
    FROM public.group_seasons gs JOIN public.seasons s ON s.id = gs.season_id
    WHERE gs.club_id = app.current_club_id() AND gs.group_id = ${groupId}::uuid
      AND s.starts_on <= ${on}::date AND s.ends_on >= ${on}::date
    ORDER BY s.starts_on DESC LIMIT 1`);
  const r = rows[0];
  return r ? { from: r.starts_on, to: r.ends_on } : null;
}

/** The group's participants now (members who take part, not guests). */
export async function groupParticipants(tx: Tx, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.group_memberships
    WHERE club_id = app.current_club_id() AND group_id = ${groupId}::uuid AND participates
      AND NOT guest AND valid_to IS NULL
    ORDER BY person_id`);
  return rows.map((r) => r.person_id);
}

/**
 * The roles whose holders read a desk's receipts: the club's roles holding
 * a cash desk permission, and the group roles holding the group's (for the
 * receipt folder's audience, never the whole group).
 */
export async function receiptRoles(tx: Tx): Promise<{ id: string; scope: "club" | "group" }[]> {
  const { rows } = await tx.execute<{ id: string; scope: "club" | "group" }>(sql`
    SELECT DISTINCT r.id, r.scope FROM public.roles r
    JOIN public.role_permissions p ON p.role_id = r.id
    WHERE r.club_id = app.current_club_id() AND r.archived_at IS NULL
      AND p.permission IN ('group.cash_desk.read', 'group.cash_desk.manage',
        'club.cash_desks.read', 'club.cash_desks.manage')
    ORDER BY r.id`);
  return rows;
}

// --- Desks -----------------------------------------------------------------------------------

export type DeskRow = {
  id: string;
  clubId: string;
  groupId: string;
  groupName: string;
  name: string;
  status: CashDeskStatus;
  holding: CashDeskHolding;
  assetAccountNumber: string | null;
  currency: string;
  balanceMinor: number;
  heldMinor: number;
  /** What the desk owes the club for claims paid from the club's account (P3.9). */
  owedMinor: number;
  receiptFolderId: string | null;
  sharesSummary: boolean;
  reconciledThrough: string | null;
  closedAt: Date | null;
  createdAt: Date;
};

type DeskSql = {
  id: string;
  club_id: string;
  group_id: string;
  group_name: string;
  name: string;
  status: CashDeskStatus;
  holding: CashDeskHolding;
  asset_account_number: string | null;
  currency: string;
  balance_minor: number;
  held_minor: number;
  owed_minor: number;
  receipt_folder_id: string | null;
  shares_summary: boolean;
  reconciled_through: string | null;
  closed_at: Date | null;
  created_at: Date;
};

const deskColumns = sql`d.id, d.club_id, d.group_id, g.name AS group_name, d.name, d.status,
  d.holding, d.asset_account_number, d.currency, d.balance_minor::float8 AS balance_minor,
  d.held_minor::float8 AS held_minor, d.owed_minor::float8 AS owed_minor, d.receipt_folder_id, d.shares_summary,
  d.reconciled_through::text AS reconciled_through, d.closed_at, d.created_at`;

const toDesk = (r: DeskSql): DeskRow => ({
  id: r.id,
  clubId: r.club_id,
  groupId: r.group_id,
  groupName: r.group_name,
  name: r.name,
  status: r.status,
  holding: r.holding,
  assetAccountNumber: r.asset_account_number,
  currency: r.currency,
  balanceMinor: Number(r.balance_minor),
  heldMinor: Number(r.held_minor),
  owedMinor: Number(r.owed_minor),
  receiptFolderId: r.receipt_folder_id,
  sharesSummary: r.shares_summary,
  reconciledThrough: r.reconciled_through,
  closedAt: r.closed_at ? new Date(r.closed_at) : null,
  createdAt: new Date(r.created_at),
});

export async function desk(tx: Tx, id: string, lock = false): Promise<DeskRow | null> {
  const { rows } = await tx.execute<DeskSql>(sql`
    SELECT ${deskColumns} FROM public.cash_desks d JOIN public.groups g ON g.id = d.group_id
    WHERE d.id = ${id}::uuid AND d.club_id = app.current_club_id()
    ${lock ? sql`FOR UPDATE OF d` : sql``}`);
  return rows[0] ? toDesk(rows[0]) : null;
}

export async function deskOfGroup(tx: Tx, groupId: string, lock = false): Promise<DeskRow | null> {
  const { rows } = await tx.execute<DeskSql>(sql`
    SELECT ${deskColumns} FROM public.cash_desks d JOIN public.groups g ON g.id = d.group_id
    WHERE d.group_id = ${groupId}::uuid AND d.club_id = app.current_club_id()
    ${lock ? sql`FOR UPDATE OF d` : sql``}`);
  return rows[0] ? toDesk(rows[0]) : null;
}

/** A page of the club's desks (keyset by ID). */
export async function desksPage(tx: Tx, cursor: string | null, limit: number): Promise<DeskRow[]> {
  const { rows } = await tx.execute<DeskSql>(sql`
    SELECT ${deskColumns} FROM public.cash_desks d JOIN public.groups g ON g.id = d.group_id
    WHERE d.club_id = app.current_club_id() AND (${cursor}::uuid IS NULL OR d.id > ${cursor}::uuid)
    ORDER BY d.id LIMIT ${limit}`);
  return rows.map(toDesk);
}

export async function insertDesk(
  tx: Tx,
  row: {
    id: string;
    groupId: string;
    name: string;
    holding: CashDeskHolding;
    assetAccountNumber: string | null;
    currency: string;
    receiptFolderId: string;
    sharesSummary: boolean;
    by: string | null;
  },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.cash_desks (id, club_id, group_id, name, holding, asset_account_number,
      currency, receipt_folder_id, shares_summary, created_by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.groupId}::uuid, ${row.name}, ${row.holding},
      ${row.assetAccountNumber}, ${row.currency}, ${row.receiptFolderId}::uuid, ${row.sharesSummary},
      ${row.by}::uuid)
    ON CONFLICT (group_id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

export async function updateDesk(
  tx: Tx,
  id: string,
  patch: {
    name?: string;
    holding?: CashDeskHolding;
    assetAccountNumber?: string | null;
    sharesSummary?: boolean;
    closed?: boolean;
    reconciledThrough?: string;
  },
): Promise<void> {
  const sets = [];
  if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
  if (patch.holding !== undefined) sets.push(sql`holding = ${patch.holding}`);
  if (patch.assetAccountNumber !== undefined)
    sets.push(sql`asset_account_number = ${patch.assetAccountNumber}`);
  if (patch.sharesSummary !== undefined) sets.push(sql`shares_summary = ${patch.sharesSummary}`);
  if (patch.closed) sets.push(sql`status = 'closed', closed_at = now()`);
  if (patch.reconciledThrough !== undefined)
    sets.push(sql`reconciled_through = ${patch.reconciledThrough}::date`);
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.cash_desks SET ${sql.join(sets, sql`, `)}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

/**
 * Moves the desk's balance and held money and takes the entry's number, in
 * one statement under the desk's row lock (the balance is never summed).
 */
export async function moveBalance(
  tx: Tx,
  deskId: string,
  amountMinor: number,
  heldMinor: number,
  numbers = 1,
): Promise<number> {
  const { rows } = await tx.execute<{ number: number }>(sql`
    UPDATE public.cash_desks
    SET balance_minor = balance_minor + ${amountMinor}, held_minor = held_minor + ${heldMinor},
      next_entry_number = next_entry_number + ${numbers}
    WHERE id = ${deskId}::uuid AND club_id = app.current_club_id()
    RETURNING next_entry_number - ${numbers} AS number`);
  return rows[0]!.number;
}

/** What the desk owes the club for claims (under the desk's row lock). */
export async function moveOwed(tx: Tx, deskId: string, amountMinor: number): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desks SET owed_minor = owed_minor + ${amountMinor}
    WHERE id = ${deskId}::uuid AND club_id = app.current_club_id()`);
}

/** The active desks of these groups in a currency (cash_desks_group_unique). */
export async function activeDesksOf(
  tx: Tx,
  groupIds: readonly string[],
  currency: string,
): Promise<Set<string>> {
  if (groupIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ group_id: string }>(sql`
    SELECT group_id FROM public.cash_desks
    WHERE club_id = app.current_club_id() AND group_id = ANY (${uuids(groupIds)}::uuid[])
      AND status = 'active' AND currency = ${currency}`);
  return new Set(rows.map((r) => r.group_id));
}

/** Of these people and groups, those keeping or reading the group's desk (`person:group`). */
export async function deskReaders(
  tx: Tx,
  personIds: readonly string[],
  groupIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0 || groupIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ person_id: string; group_id: string }>(sql`
    SELECT DISTINCT m.person_id, m.group_id FROM public.group_memberships m
    WHERE m.club_id = app.current_club_id() AND m.group_id = ANY (${uuids(groupIds)}::uuid[])
      AND m.person_id = ANY (${uuids(personIds)}::uuid[]) AND m.valid_to IS NULL
      AND EXISTS (SELECT 1 FROM public.role_permissions p
        WHERE p.club_id = m.club_id AND p.role_id = m.role_id
          AND p.permission IN ('group.cash_desk.read', 'group.cash_desk.manage'))`);
  return new Set(rows.map((r) => `${r.person_id}:${r.group_id}`));
}

/** Every desk of the club, per currency (the overview's sums). */
export async function clubTotals(
  tx: Tx,
): Promise<{ currency: string; balanceMinor: number; heldMinor: number; desks: number }[]> {
  const { rows } = await tx.execute<{
    currency: string;
    balance: number;
    held: number;
    desks: number;
  }>(sql`
    SELECT currency, sum(balance_minor)::float8 AS balance, sum(held_minor)::float8 AS held,
      count(*)::int AS desks
    FROM public.cash_desks WHERE club_id = app.current_club_id()
    GROUP BY currency ORDER BY currency`);
  return rows.map((r) => ({
    currency: r.currency,
    balanceMinor: Number(r.balance),
    heldMinor: Number(r.held),
    desks: r.desks,
  }));
}

/** The period's totals per desk and category (from the entries' desk and date index). */
export async function categoryTotals(
  tx: Tx,
  deskIds: readonly string[],
  from: string,
  to: string,
): Promise<{ deskId: string; categoryId: string; totalMinor: number }[]> {
  if (deskIds.length === 0) return [];
  const { rows } = await tx.execute<{ desk_id: string; category_id: string; total: number }>(sql`
    SELECT e.desk_id, e.category_id, sum(e.amount_minor)::float8 AS total
    FROM public.cash_desk_entries e
    WHERE e.desk_id = ANY (${uuids(deskIds)}::uuid[])
      AND e.entry_date >= ${from}::date AND e.entry_date <= ${to}::date
      AND e.category_id IS NOT NULL
    GROUP BY e.desk_id, e.category_id`);
  return rows.map((r) => ({
    deskId: r.desk_id,
    categoryId: r.category_id,
    totalMinor: Number(r.total),
  }));
}

/** Costs without a receipt or an explanation, per desk. */
export async function missingReceipts(
  tx: Tx,
  deskIds: readonly string[],
): Promise<Map<string, number>> {
  if (deskIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ desk_id: string; n: number }>(sql`
    SELECT desk_id, count(*)::int AS n FROM public.cash_desk_entries
    WHERE club_id = app.current_club_id() AND desk_id = ANY (${uuids(deskIds)}::uuid[])
      AND receipt_status = 'missing'
    GROUP BY desk_id`);
  return new Map(rows.map((r) => [r.desk_id, r.n]));
}

/** The latest reconciliation per desk. */
export async function lastReconciliations(
  tx: Tx,
  deskIds: readonly string[],
): Promise<Map<string, { throughDate: string; differenceMinor: number }>> {
  if (deskIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ desk_id: string; through_date: string; difference: number }>(
    sql`
    SELECT d.id AS desk_id, r.through_date::text AS through_date,
      r.difference_minor::float8 AS difference
    FROM unnest(${uuids(deskIds)}::uuid[]) AS d (id)
    CROSS JOIN LATERAL (
      SELECT through_date, difference_minor FROM public.cash_desk_reconciliations x
      WHERE x.desk_id = d.id ORDER BY x.through_date DESC, x.id DESC LIMIT 1) r`,
  );
  return new Map(
    rows.map((r) => [
      r.desk_id,
      { throughDate: r.through_date, differenceMinor: Number(r.difference) },
    ]),
  );
}

// --- Categories ------------------------------------------------------------------------------

export type CategoryRow = {
  id: string;
  kind: CashDeskCategoryKind;
  names: { sv: string; en: string; nb: string };
  accountNumber: string | null;
  postingRole:
    "cash_desk_income" | "cash_desk_contributions" | "cash_desk_costs" | "duty_buyouts" | null;
  vatCode: string;
  active: boolean;
  sortOrder: number;
  packKey: string | null;
};

const categoryColumns = sql`id, kind, names, account_number AS "accountNumber",
  posting_role AS "postingRole", vat_code AS "vatCode", active, sort_order AS "sortOrder",
  pack_key AS "packKey"`;

export async function categories(tx: Tx): Promise<CategoryRow[]> {
  const { rows } = await tx.execute<CategoryRow>(sql`
    SELECT ${categoryColumns} FROM public.cash_desk_categories
    WHERE club_id = app.current_club_id() ORDER BY kind, sort_order, id`);
  return rows;
}

export async function category(tx: Tx, id: string): Promise<CategoryRow | null> {
  const { rows } = await tx.execute<CategoryRow>(sql`
    SELECT ${categoryColumns} FROM public.cash_desk_categories
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ?? null;
}

/** The category of contributions: the pack's, else the first active income category. */
export async function contributionCategory(tx: Tx): Promise<CategoryRow | null> {
  const { rows } = await tx.execute<CategoryRow>(sql`
    SELECT ${categoryColumns} FROM public.cash_desk_categories
    WHERE club_id = app.current_club_id() AND kind = 'income' AND active
    ORDER BY (pack_key = 'income.contributions') DESC NULLS LAST,
      (posting_role = 'cash_desk_contributions') DESC NULLS LAST, sort_order, id
    LIMIT 1`);
  return rows[0] ?? null;
}

/** The category a country pack's default was seeded as (renamed or not). */
export async function categoryOfPack(tx: Tx, packKey: string): Promise<CategoryRow | null> {
  const { rows } = await tx.execute<CategoryRow>(sql`
    SELECT ${categoryColumns} FROM public.cash_desk_categories
    WHERE club_id = app.current_club_id() AND pack_key = ${packKey}`);
  return rows[0] ?? null;
}

export async function insertCategories(
  tx: Tx,
  rows: readonly (Omit<CategoryRow, "active"> & { id: string })[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.cash_desk_categories (id, club_id, kind, names, account_number,
      posting_role, vat_code, sort_order, pack_key)
    SELECT r.id, app.current_club_id(), r.kind, r.names, r.account_number, r.posting_role,
      r.vat_code, r.sort_order, r.pack_key
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        names: r.names,
        account_number: r.accountNumber,
        posting_role: r.postingRole,
        vat_code: r.vatCode,
        sort_order: r.sortOrder,
        pack_key: r.packKey,
      })),
    )}::jsonb) AS r (id uuid, kind text, names jsonb, account_number text, posting_role text,
      vat_code text, sort_order integer, pack_key text)
    ON CONFLICT DO NOTHING`);
  return rowCount ?? 0;
}

export async function updateCategory(
  tx: Tx,
  id: string,
  patch: {
    names?: CategoryRow["names"];
    accountNumber?: string | null;
    vatCode?: string;
    active?: boolean;
    sortOrder?: number;
  },
): Promise<void> {
  const sets = [];
  if (patch.names !== undefined) sets.push(sql`names = ${JSON.stringify(patch.names)}::jsonb`);
  if (patch.accountNumber !== undefined) sets.push(sql`account_number = ${patch.accountNumber}`);
  if (patch.vatCode !== undefined) sets.push(sql`vat_code = ${patch.vatCode}`);
  if (patch.active !== undefined) sets.push(sql`active = ${patch.active}`);
  if (patch.sortOrder !== undefined) sets.push(sql`sort_order = ${patch.sortOrder}`);
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.cash_desk_categories SET ${sql.join(sets, sql`, `)}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

// --- Entries ---------------------------------------------------------------------------------

export type EntryRow = {
  id: string;
  deskId: string;
  number: number;
  date: string;
  kind: CashDeskEntryKind;
  amountMinor: number;
  currency: string;
  categoryId: string | null;
  text: string;
  payee: string | null;
  personId: string | null;
  contributionId: string | null;
  shareId: string | null;
  paymentId: string | null;
  refundId: string | null;
  transferId: string | null;
  claimId: string | null;
  buyoutId: string | null;
  reversesEntryId: string | null;
  reversalReason: string | null;
  receiptStatus: CashDeskReceiptStatus;
  explanation: string | null;
  voucherId: string | null;
  projectId: string | null;
  idempotencyKey: string | null;
  recordedByPersonId: string | null;
  createdAt: Date;
};

const entryColumns = sql`e.id, e.desk_id AS "deskId", e.number, e.entry_date::text AS date, e.kind,
  e.amount_minor AS "amountMinor", e.currency, e.category_id AS "categoryId", e.text, e.payee,
  e.person_id AS "personId", e.contribution_id AS "contributionId", e.share_id AS "shareId",
  e.payment_id AS "paymentId", e.refund_id AS "refundId", e.transfer_id AS "transferId",
  e.claim_id AS "claimId", e.buyout_id AS "buyoutId",
  e.reverses_entry_id AS "reversesEntryId", e.reversal_reason AS "reversalReason",
  e.receipt_status AS "receiptStatus", e.explanation, e.voucher_id AS "voucherId",
  e.project_id AS "projectId", e.idempotency_key AS "idempotencyKey", e.recorded_by_person_id AS "recordedByPersonId",
  e.created_at AS "createdAt"`;

const toEntry = (r: EntryRow): EntryRow => ({ ...r, createdAt: new Date(r.createdAt) });

export type NewEntry = Omit<EntryRow, "createdAt" | "voucherId" | "number" | "currency">;

export async function insertEntry(
  tx: Tx,
  row: NewEntry & { number: number; currency: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.cash_desk_entries (id, club_id, desk_id, number, entry_date, kind,
      amount_minor, currency, category_id, text, payee, person_id, contribution_id, share_id,
      payment_id, refund_id, transfer_id, claim_id, buyout_id, reverses_entry_id, reversal_reason,
      receipt_status, explanation, project_id, idempotency_key, recorded_by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.deskId}::uuid, ${row.number},
      ${row.date}::date, ${row.kind}, ${row.amountMinor}, ${row.currency}, ${row.categoryId}::uuid,
      ${row.text}, ${row.payee}, ${row.personId}::uuid, ${row.contributionId}::uuid,
      ${row.shareId}::uuid, ${row.paymentId}::uuid, ${row.refundId}::uuid, ${row.transferId}::uuid,
      ${row.claimId}::uuid, ${row.buyoutId}::uuid, ${row.reversesEntryId}::uuid, ${row.reversalReason}, ${row.receiptStatus}, ${row.explanation},
      ${row.projectId}::uuid,
      ${row.idempotencyKey}::uuid, ${row.recordedByPersonId}::uuid)`);
}

export async function entry(tx: Tx, id: string): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.id = ${id}::uuid AND e.club_id = app.current_club_id()`);
  return rows[0] ? toEntry(rows[0]) : null;
}

export async function entries(tx: Tx, ids: readonly string[]): Promise<EntryRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.id = ANY (${uuids(ids)}::uuid[]) AND e.club_id = app.current_club_id()
    ORDER BY e.number`);
  return rows.map(toEntry);
}

export async function entryByKey(tx: Tx, deskId: string, key: string): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.desk_id = ${deskId}::uuid AND e.idempotency_key = ${key}::uuid`);
  return rows[0] ? toEntry(rows[0]) : null;
}

/** The entry recorded for a provider's payment of a share (or its refund). */
export async function entryOfPayment(
  tx: Tx,
  paymentId: string,
  refundId: string | null,
): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.payment_id = ${paymentId}::uuid
      AND ${refundId === null ? sql`e.refund_id IS NULL` : sql`e.refund_id = ${refundId}::uuid`}`);
  return rows[0] ? toEntry(rows[0]) : null;
}

/** The entries a claim was charged as, or a buy-out's deposit (never their reversals). */
export async function entriesOfClaim(tx: Tx, claimId: string): Promise<EntryRow[]> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.claim_id = ${claimId}::uuid AND e.reverses_entry_id IS NULL ORDER BY e.id`);
  return rows.map(toEntry);
}
export async function entryOfBuyout(tx: Tx, buyoutId: string): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.buyout_id = ${buyoutId}::uuid AND e.reverses_entry_id IS NULL`);
  return rows[0] ? toEntry(rows[0]) : null;
}

/** A desk's ledger by date, newest first (keyset on date and ID). */
export async function entriesPage(
  tx: Tx,
  deskId: string,
  q: {
    from: string | null;
    to: string | null;
    kind: CashDeskEntryKind | null;
    categoryId: string | null;
    missingReceipt: boolean;
    entryId: string | null;
    cursor: string | null;
    limit: number;
  },
): Promise<EntryRow[]> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT ${entryColumns} FROM public.cash_desk_entries e
    WHERE e.desk_id = ${deskId}::uuid AND e.club_id = app.current_club_id()
      AND (${q.from}::date IS NULL OR e.entry_date >= ${q.from}::date)
      AND (${q.to}::date IS NULL OR e.entry_date <= ${q.to}::date)
      AND (${q.kind}::text IS NULL OR e.kind = ${q.kind})
      AND (${q.categoryId}::uuid IS NULL OR e.category_id = ${q.categoryId}::uuid)
      AND (NOT ${q.missingReceipt} OR e.receipt_status = 'missing')
      ${q.entryId ? sql`AND e.id = ${q.entryId}::uuid` : sql``}
      AND (${q.cursor}::uuid IS NULL OR (e.entry_date, e.id) < (
        SELECT c.entry_date, c.id FROM public.cash_desk_entries c
        WHERE c.id = ${q.cursor}::uuid AND c.desk_id = ${deskId}::uuid))
    ORDER BY e.entry_date DESC, e.id DESC
    LIMIT ${q.limit}`);
  return rows.map(toEntry);
}

/** The entries of desks in a period, for the CSV export (by desk and number). */
export async function entriesForExport(
  tx: Tx,
  deskId: string | null,
  from: string,
  to: string,
  after: { deskId: string; date: string; id: string } | null,
  limit: number,
): Promise<(EntryRow & { deskName: string })[]> {
  // Per desk (the given one, or the club's), its entries of the period from
  // the (desk, date) index, in date order; keyset on (desk, date, ID).
  const desks = deskId ? sql`d.id = ${deskId}::uuid` : sql`d.club_id = app.current_club_id()`;
  const { rows } = await tx.execute<EntryRow & { deskName: string }>(sql`
    SELECT ${entryColumns}, d.name AS "deskName"
    FROM public.cash_desks d
    CROSS JOIN LATERAL (
      SELECT * FROM public.cash_desk_entries x
      WHERE x.desk_id = d.id AND x.entry_date >= ${from}::date AND x.entry_date <= ${to}::date
        AND (${after?.deskId ?? null}::uuid IS NULL OR d.id > ${after?.deskId ?? null}::uuid
          OR (d.id = ${after?.deskId ?? null}::uuid
            AND (x.entry_date, x.id) > (${after?.date ?? null}::date, ${after?.id ?? null}::uuid)))
      ORDER BY x.entry_date, x.id
      LIMIT ${limit}) e
    WHERE ${desks} AND d.club_id = app.current_club_id()
      AND (${after?.deskId ?? null}::uuid IS NULL OR d.id >= ${after?.deskId ?? null}::uuid)
    ORDER BY d.id, e.entry_date, e.id
    LIMIT ${limit}`);
  return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) }));
}

export async function setEntryVoucher(tx: Tx, entryId: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_entries SET voucher_id = ${voucherId}::uuid
    WHERE id = ${entryId}::uuid AND voucher_id IS NULL`);
}

export async function setEntryReceipt(
  tx: Tx,
  entryId: string,
  status: CashDeskReceiptStatus,
  explanation: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_entries
    SET receipt_status = ${status}, explanation = coalesce(explanation, ${explanation})
    WHERE id = ${entryId}::uuid`);
}

/** The entries reversing these (an entry is reversed once; a refund may reverse a payment's). */
export async function reversalsOf(
  tx: Tx,
  entryIds: readonly string[],
): Promise<Map<string, string>> {
  if (entryIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; reverses: string }>(sql`
    SELECT id, reverses_entry_id AS reverses FROM public.cash_desk_entries
    WHERE reverses_entry_id = ANY (${uuids(entryIds)}::uuid[]) AND refund_id IS NULL`);
  return new Map(rows.map((r) => [r.reverses, r.id]));
}

export async function receiptsOf(
  tx: Tx,
  entryIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (entryIds.length === 0) return out;
  const { rows } = await tx.execute<{ entry_id: string; document_id: string }>(sql`
    SELECT entry_id, document_id FROM public.cash_desk_entry_receipts
    WHERE entry_id = ANY (${uuids(entryIds)}::uuid[]) ORDER BY created_at, id`);
  for (const r of rows) out.set(r.entry_id, [...(out.get(r.entry_id) ?? []), r.document_id]);
  return out;
}

export async function insertReceipts(
  tx: Tx,
  entryId: string,
  documentIds: readonly string[],
  by: string | null,
): Promise<void> {
  if (documentIds.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.cash_desk_entry_receipts (club_id, entry_id, document_id, added_by_person_id)
    SELECT app.current_club_id(), ${entryId}::uuid, d, ${by}::uuid
    FROM unnest(${uuids(documentIds)}::uuid[]) AS d
    ON CONFLICT (entry_id, document_id) DO NOTHING`);
}

/**
 * The desk's balance from its entries through a date (a reconciliation's
 * figure), with the sum of the entries retention deleted (#37).
 */
export async function balanceThrough(tx: Tx, deskId: string, date: string): Promise<number> {
  const { rows } = await tx.execute<{ total: number }>(sql`
    SELECT (coalesce(sum(e.amount_minor), 0) + d.purged_minor)::float8 AS total
    FROM public.cash_desks d
    LEFT JOIN public.cash_desk_entries e ON e.desk_id = d.id AND e.entry_date <= ${date}::date
    WHERE d.id = ${deskId}::uuid
    GROUP BY d.purged_minor`);
  return Number(rows[0]?.total ?? 0);
}

/** Whether the person recorded entries of the desk dated in the period. */
export async function recordedIn(
  tx: Tx,
  deskId: string,
  personId: string,
  after: string | null,
  through: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.cash_desk_entries
      WHERE recorded_by_person_id = ${personId}::uuid AND desk_id = ${deskId}::uuid
        AND entry_date <= ${through}::date
        AND (${after}::date IS NULL OR entry_date > ${after}::date)) AS found`);
  return rows[0]?.found ?? false;
}

// --- Contributions ---------------------------------------------------------------------------

export type ContributionRow = {
  id: string;
  deskId: string;
  title: string;
  description: string | null;
  amountMinor: number;
  currency: string;
  dueDate: string;
  status: CashDeskContributionStatus;
  idempotencyKey: string | null;
  lastRemindedOn: string | null;
  createdAt: Date;
  shares: number;
  paid: number;
  cancelled: number;
  open: number;
};

const contributionColumns = sql`c.id, c.desk_id AS "deskId", c.title, c.description,
  c.amount_minor AS "amountMinor", c.currency, c.due_date::text AS "dueDate", c.status,
  c.idempotency_key AS "idempotencyKey", c.last_reminded_on::text AS "lastRemindedOn",
  c.created_at AS "createdAt",
  (SELECT count(*)::int FROM public.cash_desk_contribution_shares s WHERE s.contribution_id = c.id) AS shares,
  (SELECT count(*)::int FROM public.cash_desk_contribution_shares s
   WHERE s.contribution_id = c.id AND s.status = 'paid') AS paid,
  (SELECT count(*)::int FROM public.cash_desk_contribution_shares s
   WHERE s.contribution_id = c.id AND s.status IN ('cancelled', 'refunded')) AS cancelled,
  (SELECT count(*)::int FROM public.cash_desk_contribution_shares s
   WHERE s.contribution_id = c.id AND s.status = 'open') AS open`;

const toContribution = (r: ContributionRow): ContributionRow => ({
  ...r,
  createdAt: new Date(r.createdAt),
});

export async function contribution(
  tx: Tx,
  id: string,
  lock = false,
): Promise<ContributionRow | null> {
  if (lock) {
    await tx.execute(sql`
      SELECT 1 FROM public.cash_desk_contributions WHERE id = ${id}::uuid FOR UPDATE`);
  }
  const { rows } = await tx.execute<ContributionRow>(sql`
    SELECT ${contributionColumns} FROM public.cash_desk_contributions c
    WHERE c.id = ${id}::uuid AND c.club_id = app.current_club_id()`);
  return rows[0] ? toContribution(rows[0]) : null;
}

export async function contributionByKey(
  tx: Tx,
  deskId: string,
  key: string,
): Promise<ContributionRow | null> {
  const { rows } = await tx.execute<ContributionRow>(sql`
    SELECT ${contributionColumns} FROM public.cash_desk_contributions c
    WHERE c.desk_id = ${deskId}::uuid AND c.idempotency_key = ${key}::uuid`);
  return rows[0] ? toContribution(rows[0]) : null;
}

/** A desk's contributions, newest first (keyset by ID); only open ones when asked. */
export async function contributionsPage(
  tx: Tx,
  deskId: string,
  cursor: string | null,
  limit: number,
  onlyOpen = false,
): Promise<ContributionRow[]> {
  const { rows } = await tx.execute<ContributionRow>(sql`
    SELECT ${contributionColumns} FROM public.cash_desk_contributions c
    WHERE c.desk_id = ${deskId}::uuid AND c.club_id = app.current_club_id()
      AND (${cursor}::uuid IS NULL OR c.id < ${cursor}::uuid)
      AND (NOT ${onlyOpen} OR c.status = 'open')
    ORDER BY c.id DESC LIMIT ${limit}`);
  return rows.map(toContribution);
}

export async function insertContribution(
  tx: Tx,
  row: {
    id: string;
    deskId: string;
    title: string;
    description: string | null;
    amountMinor: number;
    currency: string;
    dueDate: string;
    idempotencyKey: string | null;
    by: string | null;
  },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.cash_desk_contributions (id, club_id, desk_id, title, description,
      amount_minor, currency, due_date, idempotency_key, created_by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.deskId}::uuid, ${row.title},
      ${row.description}, ${row.amountMinor}, ${row.currency}, ${row.dueDate}::date,
      ${row.idempotencyKey}::uuid, ${row.by}::uuid)
    ON CONFLICT DO NOTHING RETURNING id`);
  return rows.length > 0;
}

export async function setContributionStatus(
  tx: Tx,
  id: string,
  status: CashDeskContributionStatus,
  by: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_contributions
    SET status = ${status},
      cancelled_at = CASE WHEN ${status} = 'cancelled' THEN now() ELSE cancelled_at END,
      cancelled_by_person_id = CASE WHEN ${status} = 'cancelled' THEN ${by}::uuid
        ELSE cancelled_by_person_id END
    WHERE id = ${id}::uuid`);
}

export async function setReminded(tx: Tx, id: string, on: string): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.cash_desk_contributions SET last_reminded_on = ${on}::date
    WHERE id = ${id}::uuid AND (last_reminded_on IS NULL OR last_reminded_on < ${on}::date)`);
  return (rowCount ?? 0) > 0;
}

/** A contribution with no open share left becomes closed. */
export async function closeIfSettled(tx: Tx, contributionId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_contributions c SET status = 'closed'
    WHERE c.id = ${contributionId}::uuid AND c.status = 'open'
      AND NOT EXISTS (SELECT 1 FROM public.cash_desk_contribution_shares s
                      WHERE s.contribution_id = c.id AND s.status = 'open')`);
}

export type ShareRow = {
  id: string;
  contributionId: string;
  deskId: string;
  personId: string;
  paymentRequestId: string;
  status: CashDeskShareStatus;
  paidAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
};

const shareColumns = sql`s.id, s.contribution_id AS "contributionId", s.desk_id AS "deskId",
  s.person_id AS "personId", s.payment_request_id AS "paymentRequestId", s.status,
  s.paid_at AS "paidAt", s.cancelled_at AS "cancelledAt",
  s.cancellation_reason AS "cancellationReason"`;

const toShare = (r: ShareRow): ShareRow => ({
  ...r,
  paidAt: r.paidAt ? new Date(r.paidAt) : null,
  cancelledAt: r.cancelledAt ? new Date(r.cancelledAt) : null,
});

export async function insertShares(
  tx: Tx,
  rows: readonly {
    id: string;
    contributionId: string;
    deskId: string;
    personId: string;
    paymentRequestId: string;
  }[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.cash_desk_contribution_shares (id, club_id, contribution_id, desk_id,
      person_id, payment_request_id)
    SELECT r.id, app.current_club_id(), r.contribution_id, r.desk_id, r.person_id,
      r.payment_request_id
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({
        id: r.id,
        contribution_id: r.contributionId,
        desk_id: r.deskId,
        person_id: r.personId,
        payment_request_id: r.paymentRequestId,
      })),
    )}::jsonb) AS r (id uuid, contribution_id uuid, desk_id uuid, person_id uuid,
      payment_request_id uuid)`);
}

export async function sharesOf(tx: Tx, contributionId: string): Promise<ShareRow[]> {
  const { rows } = await tx.execute<ShareRow>(sql`
    SELECT ${shareColumns} FROM public.cash_desk_contribution_shares s
    WHERE s.contribution_id = ${contributionId}::uuid ORDER BY s.id`);
  return rows.map(toShare);
}

export async function share(tx: Tx, id: string, lock = false): Promise<ShareRow | null> {
  const { rows } = await tx.execute<ShareRow>(sql`
    SELECT ${shareColumns} FROM public.cash_desk_contribution_shares s
    WHERE s.id = ${id}::uuid AND s.club_id = app.current_club_id()
    ${lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toShare(rows[0]) : null;
}

export async function updateShare(
  tx: Tx,
  id: string,
  patch: {
    status: CashDeskShareStatus;
    paid?: boolean;
    cancellationReason?: string | null;
    by?: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_contribution_shares
    SET status = ${patch.status},
      paid_at = CASE WHEN ${patch.paid ?? false} THEN now() ELSE paid_at END,
      cancelled_at = CASE WHEN ${patch.status} = 'cancelled' THEN now() ELSE cancelled_at END,
      cancellation_reason = CASE WHEN ${patch.status} = 'cancelled'
        THEN ${patch.cancellationReason ?? null} ELSE cancellation_reason END,
      cancelled_by_person_id = CASE WHEN ${patch.status} = 'cancelled' THEN ${patch.by ?? null}::uuid
        ELSE cancelled_by_person_id END
    WHERE id = ${id}::uuid`);
}

/** The person's open shares in desks whose group they no longer take part in. */
export async function openSharesOutsideGroup(tx: Tx, personId: string): Promise<ShareRow[]> {
  const { rows } = await tx.execute<ShareRow>(sql`
    SELECT ${shareColumns} FROM public.cash_desk_contribution_shares s
    JOIN public.cash_desks d ON d.id = s.desk_id
    WHERE s.person_id = ${personId}::uuid AND s.status = 'open'
      AND s.club_id = app.current_club_id()
      AND NOT EXISTS (
        SELECT 1 FROM public.group_memberships m
        WHERE m.group_id = d.group_id AND m.person_id = s.person_id AND m.participates
          AND m.valid_to IS NULL)`);
  return rows.map(toShare);
}

// --- Transfers and reconciliations -----------------------------------------------------------

export type TransferRow = {
  id: string;
  fromDeskId: string | null;
  toDeskId: string | null;
  amountMinor: number;
  currency: string;
  date: string;
  text: string;
  held: boolean;
  owed: boolean;
  fromEntryId: string | null;
  toEntryId: string | null;
  voucherId: string | null;
  createdAt: Date;
};

export async function insertTransfer(
  tx: Tx,
  row: Omit<TransferRow, "createdAt" | "voucherId" | "fromEntryId" | "toEntryId"> & {
    by: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.cash_desk_transfers (id, club_id, from_desk_id, to_desk_id, amount_minor,
      currency, transfer_date, text, held, owed, by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.fromDeskId}::uuid, ${row.toDeskId}::uuid,
      ${row.amountMinor}, ${row.currency}, ${row.date}::date, ${row.text}, ${row.held},
      ${row.owed}, ${row.by}::uuid)`);
}

export async function setTransferFacts(
  tx: Tx,
  id: string,
  facts: { fromEntryId: string | null; toEntryId: string | null; voucherId: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.cash_desk_transfers
    SET from_entry_id = ${facts.fromEntryId}::uuid, to_entry_id = ${facts.toEntryId}::uuid,
      voucher_id = ${facts.voucherId}::uuid
    WHERE id = ${id}::uuid`);
}

export async function transfer(tx: Tx, id: string): Promise<TransferRow | null> {
  const { rows } = await tx.execute<TransferRow>(sql`
    SELECT id, from_desk_id AS "fromDeskId", to_desk_id AS "toDeskId", amount_minor AS "amountMinor",
      currency, transfer_date::text AS date, text, held, owed, from_entry_id AS "fromEntryId",
      to_entry_id AS "toEntryId", voucher_id AS "voucherId", created_at AS "createdAt"
    FROM public.cash_desk_transfers WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ? { ...rows[0], createdAt: new Date(rows[0].createdAt) } : null;
}

export type ReconciliationRow = {
  id: string;
  deskId: string;
  throughDate: string;
  statementMinor: number;
  deskBalanceMinor: number;
  differenceMinor: number;
  note: string | null;
  byPersonId: string | null;
  createdAt: Date;
};

const reconciliationColumns = sql`id, desk_id AS "deskId", through_date::text AS "throughDate",
  statement_minor::float8 AS "statementMinor", desk_balance_minor::float8 AS "deskBalanceMinor",
  difference_minor::float8 AS "differenceMinor", note, by_person_id AS "byPersonId",
  created_at AS "createdAt"`;

const toReconciliation = (r: ReconciliationRow): ReconciliationRow => ({
  ...r,
  statementMinor: Number(r.statementMinor),
  deskBalanceMinor: Number(r.deskBalanceMinor),
  differenceMinor: Number(r.differenceMinor),
  createdAt: new Date(r.createdAt),
});

export async function insertReconciliation(
  tx: Tx,
  row: Omit<ReconciliationRow, "createdAt">,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.cash_desk_reconciliations (id, club_id, desk_id, through_date,
      statement_minor, desk_balance_minor, difference_minor, note, by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.deskId}::uuid, ${row.throughDate}::date,
      ${row.statementMinor}, ${row.deskBalanceMinor}, ${row.differenceMinor}, ${row.note},
      ${row.byPersonId}::uuid)`);
}

export async function reconciliation(tx: Tx, id: string): Promise<ReconciliationRow | null> {
  const { rows } = await tx.execute<ReconciliationRow>(sql`
    SELECT ${reconciliationColumns} FROM public.cash_desk_reconciliations
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ? toReconciliation(rows[0]) : null;
}

export async function reconciliationsPage(
  tx: Tx,
  deskId: string,
  cursor: string | null,
  limit: number,
): Promise<ReconciliationRow[]> {
  const { rows } = await tx.execute<ReconciliationRow>(sql`
    SELECT ${reconciliationColumns} FROM public.cash_desk_reconciliations
    WHERE desk_id = ${deskId}::uuid AND club_id = app.current_club_id()
      AND (${cursor}::uuid IS NULL OR (through_date, id) < (
        SELECT c.through_date, c.id FROM public.cash_desk_reconciliations c
        WHERE c.id = ${cursor}::uuid AND c.desk_id = ${deskId}::uuid))
    ORDER BY through_date DESC, id DESC LIMIT ${limit}`);
  return rows.map(toReconciliation);
}

export { day };

// --- P3.20: a section's or collection's money ------------------------------------------------

export interface ReachedDeskRow {
  groupId: string;
  groupName: string;
  groupKind: GroupKind;
  desk: { id: string; status: CashDeskStatus; currency: string; balanceMinor: number } | null;
}

/**
 * The groups a section or collection reaches (app.reached_groups), active
 * ones by name, with their desks (cash_desks_group_unique). One statement.
 */
export async function reachedDesks(tx: Tx, groupId: string): Promise<ReachedDeskRow[]> {
  const { rows } = await tx.execute<{
    group_id: string;
    group_name: string;
    group_kind: GroupKind;
    desk_id: string | null;
    status: CashDeskStatus | null;
    currency: string | null;
    balance_minor: number | null;
  }>(sql`
    SELECT g.id AS group_id, g.name AS group_name, g.kind AS group_kind, d.id AS desk_id,
      d.status, d.currency, d.balance_minor::float8 AS balance_minor
    FROM app.reached_groups(${groupId}::uuid) r
    JOIN public.groups g ON g.id = r.group_id
    LEFT JOIN public.cash_desks d ON d.group_id = g.id
    WHERE g.club_id = app.current_club_id() AND g.archived_at IS NULL
    ORDER BY g.name, g.id`);
  return rows.map((r) => ({
    groupId: r.group_id,
    groupName: r.group_name,
    groupKind: r.group_kind,
    desk:
      r.desk_id && r.status && r.currency
        ? {
            id: r.desk_id,
            status: r.status,
            currency: r.currency,
            balanceMinor: Number(r.balance_minor),
          }
        : null,
  }));
}
