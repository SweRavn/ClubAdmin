// SPDX-License-Identifier: AGPL-3.0-only
// The books' reports (P3.5 decision 9): sums and lines of one fiscal year,
// starting from the year's vouchers (accounting_vouchers_year_status_idx)
// and their lines (by voucher), never from the club's whole books. A year
// holds at most tens of thousands of lines. Sums per account over whole
// months read the year's monthly sums instead (P3.10, ADR 0076): their cost
// follows the accounts and cost centres used, not the vouchers.
import { type SQL, sql, type Tx } from "@laganda/db";
import { type AccountKind, endOfMonth } from "@laganda/shared";

const iso = (value: Date | string): string =>
  typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);

export interface Period {
  yearId: string;
  from: string;
  to: string;
  costCentreId?: string | undefined;
  projectId?: string | undefined;
}

/** Conditions on the rows of `alias`: voucher lines (`l`) or monthly sums (`s`). */
const dimensions = (
  p: { costCentreId?: string | undefined; projectId?: string | undefined },
  alias: "l" | "s" = "l",
) => {
  const row = sql.raw(alias);
  return sql.join(
    [
      // A cost centre totals its own lines and those of the cost centres
      // below it (the group tree, ADR 0069 decision 7; by accounting_objects_parent_idx).
      p.costCentreId
        ? sql`AND ${row}.cost_centre_id IN (
            WITH RECURSIVE tree AS (
              SELECT ${p.costCentreId}::uuid AS id
              UNION
              SELECT c.id FROM public.accounting_objects c JOIN tree ON c.parent_id = tree.id)
            SELECT id FROM tree)`
        : sql``,
      p.projectId ? sql`AND ${row}.project_id = ${p.projectId}::uuid` : sql``,
    ],
    sql` `,
  );
};
const filtered = (p: { costCentreId?: string | undefined; projectId?: string | undefined }) =>
  Boolean(p.costCentreId ?? p.projectId);

/** A period of a year, with the year's bounds. */
export interface AccountPeriod {
  year: { id: string; startsOn: string; endsOn: string };
  from: string;
  to: string;
  costCentreId?: string | undefined;
  projectId?: string | undefined;
}

export interface AccountSums {
  accountId: string;
  number: string;
  name: string;
  kind: AccountKind;
  /** Before the period: the opening balance (without dimension filters) and earlier lines. */
  beforeMinor: number;
  debitMinor: number;
  creditMinor: number;
}

/** Whether the period is whole months of the year, so that its monthly sums tell it. */
export function isWholeMonths(p: AccountPeriod): boolean {
  return (
    (p.from === p.year.startsOn || p.from.endsWith("-01")) &&
    (p.to === p.year.endsOn || p.to === endOfMonth(p.to))
  );
}

/**
 * Per account: the balance before the period and the period's debits and
 * credits, from the year's monthly sums when the period is whole months,
 * else from the lines. The sums are written when a posting commits: a
 * transaction does not see its own postings in them.
 */
export async function accountSums(tx: Tx, p: AccountPeriod): Promise<AccountSums[]> {
  const opening: SQL = filtered(p)
    ? sql``
    : sql`
      UNION ALL
      SELECT o.account_id, o.amount_minor, 0::bigint, 0::bigint
      FROM public.accounting_opening_balances o
      WHERE o.fiscal_year_id = ${p.year.id}::uuid AND o.club_id = app.current_club_id()`;
  const movements: SQL = isWholeMonths(p)
    ? sql`
      SELECT s.account_id,
        CASE WHEN s.month < date_trunc('month', ${p.from}::date)
          THEN s.debit_minor - s.credit_minor ELSE 0 END AS before,
        CASE WHEN s.month >= date_trunc('month', ${p.from}::date) THEN s.debit_minor ELSE 0 END AS debit,
        CASE WHEN s.month >= date_trunc('month', ${p.from}::date) THEN s.credit_minor ELSE 0 END AS credit
      FROM public.accounting_period_sums s
      WHERE s.fiscal_year_id = ${p.year.id}::uuid AND s.club_id = app.current_club_id()
        AND s.month <= ${p.to}::date ${dimensions(p, "s")}`
    : sql`
      SELECT l.account_id,
        CASE WHEN v.date < ${p.from}::date THEN l.amount_minor ELSE 0 END AS before,
        CASE WHEN v.date >= ${p.from}::date AND l.amount_minor > 0 THEN l.amount_minor ELSE 0 END AS debit,
        CASE WHEN v.date >= ${p.from}::date AND l.amount_minor < 0 THEN -l.amount_minor ELSE 0 END AS credit
      FROM public.accounting_vouchers v
      JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
      WHERE v.fiscal_year_id = ${p.year.id}::uuid AND v.club_id = app.current_club_id()
        AND v.status = 'posted' AND v.date <= ${p.to}::date ${dimensions(p)}`;
  const { rows } = await tx.execute<{
    account_id: string;
    number: string;
    name: string;
    kind: AccountKind;
    before: string;
    debit: string;
    credit: string;
  }>(sql`
    SELECT s.account_id, a.number, a.name, a.kind, sum(s.before)::text AS before,
      sum(s.debit)::text AS debit, sum(s.credit)::text AS credit
    FROM (${movements} ${opening}) s
    JOIN public.accounting_accounts a ON a.id = s.account_id
    GROUP BY s.account_id, a.number, a.name, a.kind
    ORDER BY a.number`);
  return rows.map((r) => ({
    accountId: r.account_id,
    number: r.number,
    name: r.name,
    kind: r.kind,
    beforeMinor: Number(r.before),
    debitMinor: Number(r.debit),
    creditMinor: Number(r.credit),
  }));
}

/** Income and costs of a period per account and cost centre (P3.10). */
export interface PeriodSumRow {
  accountId: string;
  costCentreId: string | null;
  month: string;
  /** Debit minus credit. */
  amountMinor: number;
}

/**
 * The income and cost accounts' amounts per cost centre and month of whole
 * months, across fiscal years, without the closing's result account. From
 * the cost centres (accounting_period_sums_cost_centre_idx) or the club's
 * months (accounting_period_sums_month_idx).
 */
export async function periodSums(
  tx: Tx,
  p: { from: string; to: string; centreIds: readonly string[] | null; transfer: string | null },
): Promise<PeriodSumRow[]> {
  const { rows } = await tx.execute<{
    account_id: string;
    cost_centre_id: string | null;
    month: string;
    amount: string;
  }>(sql`
    SELECT s.account_id, s.cost_centre_id, s.month::text AS month,
      sum(s.debit_minor - s.credit_minor)::text AS amount
    FROM public.accounting_period_sums s
    JOIN public.accounting_accounts a ON a.id = s.account_id
    WHERE s.club_id = app.current_club_id()
      AND s.month BETWEEN ${p.from}::date AND ${p.to}::date
      ${p.centreIds ? sql`AND s.cost_centre_id = ANY (${`{${p.centreIds.join(",")}}`}::uuid[])` : sql``}
      AND a.kind IN ('income', 'expense') AND a.number IS DISTINCT FROM ${p.transfer}
    GROUP BY s.account_id, s.cost_centre_id, s.month`);
  return rows.map((r) => ({
    accountId: r.account_id,
    costCentreId: r.cost_centre_id,
    month: r.month,
    amountMinor: Number(r.amount),
  }));
}

export interface JournalVoucher {
  voucherId: string;
  series: string;
  number: number;
  date: string;
  text: string;
  registeredAt: Date;
  postedAt: Date;
  reversesVoucherId: string | null;
}

export interface JournalLine {
  voucherId: string;
  accountId: string;
  number: string;
  name: string;
  amountMinor: number;
  costCentre: string | null;
  project: string | null;
  text: string | null;
}

/** The year's posted vouchers in registration order (their IDs are UUIDv7), keyset by ID. */
export async function journal(
  tx: Tx,
  p: { yearId: string; from: string; to: string; cursor: string | null; limit: number },
): Promise<{ vouchers: JournalVoucher[]; lines: JournalLine[] }> {
  const { rows } = await tx.execute<{
    id: string;
    series: string;
    number: number;
    date: Date | string;
    text: string;
    created_at: Date | string;
    posted_at: Date | string;
    reverses_voucher_id: string | null;
  }>(sql`
    SELECT v.id, s.code AS series, v.number, v.date, v.text, v.created_at, v.posted_at,
      v.reverses_voucher_id
    FROM public.accounting_vouchers v
    JOIN public.accounting_series s ON s.id = v.series_id
    WHERE v.fiscal_year_id = ${p.yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.status = 'posted' AND v.date BETWEEN ${p.from}::date AND ${p.to}::date
      ${p.cursor ? sql`AND v.id > ${p.cursor}::uuid` : sql``}
    ORDER BY v.id
    LIMIT ${p.limit}`);
  const vouchers = rows.map((r) => ({
    voucherId: r.id,
    series: r.series,
    number: r.number,
    date: iso(r.date),
    text: r.text,
    registeredAt: new Date(r.created_at),
    postedAt: new Date(r.posted_at),
    reversesVoucherId: r.reverses_voucher_id,
  }));
  if (vouchers.length === 0) return { vouchers, lines: [] };
  const { rows: lineRows } = await tx.execute<{
    voucher_id: string;
    account_id: string;
    number: string;
    name: string;
    amount: string;
    cost_centre: string | null;
    project: string | null;
    text: string | null;
  }>(sql`
    SELECT l.voucher_id, l.account_id, a.number, a.name, l.amount_minor::text AS amount,
      cc.code AS cost_centre, pr.code AS project, l.text
    FROM public.accounting_voucher_lines l
    JOIN public.accounting_accounts a ON a.id = l.account_id
    LEFT JOIN public.accounting_objects cc ON cc.id = l.cost_centre_id
    LEFT JOIN public.accounting_objects pr ON pr.id = l.project_id
    WHERE l.voucher_id = ANY (${`{${vouchers.map((v) => v.voucherId).join(",")}}`}::uuid[])
      AND l.club_id = app.current_club_id()
    ORDER BY l.voucher_id, l.position`);
  return {
    vouchers,
    lines: lineRows.map((r) => ({
      voucherId: r.voucher_id,
      accountId: r.account_id,
      number: r.number,
      name: r.name,
      amountMinor: Number(r.amount),
      costCentre: r.cost_centre,
      project: r.project,
      text: r.text,
    })),
  };
}

export interface LedgerLine {
  lineId: string;
  voucherId: string;
  series: string;
  number: number;
  date: string;
  text: string;
  amountMinor: number;
}

/**
 * One account's lines in a period, by date, voucher and position (keyset by
 * line ID), and the balance before the page: the balance before the period
 * plus the period's lines before the cursor.
 */
export async function ledger(
  tx: Tx,
  p: Period & { accountId: string; cursor: string | null; limit: number },
): Promise<{ beforePageMinor: number; lines: LedgerLine[] }> {
  const after = p.cursor
    ? sql`AND (v.date, v.id, l.position) > (
        SELECT cv.date, cv.id, cl.position FROM public.accounting_voucher_lines cl
        JOIN public.accounting_vouchers cv ON cv.id = cl.voucher_id
        WHERE cl.id = ${p.cursor}::uuid AND cl.club_id = app.current_club_id())`
    : sql``;
  const notAfter = p.cursor
    ? sql`AND (v.date, v.id, l.position) <= (
        SELECT cv.date, cv.id, cl.position FROM public.accounting_voucher_lines cl
        JOIN public.accounting_vouchers cv ON cv.id = cl.voucher_id
        WHERE cl.id = ${p.cursor}::uuid AND cl.club_id = app.current_club_id())`
    : sql``;
  const opening = filtered(p)
    ? sql`0`
    : sql`coalesce((SELECT sum(o.amount_minor) FROM public.accounting_opening_balances o
        WHERE o.fiscal_year_id = ${p.yearId}::uuid AND o.account_id = ${p.accountId}::uuid
          AND o.club_id = app.current_club_id()), 0)`;
  const { rows: before } = await tx.execute<{ amount: string }>(sql`
    SELECT (${opening} + coalesce(sum(l.amount_minor), 0))::text AS amount
    FROM public.accounting_vouchers v
    JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
    WHERE v.fiscal_year_id = ${p.yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.status = 'posted' AND l.account_id = ${p.accountId}::uuid ${dimensions(p)}
      AND (v.date < ${p.from}::date ${p.cursor ? sql`OR (v.date <= ${p.to}::date ${notAfter})` : sql``})`);
  const { rows } = await tx.execute<{
    line_id: string;
    voucher_id: string;
    series: string;
    number: number;
    date: Date | string;
    text: string;
    line_text: string | null;
    amount: string;
  }>(sql`
    SELECT l.id AS line_id, v.id AS voucher_id, s.code AS series, v.number, v.date, v.text,
      l.text AS line_text, l.amount_minor::text AS amount
    FROM public.accounting_vouchers v
    JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
    JOIN public.accounting_series s ON s.id = v.series_id
    WHERE v.fiscal_year_id = ${p.yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.status = 'posted' AND l.account_id = ${p.accountId}::uuid ${dimensions(p)}
      AND v.date BETWEEN ${p.from}::date AND ${p.to}::date ${after}
    ORDER BY v.date, v.id, l.position
    LIMIT ${p.limit}`);
  return {
    beforePageMinor: Number(before[0]?.amount ?? 0),
    lines: rows.map((r) => ({
      lineId: r.line_id,
      voucherId: r.voucher_id,
      series: r.series,
      number: r.number,
      date: iso(r.date),
      text: r.line_text ?? r.text,
      amountMinor: Number(r.amount),
    })),
  };
}

export const VAT_SETTLEMENT_SOURCE = "accounting.vat_settlement";

export interface VatSum {
  accountId: string;
  number: string;
  vatCode: string | null;
  amountMinor: number;
}

/**
 * The period's posted lines per account and VAT code, for the VAT report:
 * lines with a code and the lines of the given VAT accounts. Settlements of
 * VAT are left out (they move the period's VAT to the settlement account).
 */
export async function vatSums(
  tx: Tx,
  p: { yearId: string; from: string; to: string; vatAccountIds: readonly string[] },
): Promise<VatSum[]> {
  const { rows } = await tx.execute<{
    account_id: string;
    number: string;
    vat_code: string | null;
    amount: string;
  }>(sql`
    SELECT l.account_id, a.number, l.vat_code, sum(l.amount_minor)::text AS amount
    FROM public.accounting_vouchers v
    JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
    JOIN public.accounting_accounts a ON a.id = l.account_id
    WHERE v.fiscal_year_id = ${p.yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.status = 'posted' AND v.date BETWEEN ${p.from}::date AND ${p.to}::date
      AND v.source IS DISTINCT FROM ${VAT_SETTLEMENT_SOURCE}
      AND (l.vat_code IS NOT NULL
        OR l.account_id = ANY (${`{${p.vatAccountIds.join(",")}}`}::uuid[]))
    GROUP BY l.account_id, a.number, l.vat_code
    ORDER BY a.number, l.vat_code`);
  return rows.map((r) => ({
    accountId: r.account_id,
    number: r.number,
    vatCode: r.vat_code,
    amountMinor: Number(r.amount),
  }));
}

/** A settlement of VAT (draft or posted, not reversed) dated in the period. */
export async function vatSettlementIn(
  tx: Tx,
  p: { yearId: string; from: string; to: string },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT v.id FROM public.accounting_vouchers v
    WHERE v.fiscal_year_id = ${p.yearId}::uuid AND v.club_id = app.current_club_id()
      AND v.source = ${VAT_SETTLEMENT_SOURCE} AND v.date BETWEEN ${p.from}::date AND ${p.to}::date
      AND NOT EXISTS (SELECT 1 FROM public.accounting_vouchers r WHERE r.reverses_voucher_id = v.id)
    LIMIT 1`);
  return rows[0]?.id ?? null;
}
