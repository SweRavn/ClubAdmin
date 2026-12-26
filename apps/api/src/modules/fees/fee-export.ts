// SPDX-License-Identifier: AGPL-3.0-only
// The fee export (P3.10 decision 12, #30): invoices and credit notes, or
// payments, of a period as CSV for a club's own bookkeeping. Numbers, dates,
// fees, groups and amounts; no names, addresses or people's IDs.
import type { InvoiceExportRow, PaymentExportRow } from "./fee-runs.repository.ts";

/** A CSV cell: quoted when needed; text never read as a formula (amounts stay numbers). */
export function csvCell(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (minor: number) => (minor / 100).toFixed(2);
const csv = (rows: readonly (readonly string[])[]) =>
  rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/**
 * One row per fee, group and VAT code of an invoice; what concerns the whole
 * invoice (total, paid, credited, reminder fee, balance) is on its first row
 * only, so every column can be added up.
 */
export function invoicesCsv(rows: readonly InvoiceExportRow[]): string {
  let last = "";
  return csv([
    [
      "number",
      "kind",
      "credits",
      "issued",
      "due",
      "status",
      "fee",
      "group",
      "currency",
      "vat_code",
      "amount",
      "vat",
      "total",
      "paid",
      "credited",
      "reminder_fee",
      "balance",
    ],
    ...rows.map((r) => {
      const first = r.invoiceId !== last;
      last = r.invoiceId;
      const balance =
        r.kind === "invoice"
          ? r.totalMinor - r.creditedMinor + r.reminderFeeMinor - r.paidMinor
          : 0;
      return [
        String(r.number),
        r.kind,
        r.creditedNumber === null ? "" : String(r.creditedNumber),
        r.issueDate,
        r.dueDate,
        r.status,
        r.description,
        r.groupName ?? "",
        r.currency,
        r.vatCode,
        amount(r.amountMinor),
        amount(r.vatMinor),
        ...(first
          ? [r.totalMinor, r.paidMinor, r.creditedMinor, r.reminderFeeMinor, balance].map(amount)
          : ["", "", "", "", ""]),
      ];
    }),
  ]);
}

/** One row per payment; a refund is negative, as is money moved to the payer's credit. */
export function paymentsCsv(rows: readonly PaymentExportRow[]): string {
  return csv([
    ["invoice", "date", "source", "method", "refund", "currency", "amount"],
    ...rows.map((r) => [
      String(r.number),
      r.paidOn,
      r.source,
      r.method ?? "",
      r.refund ? "yes" : "no",
      r.currency,
      amount(r.amountMinor),
    ]),
  ]);
}
