// SPDX-License-Identifier: AGPL-3.0-only
// The club's books (P3.5, ADR 0063): settings, fiscal years, the chart of
// accounts, series, vouchers with their lines and attachments. Every query
// runs in the club's tenant transaction and starts from the club, the year,
// the voucher or the account (their indexes).
import { sql, type Tx } from "@laganda/db";
import type {
  AccountingDimension,
  AccountingMethod,
  AccountKind,
  AttestationSettings,
  FiscalYearStatus,
  PostingRules,
  VatPeriod,
  VoucherStatus,
  YearLockRule,
} from "@laganda/shared";

const iso = (value: Date | string): string =>
  typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
const time = (value: Date | string | null): Date | null =>
  value === null ? null : new Date(value);
const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;
const textArray = (values: readonly (string | null)[]) =>
  `{${values.map((v) => (v === null ? "NULL" : `"${v.replace(/(["\\])/g, "\\$1")}"`)).join(",")}}`;

export interface ClubInfo {
  country: string;
  currency: string;
  defaultLocale: string;
  timeZone: string;
}

export async function clubInfo(tx: Tx): Promise<ClubInfo> {
  const { rows } = await tx.execute<{
    country: string;
    currency: string;
    default_locale: string;
    time_zone: string;
  }>(sql`
    SELECT country, currency, default_locale, time_zone FROM public.clubs
    WHERE id = app.current_club_id()`);
  const r = rows[0];
  if (!r) throw new Error("club not found in its own transaction");
  return {
    country: r.country,
    currency: r.currency,
    defaultLocale: r.default_locale,
    timeZone: r.time_zone,
  };
}

// --- Settings ------------------------------------------------------------------------

export interface SettingsRow {
  id: string;
  template: string | null;
  vatEnabled: boolean;
  vatPeriod: VatPeriod;
  lockRule: YearLockRule;
  reopenSignatures: number;
  reopenRequiresAuditor: boolean;
  postingRules: PostingRules;
  attestation: AttestationSettings;
}

export async function settings(tx: Tx, forUpdate = false): Promise<SettingsRow | null> {
  const { rows } = await tx.execute<{
    id: string;
    template: string | null;
    vat_enabled: boolean;
    vat_period: VatPeriod;
    lock_rule: YearLockRule;
    reopen_signatures: number;
    reopen_requires_auditor: boolean;
    posting_rules: PostingRules;
    attestation: AttestationSettings;
  }>(sql`
    SELECT id, template, vat_enabled, vat_period, lock_rule, reopen_signatures,
      reopen_requires_auditor, posting_rules, attestation
    FROM public.accounting_settings WHERE club_id = app.current_club_id()
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        template: r.template,
        vatEnabled: r.vat_enabled,
        vatPeriod: r.vat_period,
        lockRule: r.lock_rule,
        reopenSignatures: r.reopen_signatures,
        reopenRequiresAuditor: r.reopen_requires_auditor,
        postingRules: r.posting_rules,
        attestation: r.attestation,
      }
    : null;
}

export async function insertSettings(
  tx: Tx,
  row: {
    id: string;
    template: string | null;
    lockRule: YearLockRule;
    postingRules: PostingRules;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.accounting_settings
      (id, club_id, template, lock_rule, posting_rules, enabled_by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.template}, ${row.lockRule},
      ${JSON.stringify(row.postingRules)}::jsonb, ${row.by}::uuid)`);
}

export async function updateSettings(
  tx: Tx,
  patch: Partial<Omit<SettingsRow, "id" | "template">>,
): Promise<void> {
  const sets = [];
  if (patch.vatEnabled !== undefined) sets.push(sql`vat_enabled = ${patch.vatEnabled}`);
  if (patch.vatPeriod !== undefined) sets.push(sql`vat_period = ${patch.vatPeriod}`);
  if (patch.lockRule !== undefined) sets.push(sql`lock_rule = ${patch.lockRule}`);
  if (patch.reopenSignatures !== undefined) {
    sets.push(sql`reopen_signatures = ${patch.reopenSignatures}`);
  }
  if (patch.reopenRequiresAuditor !== undefined) {
    sets.push(sql`reopen_requires_auditor = ${patch.reopenRequiresAuditor}`);
  }
  if (patch.postingRules !== undefined) {
    sets.push(sql`posting_rules = ${JSON.stringify(patch.postingRules)}::jsonb`);
  }
  if (patch.attestation !== undefined) {
    sets.push(sql`attestation = ${JSON.stringify(patch.attestation)}::jsonb`);
  }
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.accounting_settings SET ${sql.join(sets, sql`, `)}
    WHERE club_id = app.current_club_id()`);
}

// --- Fiscal years --------------------------------------------------------------------

export interface YearRow {
  id: string;
  startsOn: string;
  endsOn: string;
  currency: string;
  method: AccountingMethod;
  status: FiscalYearStatus;
  lockedThrough: string | null;
  closedAt: Date | null;
  hasPostedVouchers: boolean;
}

type RawYear = {
  id: string;
  starts_on: Date | string;
  ends_on: Date | string;
  currency: string;
  method: AccountingMethod;
  status: FiscalYearStatus;
  locked_through: Date | string | null;
  closed_at: Date | string | null;
  has_posted: boolean;
};

const toYear = (r: RawYear): YearRow => ({
  id: r.id,
  startsOn: iso(r.starts_on),
  endsOn: iso(r.ends_on),
  currency: r.currency,
  method: r.method,
  status: r.status,
  lockedThrough: r.locked_through === null ? null : iso(r.locked_through),
  closedAt: time(r.closed_at),
  hasPostedVouchers: r.has_posted,
});

const yearColumns = sql`
  y.id, y.starts_on, y.ends_on, y.currency, y.method, y.status, y.locked_through, y.closed_at,
  EXISTS (SELECT 1 FROM public.accounting_vouchers v
          WHERE v.fiscal_year_id = y.id AND v.status = 'posted') AS has_posted`;

export async function years(tx: Tx): Promise<YearRow[]> {
  const { rows } = await tx.execute<RawYear>(sql`
    SELECT ${yearColumns} FROM public.accounting_fiscal_years y
    WHERE y.club_id = app.current_club_id() ORDER BY y.starts_on`);
  return rows.map(toYear);
}

export async function year(tx: Tx, id: string, forUpdate = false): Promise<YearRow | null> {
  const { rows } = await tx.execute<RawYear>(sql`
    SELECT ${yearColumns} FROM public.accounting_fiscal_years y
    WHERE y.id = ${id}::uuid AND y.club_id = app.current_club_id()
    ${forUpdate ? sql`FOR UPDATE OF y` : sql``}`);
  return rows[0] ? toYear(rows[0]) : null;
}

/** The year that covers a date. */
export async function yearOn(tx: Tx, date: string): Promise<YearRow | null> {
  const { rows } = await tx.execute<RawYear>(sql`
    SELECT ${yearColumns} FROM public.accounting_fiscal_years y
    WHERE y.club_id = app.current_club_id() AND y.starts_on <= ${date}::date
      AND y.ends_on >= ${date}::date`);
  return rows[0] ? toYear(rows[0]) : null;
}

export async function insertYear(
  tx: Tx,
  row: { id: string; startsOn: string; endsOn: string; currency: string; method: AccountingMethod },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.accounting_fiscal_years (id, club_id, starts_on, ends_on, currency, method)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.startsOn}::date, ${row.endsOn}::date,
      ${row.currency}, ${row.method})`);
}

export async function updateYear(
  tx: Tx,
  id: string,
  patch: { currency?: string; method?: AccountingMethod },
): Promise<void> {
  const sets = [];
  if (patch.currency !== undefined) sets.push(sql`currency = ${patch.currency}`);
  if (patch.method !== undefined) sets.push(sql`method = ${patch.method}`);
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.accounting_fiscal_years SET ${sql.join(sets, sql`, `)}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

export async function setLockedThrough(tx: Tx, id: string, through: string | null): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_fiscal_years SET locked_through = ${through}::date
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

export async function setYearStatus(
  tx: Tx,
  id: string,
  status: FiscalYearStatus,
  by: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_fiscal_years
    SET status = ${status},
      closed_at = CASE WHEN ${status} = 'open' THEN NULL ELSE coalesce(closed_at, now()) END,
      closed_by_person_id = CASE WHEN ${status} = 'open' THEN NULL ELSE coalesce(closed_by_person_id, ${by}::uuid) END
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

/** Drafts of a year dated on or before a date (all of them without one). */
export async function draftsOfYear(tx: Tx, yearId: string, through?: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.accounting_vouchers
    WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id() AND status = 'draft'
      ${through ? sql`AND date <= ${through}::date` : sql``}`);
  return rows[0]?.n ?? 0;
}

/**
 * The closing balance of every account with movements in a year: its
 * opening balance plus its posted lines (a sum over the year's vouchers).
 */
export async function yearBalances(
  tx: Tx,
  yearId: string,
): Promise<{ accountId: string; kind: AccountKind; amountMinor: number }[]> {
  const { rows } = await tx.execute<{ account_id: string; kind: AccountKind; amount: string }>(sql`
    SELECT b.account_id, a.kind, sum(b.amount)::text AS amount
    FROM (
      SELECT o.account_id, o.amount_minor AS amount FROM public.accounting_opening_balances o
      WHERE o.fiscal_year_id = ${yearId}::uuid AND o.club_id = app.current_club_id()
      UNION ALL
      SELECT l.account_id, l.amount_minor FROM public.accounting_vouchers v
      JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
      WHERE v.fiscal_year_id = ${yearId}::uuid AND v.club_id = app.current_club_id()
        AND v.status = 'posted'
    ) b
    JOIN public.accounting_accounts a ON a.id = b.account_id
    GROUP BY b.account_id, a.kind
    HAVING sum(b.amount) <> 0`);
  return rows.map((r) => ({
    accountId: r.account_id,
    kind: r.kind,
    amountMinor: Number(r.amount),
  }));
}

/**
 * Replaces a year's opening balances (the year-end closing writes them;
 * reopening clears them). An account kept in another currency keeps its
 * foreign balance beside the book amount.
 */
export async function replaceOpeningBalances(
  tx: Tx,
  yearId: string,
  rows: readonly {
    accountId: string;
    amountMinor: number;
    originalAmountMinor?: number | null;
    originalCurrency?: string | null;
  }[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.accounting_opening_balances
    WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()`);
  if (rows.length === 0) return;
  const originals = rows.map((r) =>
    r.originalCurrency ? String(r.originalAmountMinor ?? 0) : null,
  );
  await tx.execute(sql`
    INSERT INTO public.accounting_opening_balances
      (club_id, fiscal_year_id, account_id, amount_minor, original_amount_minor, original_currency)
    SELECT app.current_club_id(), ${yearId}::uuid, account_id, amount, original, currency
    FROM unnest(${uuidArray(rows.map((r) => r.accountId))}::uuid[],
      ${`{${rows.map((r) => r.amountMinor).join(",")}}`}::bigint[],
      ${textArray(originals)}::bigint[],
      ${textArray(rows.map((r) => r.originalCurrency ?? null))}::text[])
      AS t (account_id, amount, original, currency)`);
}

export const REVALUATION_SOURCE = "accounting.revaluation";

export interface CurrencyAccount {
  accountId: string;
  number: string;
  currency: string;
  /** Book currency, debit positive: the opening balance and the lines through the date. */
  bookMinor: number;
  /** The account's currency: the opening's foreign balance and the lines' original amounts. */
  foreignMinor: number;
  /** An opening balance without its foreign amount (kept before foreign openings existed). */
  openingUnknown: boolean;
}

/**
 * The accounts kept in another currency and their balances through a date,
 * starting from those accounts (few) and their lines (by account). The
 * revaluations' own lines move only the book amount.
 */
export async function currencyAccounts(
  tx: Tx,
  yearId: string,
  through: string,
): Promise<CurrencyAccount[]> {
  const { rows } = await tx.execute<{
    id: string;
    number: string;
    currency: string;
    book: string;
    foreign: string;
    opening_unknown: boolean;
  }>(sql`
    SELECT a.id, a.number, a.currency,
      (coalesce(o.amount_minor, 0) + coalesce(l.book, 0))::text AS book,
      (coalesce(o.original_amount_minor, 0) + coalesce(l.foreign, 0))::text AS foreign,
      (coalesce(o.amount_minor, 0) <> 0 AND o.original_amount_minor IS NULL) AS opening_unknown
    FROM public.accounting_accounts a
    LEFT JOIN public.accounting_opening_balances o
      ON o.account_id = a.id AND o.fiscal_year_id = ${yearId}::uuid
    LEFT JOIN LATERAL (
      SELECT sum(x.amount_minor) AS book,
        sum(x.original_amount_minor) FILTER (WHERE x.original_currency = a.currency) AS foreign
      FROM public.accounting_voucher_lines x
      JOIN public.accounting_vouchers v ON v.id = x.voucher_id
      WHERE x.account_id = a.id AND v.fiscal_year_id = ${yearId}::uuid
        AND v.status = 'posted' AND v.date <= ${through}::date
    ) l ON true
    WHERE a.club_id = app.current_club_id() AND a.currency IS NOT NULL
    ORDER BY a.number`);
  return rows.map((r) => ({
    accountId: r.id,
    number: r.number,
    currency: r.currency,
    bookMinor: Number(r.book),
    foreignMinor: Number(r.foreign),
    openingUnknown: r.opening_unknown,
  }));
}

/** A revaluation (draft or posted, not reversed) of the year dated on or after a date. */
export async function revaluationFrom(tx: Tx, yearId: string, from: string): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.accounting_vouchers v
      WHERE v.fiscal_year_id = ${yearId}::uuid AND v.club_id = app.current_club_id()
        AND v.source = ${REVALUATION_SOURCE} AND v.date >= ${from}::date
        AND NOT EXISTS (SELECT 1 FROM public.accounting_vouchers r
          WHERE r.reverses_voucher_id = v.id)) AS found`);
  return rows[0]?.found ?? false;
}

/** The year's closing voucher that stands (posted, not reversed), if any. */
export async function closingVoucher(tx: Tx, yearId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT v.id FROM public.accounting_vouchers v
    WHERE v.fiscal_year_id = ${yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.status = 'posted' AND v.source = 'accounting.closing'
      AND NOT EXISTS (SELECT 1 FROM public.accounting_vouchers r WHERE r.reverses_voucher_id = v.id)
    ORDER BY v.id DESC LIMIT 1`);
  return rows[0]?.id ?? null;
}

/** Whether a year's accounts are adopted (a current, not superseded, adoption). */
export async function isAdopted(tx: Tx, yearId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ adopted: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.accounting_year_adoptions
      WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()
        AND superseded_at IS NULL) AS adopted`);
  return rows[0]?.adopted ?? false;
}

// --- Accounts ------------------------------------------------------------------------

export interface AccountRow {
  id: string;
  number: string;
  name: string;
  kind: AccountKind;
  vatCode: string | null;
  sruCode: string | null;
  currency: string | null;
  active: boolean;
  used: boolean;
}

type RawAccount = {
  id: string;
  number: string;
  name: string;
  kind: AccountKind;
  vat_code: string | null;
  sru_code: string | null;
  currency: string | null;
  active: boolean;
  used: boolean;
};

const toAccount = (r: RawAccount): AccountRow => ({
  id: r.id,
  number: r.number,
  name: r.name,
  kind: r.kind,
  vatCode: r.vat_code,
  sruCode: r.sru_code,
  currency: r.currency,
  active: r.active,
  used: r.used,
});

const accountColumns = sql`
  a.id, a.number, a.name, a.kind, a.vat_code, a.sru_code, a.currency, a.active,
  (EXISTS (SELECT 1 FROM public.accounting_voucher_lines l WHERE l.account_id = a.id)
   OR EXISTS (SELECT 1 FROM public.accounting_opening_balances b WHERE b.account_id = a.id)) AS used`;

/** The chart in number order (numbers compare as text of equal length first). */
export async function accounts(
  tx: Tx,
  page: { cursor: string | null; limit: number; active?: boolean | undefined; search?: string },
): Promise<AccountRow[]> {
  const { rows } = await tx.execute<RawAccount>(sql`
    SELECT ${accountColumns} FROM public.accounting_accounts a
    WHERE a.club_id = app.current_club_id()
      ${page.active === undefined ? sql`` : sql`AND a.active = ${page.active}`}
      ${
        page.search
          ? sql`AND (starts_with(a.number, ${page.search})
                OR position(lower(${page.search}) IN lower(a.name)) > 0)`
          : sql``
      }
      ${
        page.cursor
          ? sql`AND a.number > (SELECT c.number FROM public.accounting_accounts c
                                WHERE c.id = ${page.cursor}::uuid AND c.club_id = app.current_club_id())`
          : sql``
      }
    ORDER BY a.number LIMIT ${page.limit}`);
  return rows.map(toAccount);
}

export async function account(tx: Tx, id: string): Promise<AccountRow | null> {
  const { rows } = await tx.execute<RawAccount>(sql`
    SELECT ${accountColumns} FROM public.accounting_accounts a
    WHERE a.id = ${id}::uuid AND a.club_id = app.current_club_id()`);
  return rows[0] ? toAccount(rows[0]) : null;
}

/** Accounts by ID (lines being saved) or by number (posting rules). */
export async function accountsByIds(
  tx: Tx,
  ids: readonly string[],
): Promise<
  Map<
    string,
    { id: string; number: string; name: string; active: boolean; currency: string | null }
  >
> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.execute<{
    id: string;
    number: string;
    name: string;
    active: boolean;
    currency: string | null;
  }>(
    sql`
      SELECT id, number, name, active, currency FROM public.accounting_accounts
      WHERE club_id = app.current_club_id() AND id = ANY (${uuidArray(ids)}::uuid[])`,
  );
  return new Map(rows.map((r) => [r.id, r]));
}

export async function accountsByNumbers(
  tx: Tx,
  numbers: readonly string[],
): Promise<Map<string, { id: string; number: string; active: boolean }>> {
  if (numbers.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; number: string; active: boolean }>(sql`
    SELECT id, number, active FROM public.accounting_accounts
    WHERE club_id = app.current_club_id() AND number = ANY (${textArray(numbers)}::text[])`);
  return new Map(rows.map((r) => [r.number, r]));
}

export async function insertAccounts(
  tx: Tx,
  rows: readonly {
    id: string;
    number: string;
    name: string;
    kind: AccountKind;
    vatCode: string | null;
    sruCode: string | null;
    currency: string | null;
  }[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.accounting_accounts (id, club_id, number, name, kind, vat_code, sru_code, currency)
    SELECT id, app.current_club_id(), number, name, kind, vat_code, sru_code, currency
    FROM unnest(${uuidArray(rows.map((r) => r.id))}::uuid[], ${textArray(rows.map((r) => r.number))}::text[],
      ${textArray(rows.map((r) => r.name))}::text[], ${textArray(rows.map((r) => r.kind))}::text[],
      ${textArray(rows.map((r) => r.vatCode))}::text[], ${textArray(rows.map((r) => r.sruCode))}::text[],
      ${textArray(rows.map((r) => r.currency))}::text[])
      AS t (id, number, name, kind, vat_code, sru_code, currency)`);
}

export async function updateAccount(
  tx: Tx,
  id: string,
  patch: {
    name?: string;
    kind?: AccountKind;
    vatCode?: string | null;
    sruCode?: string | null;
    currency?: string | null;
    active?: boolean;
  },
): Promise<void> {
  const sets = [];
  if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
  if (patch.kind !== undefined) sets.push(sql`kind = ${patch.kind}`);
  if (patch.vatCode !== undefined) sets.push(sql`vat_code = ${patch.vatCode}`);
  if (patch.sruCode !== undefined) sets.push(sql`sru_code = ${patch.sruCode}`);
  if (patch.currency !== undefined) sets.push(sql`currency = ${patch.currency}`);
  if (patch.active !== undefined) sets.push(sql`active = ${patch.active}`);
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.accounting_accounts SET ${sql.join(sets, sql`, `)}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

export async function deleteAccount(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.accounting_accounts WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

// --- Dimensions (objects) -------------------------------------------------------------

export async function objectsByIds(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, { id: string; dimension: "cost_centre" | "project" }>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; dimension: "cost_centre" | "project" }>(sql`
    SELECT id, dimension FROM public.accounting_objects
    WHERE club_id = app.current_club_id() AND id = ANY (${uuidArray(ids)}::uuid[])`);
  return new Map(rows.map((r) => [r.id, r]));
}

export type ObjectRow = {
  id: string;
  dimension: AccountingDimension;
  code: string;
  name: string;
  groupId: string | null;
  eventId: string | null;
  /** The cost centre above it (a group's: its parent group's, P3.20). */
  parentId: string | null;
  active: boolean;
};

const objectColumns = sql`id, dimension, code, name, group_id AS "groupId", event_id AS "eventId",
  parent_id AS "parentId", active`;

export async function objects(tx: Tx): Promise<ObjectRow[]> {
  const { rows } = await tx.execute<ObjectRow>(sql`
    SELECT ${objectColumns} FROM public.accounting_objects
    WHERE club_id = app.current_club_id() ORDER BY dimension, code`);
  return rows;
}

/** `objects` of a club that keeps its books here, null in one that does not; one statement. */
export async function objectsOfBooks(tx: Tx): Promise<ObjectRow[] | null> {
  const { rows } = await tx.execute<ObjectRow | { id: null }>(sql`
    SELECT o.id, o.dimension, o.code, o.name, o.group_id AS "groupId", o.event_id AS "eventId",
      o.parent_id AS "parentId", o.active
    FROM public.accounting_settings s
    LEFT JOIN public.accounting_objects o ON o.club_id = s.club_id
    WHERE s.club_id = app.current_club_id() ORDER BY o.dimension, o.code`);
  return rows.length === 0 ? null : rows.filter((r): r is ObjectRow => r.id !== null);
}

export async function object(tx: Tx, id: string): Promise<ObjectRow | null> {
  const { rows } = await tx.execute<ObjectRow>(sql`
    SELECT ${objectColumns} FROM public.accounting_objects
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ?? null;
}

export async function insertObject(
  tx: Tx,
  row: Omit<ObjectRow, "active" | "parentId">,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.accounting_objects (id, club_id, dimension, code, name, group_id, event_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.dimension}, ${row.code}, ${row.name},
      ${row.groupId}::uuid, ${row.eventId}::uuid)`);
}

export async function objectOfGroup(tx: Tx, groupId: string): Promise<ObjectRow | null> {
  const { rows } = await tx.execute<ObjectRow>(sql`
    SELECT ${objectColumns} FROM public.accounting_objects
    WHERE group_id = ${groupId}::uuid AND club_id = app.current_club_id()`);
  return rows[0] ?? null;
}

/** The groups and those above them, with whether each has a cost centre (at most five levels). */
export async function groupsUpwards(
  tx: Tx,
  groupIds: readonly string[],
): Promise<{ id: string; kind: string; hasCentre: boolean }[]> {
  const { rows } = await tx.execute<{ id: string; kind: string; hasCentre: boolean }>(sql`
    WITH RECURSIVE up AS (
      SELECT g.id, g.parent_group_id, g.kind FROM public.groups g
      WHERE g.id = ANY (${uuidArray(groupIds)}::uuid[]) AND g.club_id = app.current_club_id()
      UNION
      SELECT g.id, g.parent_group_id, g.kind FROM public.groups g JOIN up ON up.parent_group_id = g.id
      WHERE g.club_id = app.current_club_id())
    SELECT up.id, up.kind, EXISTS (
      SELECT 1 FROM public.accounting_objects o
      WHERE o.group_id = up.id AND o.dimension = 'cost_centre') AS "hasCentre"
    FROM up`);
  return rows;
}

/**
 * Groups' cost centres, named after the groups, with codes from the groups'
 * ids (G and the last 12 hex digits, unique in practice); a clash with
 * another object's code leaves the group without one. Group → cost centre.
 */
export async function insertGroupCostCentres(
  tx: Tx,
  centres: readonly { id: string; groupId: string }[],
): Promise<Map<string, string>> {
  if (centres.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; group_id: string }>(sql`
    INSERT INTO public.accounting_objects (id, club_id, dimension, code, name, group_id, parent_id)
    SELECT c.id, g.club_id, 'cost_centre',
      'G' || right(replace(g.id::text, '-', ''), 12), left(g.name, 100), g.id,
      (SELECT p.id FROM public.accounting_objects p
       WHERE p.group_id = g.parent_group_id AND p.dimension = 'cost_centre')
    FROM unnest(${uuidArray(centres.map((c) => c.id))}::uuid[],
      ${uuidArray(centres.map((c) => c.groupId))}::uuid[]) AS c (id, group_id)
    JOIN public.groups g ON g.id = c.group_id AND g.club_id = app.current_club_id()
    ON CONFLICT DO NOTHING
    RETURNING id, group_id`);
  return new Map(rows.map((r) => [r.group_id, r.id]));
}

/**
 * Hangs new cost centres in the tree (ADR 0069 decision 7): under their
 * parent groups' cost centres, and those of their child groups under them.
 */
export async function linkGroupCostCentres(tx: Tx, ids: readonly string[]): Promise<void> {
  const created = sql`${uuidArray(ids)}::uuid[]`;
  await tx.execute(sql`
    UPDATE public.accounting_objects c SET parent_id = p.id
    FROM public.groups g JOIN public.accounting_objects p
      ON p.group_id = g.parent_group_id AND p.dimension = 'cost_centre'
    WHERE c.club_id = app.current_club_id() AND c.dimension = 'cost_centre' AND c.parent_id IS NULL
      AND c.group_id = g.id AND g.club_id = c.club_id
      AND (c.id = ANY (${created}) OR p.id = ANY (${created}))`);
}

export async function updateObject(
  tx: Tx,
  id: string,
  patch: { code?: string; name?: string; active?: boolean },
): Promise<void> {
  const sets = [];
  if (patch.code !== undefined) sets.push(sql`code = ${patch.code}`);
  if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
  if (patch.active !== undefined) sets.push(sql`active = ${patch.active}`);
  if (sets.length === 0) return;
  await tx.execute(sql`
    UPDATE public.accounting_objects SET ${sql.join(sets, sql`, `)}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

// --- Series --------------------------------------------------------------------------

export interface SeriesRow {
  id: string;
  fiscalYearId: string;
  code: string;
  name: string;
  nextNumber: number;
}

type RawSeries = {
  id: string;
  fiscal_year_id: string;
  code: string;
  name: string;
  next_number: number;
};
const toSeries = (r: RawSeries): SeriesRow => ({
  id: r.id,
  fiscalYearId: r.fiscal_year_id,
  code: r.code,
  name: r.name,
  nextNumber: r.next_number,
});

export async function seriesOfYear(tx: Tx, fiscalYearId: string): Promise<SeriesRow[]> {
  const { rows } = await tx.execute<RawSeries>(sql`
    SELECT id, fiscal_year_id, code, name, next_number FROM public.accounting_series
    WHERE fiscal_year_id = ${fiscalYearId}::uuid AND club_id = app.current_club_id()
    ORDER BY code`);
  return rows.map(toSeries);
}

/**
 * A series; `forUpdate` locks it for taking a number. FOR NO KEY UPDATE, not
 * FOR UPDATE: a transaction that inserted a voucher already holds a KEY
 * SHARE lock on its series (the foreign key), and two of them upgrading to
 * FOR UPDATE deadlock (P3.16, concurrent postings). NO KEY UPDATE locks still
 * exclude each other, so the numbers stay gapless and in posting order.
 */
export async function series(tx: Tx, id: string, forUpdate = false): Promise<SeriesRow | null> {
  const { rows } = await tx.execute<RawSeries>(sql`
    SELECT id, fiscal_year_id, code, name, next_number FROM public.accounting_series
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()
    ${forUpdate ? sql`FOR NO KEY UPDATE` : sql``}`);
  return rows[0] ? toSeries(rows[0]) : null;
}

export async function seriesByCode(
  tx: Tx,
  fiscalYearId: string,
  code: string,
): Promise<SeriesRow | null> {
  const { rows } = await tx.execute<RawSeries>(sql`
    SELECT id, fiscal_year_id, code, name, next_number FROM public.accounting_series
    WHERE fiscal_year_id = ${fiscalYearId}::uuid AND code = ${code}
      AND club_id = app.current_club_id()`);
  return rows[0] ? toSeries(rows[0]) : null;
}

export async function insertSeries(
  tx: Tx,
  rows: readonly { id: string; fiscalYearId: string; code: string; name: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.accounting_series (id, club_id, fiscal_year_id, code, name)
    SELECT id, app.current_club_id(), fiscal_year_id, code, name
    FROM unnest(${uuidArray(rows.map((r) => r.id))}::uuid[],
      ${`{${rows.map((r) => r.fiscalYearId).join(",")}}`}::uuid[],
      ${textArray(rows.map((r) => r.code))}::text[], ${textArray(rows.map((r) => r.name))}::text[])
      AS t (id, fiscal_year_id, code, name)`);
}

export async function renameSeries(tx: Tx, id: string, name: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_series SET name = ${name}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id()`);
}

/** Takes the series' next number (the caller holds the series row lock). */
export async function takeNumber(tx: Tx, seriesId: string): Promise<number> {
  const { rows } = await tx.execute<{ number: number }>(sql`
    UPDATE public.accounting_series SET next_number = next_number + 1
    WHERE id = ${seriesId}::uuid AND club_id = app.current_club_id()
    RETURNING next_number - 1 AS number`);
  const r = rows[0];
  if (!r) throw new Error("series vanished under its lock");
  return r.number;
}

// --- Vouchers ------------------------------------------------------------------------

export interface VoucherSummaryRow {
  id: string;
  fiscalYearId: string;
  seriesId: string;
  seriesCode: string;
  number: number | null;
  date: string;
  text: string;
  status: VoucherStatus;
  totalMinor: number;
  attachments: number;
}

export interface VoucherRow extends VoucherSummaryRow {
  counterpartPersonId: string | null;
  counterpartName: string | null;
  source: string | null;
  sourceId: string | null;
  reversesVoucherId: string | null;
  reversedByVoucherId: string | null;
  registeredByPersonId: string | null;
  registeredAt: Date;
  postedByPersonId: string | null;
  postedAt: Date | null;
}

export interface LineRow {
  id: string;
  position: number;
  accountId: string;
  accountNumber: string;
  accountName: string;
  amountMinor: number;
  originalAmountMinor: number | null;
  originalCurrency: string | null;
  rate: string | null;
  rateDate: string | null;
  rateSource: "riksbank" | "manual" | null;
  vatCode: string | null;
  costCentreId: string | null;
  projectId: string | null;
  text: string | null;
}

type RawSummary = {
  id: string;
  fiscal_year_id: string;
  series_id: string;
  series_code: string;
  number: number | null;
  date: Date | string;
  text: string;
  status: VoucherStatus;
  total_minor: string | number;
  attachments: number;
};

const toSummary = (r: RawSummary): VoucherSummaryRow => ({
  id: r.id,
  fiscalYearId: r.fiscal_year_id,
  seriesId: r.series_id,
  seriesCode: r.series_code,
  number: r.number,
  date: iso(r.date),
  text: r.text,
  status: r.status,
  totalMinor: Number(r.total_minor),
  attachments: Number(r.attachments),
});

const summaryColumns = sql`
  v.id, v.fiscal_year_id, v.series_id, s.code AS series_code, v.number, v.date, v.text, v.status,
  (SELECT coalesce(sum(l.amount_minor), 0) FROM public.accounting_voucher_lines l
   WHERE l.voucher_id = v.id AND l.amount_minor > 0) AS total_minor,
  (SELECT count(*)::int FROM public.accounting_voucher_attachments x WHERE x.voucher_id = v.id)
    AS attachments`;

/** A year's vouchers, newest first (by date, then registration). */
export async function vouchers(
  tx: Tx,
  query: {
    fiscalYearId: string;
    status?: VoucherStatus | undefined;
    seriesId?: string | undefined;
    cursor: string | null;
    limit: number;
  },
): Promise<VoucherSummaryRow[]> {
  const { rows } = await tx.execute<RawSummary>(sql`
    SELECT ${summaryColumns}
    FROM public.accounting_vouchers v JOIN public.accounting_series s ON s.id = v.series_id
    WHERE v.fiscal_year_id = ${query.fiscalYearId}::uuid AND v.club_id = app.current_club_id()
      ${query.status ? sql`AND v.status = ${query.status}` : sql``}
      ${query.seriesId ? sql`AND v.series_id = ${query.seriesId}::uuid` : sql``}
      ${
        query.cursor
          ? sql`AND (v.date, v.id) < (SELECT c.date, c.id FROM public.accounting_vouchers c
                                      WHERE c.id = ${query.cursor}::uuid
                                        AND c.club_id = app.current_club_id())`
          : sql``
      }
    ORDER BY v.date DESC, v.id DESC LIMIT ${query.limit}`);
  return rows.map(toSummary);
}

export async function voucher(tx: Tx, id: string, forUpdate = false): Promise<VoucherRow | null> {
  const { rows } = await tx.execute<
    RawSummary & {
      counterpart_person_id: string | null;
      counterpart_name: string | null;
      source: string | null;
      source_id: string | null;
      reverses_voucher_id: string | null;
      reversed_by: string | null;
      registered_by_person_id: string | null;
      created_at: Date | string;
      posted_by_person_id: string | null;
      posted_at: Date | string | null;
    }
  >(sql`
    SELECT ${summaryColumns}, v.counterpart_person_id, v.counterpart_name, v.source, v.source_id,
      v.reverses_voucher_id,
      (SELECT r.id FROM public.accounting_vouchers r WHERE r.reverses_voucher_id = v.id
       ORDER BY r.id LIMIT 1) AS reversed_by,
      v.registered_by_person_id, v.created_at, v.posted_by_person_id, v.posted_at
    FROM public.accounting_vouchers v JOIN public.accounting_series s ON s.id = v.series_id
    WHERE v.id = ${id}::uuid AND v.club_id = app.current_club_id()
    ${forUpdate ? sql`FOR UPDATE OF v` : sql``}`);
  const r = rows[0];
  return r
    ? {
        ...toSummary(r),
        counterpartPersonId: r.counterpart_person_id,
        counterpartName: r.counterpart_name,
        source: r.source,
        sourceId: r.source_id,
        reversesVoucherId: r.reverses_voucher_id,
        reversedByVoucherId: r.reversed_by,
        registeredByPersonId: r.registered_by_person_id,
        registeredAt: new Date(r.created_at),
        postedByPersonId: r.posted_by_person_id,
        postedAt: time(r.posted_at),
      }
    : null;
}

export async function voucherBySource(
  tx: Tx,
  source: string,
  sourceId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.accounting_vouchers
    WHERE club_id = app.current_club_id() AND source = ${source} AND source_id = ${sourceId}::uuid`);
  return rows[0]?.id ?? null;
}

export async function lines(tx: Tx, voucherId: string): Promise<LineRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    position: number;
    account_id: string;
    account_number: string;
    account_name: string;
    amount_minor: string | number;
    original_amount_minor: string | number | null;
    original_currency: string | null;
    rate: string | null;
    rate_date: Date | string | null;
    rate_source: "riksbank" | "manual" | null;
    vat_code: string | null;
    cost_centre_id: string | null;
    project_id: string | null;
    text: string | null;
  }>(sql`
    SELECT l.id, l.position, l.account_id, a.number AS account_number, a.name AS account_name,
      l.amount_minor, l.original_amount_minor, l.original_currency, l.rate::text AS rate, l.rate_date,
      l.rate_source, l.vat_code, l.cost_centre_id, l.project_id, l.text
    FROM public.accounting_voucher_lines l JOIN public.accounting_accounts a ON a.id = l.account_id
    WHERE l.voucher_id = ${voucherId}::uuid AND l.club_id = app.current_club_id()
    ORDER BY l.position`);
  return rows.map((r) => ({
    id: r.id,
    position: r.position,
    accountId: r.account_id,
    accountNumber: r.account_number,
    accountName: r.account_name,
    amountMinor: Number(r.amount_minor),
    originalAmountMinor: r.original_amount_minor === null ? null : Number(r.original_amount_minor),
    originalCurrency: r.original_currency,
    rate: r.rate === null ? null : trimRate(r.rate),
    rateDate: r.rate_date === null ? null : iso(r.rate_date),
    rateSource: r.rate_source,
    vatCode: r.vat_code,
    costCentreId: r.cost_centre_id,
    projectId: r.project_id,
    text: r.text,
  }));
}

/** "10.9876000000" → "10.9876". */
const trimRate = (rate: string): string =>
  rate.includes(".") ? rate.replace(/0+$/, "").replace(/\.$/, "") : rate;

export async function attachments(
  tx: Tx,
  voucherId: string,
): Promise<{ documentId: string; name: string }[]> {
  const { rows } = await tx.execute<{ document_id: string; name: string }>(sql`
    SELECT x.document_id, d.name FROM public.accounting_voucher_attachments x
    JOIN public.documents d ON d.id = x.document_id
    WHERE x.voucher_id = ${voucherId}::uuid AND x.club_id = app.current_club_id()
    ORDER BY x.created_at, x.id`);
  return rows.map((r) => ({ documentId: r.document_id, name: r.name }));
}

export interface NewVoucher {
  id: string;
  fiscalYearId: string;
  seriesId: string;
  date: string;
  text: string;
  counterpartPersonId: string | null;
  counterpartName: string | null;
  source: string | null;
  sourceId: string | null;
  reversesVoucherId: string | null;
  by: string | null;
}

export async function insertVoucher(tx: Tx, v: NewVoucher): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.accounting_vouchers
      (id, club_id, fiscal_year_id, series_id, date, text, counterpart_person_id, counterpart_name,
       source, source_id, reverses_voucher_id, registered_by_person_id)
    VALUES (${v.id}::uuid, app.current_club_id(), ${v.fiscalYearId}::uuid, ${v.seriesId}::uuid,
      ${v.date}::date, ${v.text}, ${v.counterpartPersonId}::uuid, ${v.counterpartName},
      ${v.source}, ${v.sourceId}::uuid, ${v.reversesVoucherId}::uuid, ${v.by}::uuid)`);
}

export async function updateDraft(
  tx: Tx,
  id: string,
  v: Pick<
    NewVoucher,
    "fiscalYearId" | "seriesId" | "date" | "text" | "counterpartPersonId" | "counterpartName"
  >,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_vouchers SET fiscal_year_id = ${v.fiscalYearId}::uuid,
      series_id = ${v.seriesId}::uuid, date = ${v.date}::date, text = ${v.text},
      counterpart_person_id = ${v.counterpartPersonId}::uuid, counterpart_name = ${v.counterpartName}
    WHERE id = ${id}::uuid AND club_id = app.current_club_id() AND status = 'draft'`);
}

export interface NewLine {
  accountId: string;
  amountMinor: number;
  originalAmountMinor: number | null;
  originalCurrency: string | null;
  rate: string | null;
  rateDate: string | null;
  rateSource: "riksbank" | "manual" | null;
  vatCode: string | null;
  costCentreId: string | null;
  projectId: string | null;
  text: string | null;
}

/** Replaces a draft's lines (one statement each way; positions in the given order). */
export async function replaceLines(
  tx: Tx,
  voucherId: string,
  lines: readonly NewLine[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.accounting_voucher_lines
    WHERE voucher_id = ${voucherId}::uuid AND club_id = app.current_club_id()`);
  await insertLines(tx, voucherId, lines);
}

/** The lines of a voucher that has none yet. */
export async function insertLines(
  tx: Tx,
  voucherId: string,
  lines: readonly NewLine[],
): Promise<void> {
  if (lines.length === 0) return;
  const col = <K extends keyof NewLine>(k: K) => lines.map((l) => l[k]);
  const nums = (values: readonly (number | null)[]) =>
    `{${values.map((v) => (v === null ? "NULL" : String(v))).join(",")}}`;
  await tx.execute(sql`
    INSERT INTO public.accounting_voucher_lines
      (club_id, voucher_id, position, account_id, amount_minor, original_amount_minor,
       original_currency, rate, rate_date, rate_source, vat_code, cost_centre_id, project_id, text)
    SELECT app.current_club_id(), ${voucherId}::uuid, t.ord::int, t.account_id, t.amount_minor,
      t.original_amount_minor, t.original_currency, t.rate, t.rate_date, t.rate_source, t.vat_code,
      t.cost_centre_id, t.project_id, t.text
    FROM unnest(
      ${`{${col("accountId").join(",")}}`}::uuid[],
      ${nums(col("amountMinor"))}::bigint[],
      ${nums(col("originalAmountMinor"))}::bigint[],
      ${textArray(col("originalCurrency"))}::text[],
      ${textArray(col("rate"))}::numeric[],
      ${textArray(col("rateDate"))}::date[],
      ${textArray(col("rateSource"))}::text[],
      ${textArray(col("vatCode"))}::text[],
      ${textArray(col("costCentreId"))}::uuid[],
      ${textArray(col("projectId"))}::uuid[],
      ${textArray(col("text"))}::text[]
    ) WITH ORDINALITY AS t (account_id, amount_minor, original_amount_minor, original_currency,
      rate, rate_date, rate_source, vat_code, cost_centre_id, project_id, text, ord)`);
}

export async function markPosted(
  tx: Tx,
  id: string,
  number: number,
  by: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_vouchers
    SET status = 'posted', number = ${number}, posted_at = now(), posted_by_person_id = ${by}::uuid
    WHERE id = ${id}::uuid AND club_id = app.current_club_id() AND status = 'draft'`);
}

export async function deleteDraft(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.accounting_vouchers
    WHERE id = ${id}::uuid AND club_id = app.current_club_id() AND status = 'draft'`);
}

/** A club document that is not deleted (attaching a receipt). */
export async function documentExists(tx: Tx, documentId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT true AS ok FROM public.documents
    WHERE id = ${documentId}::uuid AND club_id = app.current_club_id() AND deleted_at IS NULL`);
  return rows.length > 0;
}

export async function attach(
  tx: Tx,
  voucherId: string,
  documentId: string,
  by: string | null,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.accounting_voucher_attachments (club_id, voucher_id, document_id, added_by_person_id)
    VALUES (app.current_club_id(), ${voucherId}::uuid, ${documentId}::uuid, ${by}::uuid)
    ON CONFLICT (voucher_id, document_id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

export async function detach(tx: Tx, voucherId: string, documentId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.accounting_voucher_attachments
    WHERE voucher_id = ${voucherId}::uuid AND document_id = ${documentId}::uuid
      AND club_id = app.current_club_id()
    RETURNING id`);
  return rows.length > 0;
}

/** Whether the posting rules or an opening balance keep an account. */
export async function accountReferenced(tx: Tx, accountId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ used: boolean }>(sql`
    SELECT (EXISTS (SELECT 1 FROM public.accounting_voucher_lines WHERE account_id = ${accountId}::uuid)
      OR EXISTS (SELECT 1 FROM public.accounting_opening_balances WHERE account_id = ${accountId}::uuid))
      AS used`);
  return rows[0]?.used ?? false;
}

/** Marks a year's current adoption as superseded (the year is reopened). */
export async function supersedeAdoption(tx: Tx, yearId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_year_adoptions SET superseded_at = now()
    WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()
      AND superseded_at IS NULL`);
}

// --- P3.10: budgets -----------------------------------------------------------------------

/** The income and cost accounts by number, without the closing's result account. */
export async function resultAccounts(
  tx: Tx,
  transfer: string | null,
): Promise<
  { id: string; number: string; name: string; kind: "income" | "cost"; active: boolean }[]
> {
  const { rows } = await tx.execute<{
    id: string;
    number: string;
    name: string;
    kind: "income" | "cost";
    active: boolean;
  }>(sql`
    SELECT a.id, a.number, a.name, a.active,
      CASE a.kind WHEN 'income' THEN 'income' ELSE 'cost' END AS kind
    FROM public.accounting_accounts a
    WHERE a.club_id = app.current_club_id() AND a.kind IN ('income', 'expense')
      AND a.number IS DISTINCT FROM ${transfer}
    ORDER BY a.number`);
  return rows;
}

/** Group → its cost centre (accounting_objects_group_unique). */
export async function centresOfGroups(
  tx: Tx,
  groupIds: readonly string[],
): Promise<Map<string, string>> {
  if (groupIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ group_id: string; id: string }>(sql`
    SELECT o.group_id, o.id FROM public.accounting_objects o
    WHERE o.group_id = ANY (${`{${groupIds.join(",")}}`}::uuid[])
      AND o.club_id = app.current_club_id() AND o.dimension = 'cost_centre'`);
  return new Map(rows.map((r) => [r.group_id, r.id]));
}

export interface CostCentreNode {
  id: string;
  parentId: string | null;
  groupId: string | null;
  code: string;
  name: string;
}

/** The cost centres under the roots, themselves included (accounting_objects_parent_idx), or all. */
export async function costCentreTree(
  tx: Tx,
  roots: readonly string[] | null,
): Promise<CostCentreNode[]> {
  const { rows } = await tx.execute<{
    id: string;
    parent_id: string | null;
    group_id: string | null;
    code: string;
    name: string;
  }>(
    roots
      ? sql`
        WITH RECURSIVE tree AS (
          SELECT unnest(${`{${roots.join(",")}}`}::uuid[]) AS id
          UNION
          SELECT c.id FROM public.accounting_objects c JOIN tree ON c.parent_id = tree.id)
        SELECT o.id, o.parent_id, o.group_id, o.code, o.name
        FROM public.accounting_objects o JOIN tree ON tree.id = o.id
        WHERE o.club_id = app.current_club_id() AND o.dimension = 'cost_centre'
        ORDER BY o.code, o.id`
      : sql`
        SELECT o.id, o.parent_id, o.group_id, o.code, o.name
        FROM public.accounting_objects o
        WHERE o.club_id = app.current_club_id() AND o.dimension = 'cost_centre'
        ORDER BY o.code, o.id`,
  );
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    groupId: r.group_id,
    code: r.code,
    name: r.name,
  }));
}

// --- P3.20: money of a section or collection ----------------------------------------------

export interface GroupCentreSums {
  groupId: string;
  costCentreId: string;
  code: string;
  incomeMinor: number;
  costMinor: number;
}

/**
 * The groups' own cost centres with the year's posted income (credit
 * balance of income accounts) and costs (debit balance of expense
 * accounts), each line once. From the groups' centres
 * (accounting_objects_group_unique) to their monthly sums
 * (accounting_period_sums_cost_centre_idx, P3.10), never the vouchers.
 */
export async function groupCentreSums(
  tx: Tx,
  yearId: string,
  groupIds: readonly string[],
): Promise<GroupCentreSums[]> {
  if (groupIds.length === 0) return [];
  const { rows } = await tx.execute<{
    group_id: string;
    id: string;
    code: string;
    income: string;
    cost: string;
  }>(sql`
    SELECT o.group_id, o.id, o.code,
      coalesce(sum(s.credit_minor - s.debit_minor) FILTER (WHERE a.kind = 'income'), 0)::text AS income,
      coalesce(sum(s.debit_minor - s.credit_minor) FILTER (WHERE a.kind = 'expense'), 0)::text AS cost
    FROM public.accounting_objects o
    LEFT JOIN public.accounting_period_sums s
      ON s.cost_centre_id = o.id AND s.fiscal_year_id = ${yearId}::uuid
    LEFT JOIN public.accounting_accounts a ON a.id = s.account_id
    WHERE o.group_id = ANY (${`{${groupIds.join(",")}}`}::uuid[])
      AND o.club_id = app.current_club_id() AND o.dimension = 'cost_centre'
    GROUP BY o.group_id, o.id, o.code`);
  return rows.map((r) => ({
    groupId: r.group_id,
    costCentreId: r.id,
    code: r.code,
    incomeMinor: Number(r.income),
    costMinor: Number(r.cost),
  }));
}
