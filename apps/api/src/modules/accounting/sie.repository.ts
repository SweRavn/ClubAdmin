// SPDX-License-Identifier: AGPL-3.0-only
// What a SIE import writes in bulk (P3.5 decision 11): the year's vouchers
// as drafts with their lines, then posted with their numbers, a statement
// for each step whatever the number of vouchers. The posting triggers check
// each voucher (open year, balanced) as for any posting.
import { sql, type Tx } from "@clubadmin/db";
import type { AccountKind } from "@clubadmin/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
const texts = (values: readonly (string | null)[]) =>
  `{${values.map((v) => (v === null ? "NULL" : `"${v.replace(/(["\\])/g, "\\$1")}"`)).join(",")}}`;
const numbers = (values: readonly number[]) => `{${values.join(",")}}`;

export const SIE_IMPORT_SOURCE = "accounting.sie_import";

export async function clubName(tx: Tx): Promise<string> {
  const { rows } = await tx.execute<{ name: string }>(sql`
    SELECT name FROM public.clubs WHERE id = app.current_club_id()`);
  return rows[0]?.name ?? "";
}

/** The chart's accounts with these numbers. */
export async function accountsByNumbers(
  tx: Tx,
  list: readonly string[],
): Promise<Map<string, { id: string; kind: AccountKind }>> {
  if (list.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; number: string; kind: AccountKind }>(sql`
    SELECT id, number, kind FROM public.accounting_accounts
    WHERE club_id = app.current_club_id() AND number = ANY (${texts(list)}::text[])`);
  return new Map(rows.map((r) => [r.number, { id: r.id, kind: r.kind }]));
}

/** Whether a year has vouchers (drafts included): an import only fills an empty year. */
export async function yearHasVouchers(tx: Tx, yearId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.accounting_vouchers
      WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()) AS found`);
  return rows[0]?.found ?? false;
}

export async function hasOpeningBalances(tx: Tx, yearId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.accounting_opening_balances
      WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()) AS found`);
  return rows[0]?.found ?? false;
}

export interface ImportedVoucher {
  id: string;
  seriesId: string;
  number: number;
  date: string;
  text: string;
  sourceId: string;
}

export interface ImportedLine {
  voucherId: string;
  position: number;
  accountId: string;
  amountMinor: number;
  costCentreId: string | null;
  projectId: string | null;
  text: string | null;
}

export async function insertImported(
  tx: Tx,
  yearId: string,
  by: string | null,
  vouchers: readonly ImportedVoucher[],
  lines: readonly ImportedLine[],
): Promise<void> {
  if (vouchers.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.accounting_vouchers
      (id, club_id, fiscal_year_id, series_id, date, text, source, source_id, registered_by_person_id)
    SELECT t.id, app.current_club_id(), ${yearId}::uuid, t.series_id, t.date, t.text,
      ${SIE_IMPORT_SOURCE}, t.source_id, ${by}::uuid
    FROM unnest(${uuids(vouchers.map((v) => v.id))}::uuid[],
      ${uuids(vouchers.map((v) => v.seriesId))}::uuid[],
      ${texts(vouchers.map((v) => v.date))}::date[],
      ${texts(vouchers.map((v) => v.text))}::text[],
      ${uuids(vouchers.map((v) => v.sourceId))}::uuid[]) AS t (id, series_id, date, text, source_id)`);
  await tx.execute(sql`
    INSERT INTO public.accounting_voucher_lines
      (club_id, voucher_id, position, account_id, amount_minor, cost_centre_id, project_id, text)
    SELECT app.current_club_id(), t.voucher_id, t.position, t.account_id, t.amount_minor,
      t.cost_centre_id, t.project_id, t.text
    FROM unnest(${uuids(lines.map((l) => l.voucherId))}::uuid[],
      ${numbers(lines.map((l) => l.position))}::int[],
      ${uuids(lines.map((l) => l.accountId))}::uuid[],
      ${numbers(lines.map((l) => l.amountMinor))}::bigint[],
      ${texts(lines.map((l) => l.costCentreId))}::uuid[],
      ${texts(lines.map((l) => l.projectId))}::uuid[],
      ${texts(lines.map((l) => l.text))}::text[])
      AS t (voucher_id, position, account_id, amount_minor, cost_centre_id, project_id, text)`);
  await tx.execute(sql`
    UPDATE public.accounting_vouchers v
    SET status = 'posted', number = t.number, posted_at = now(), posted_by_person_id = ${by}::uuid
    FROM unnest(${uuids(vouchers.map((x) => x.id))}::uuid[],
      ${numbers(vouchers.map((x) => x.number))}::int[]) AS t (id, number)
    WHERE v.id = t.id AND v.club_id = app.current_club_id() AND v.status = 'draft'`);
  // Each series continues after its highest imported number.
  await tx.execute(sql`
    UPDATE public.accounting_series s SET next_number = t.next
    FROM (SELECT series_id, max(number) + 1 AS next FROM public.accounting_vouchers
          WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()
            AND status = 'posted' GROUP BY series_id) t
    WHERE s.id = t.series_id AND s.club_id = app.current_club_id()`);
}
