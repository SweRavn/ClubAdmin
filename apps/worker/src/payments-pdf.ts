// SPDX-License-Identifier: AGPL-3.0-only
// The receipt of a member payment, and of a refund, as PDF (P3.9, ADR 0064):
// rendered with pdfkit from the payment's own row, in the payer's language.
// The payer's name comes from the club's visibility rules (ADR 0022): a
// protected person's is left out.

import { type Locale } from "@laganda/i18n";

import { formatMoney } from "./billing-pdf.ts";
import { formatDay } from "./fees-pdf.ts";
import { render } from "./mail.ts";
import { PdfDocument } from "./pdf-text.ts";

export interface ReceiptDocument {
  kind: "payment" | "refund";
  number: number;
  /** The day it was paid or refunded, in the club's time zone (an ISO date). */
  date: string;
  club: { name: string; organisationNumber: string | null };
  /** Who paid; null when not shown. */
  payer: string | null;
  description: string;
  amountMinor: number;
  currency: string;
  method: string;
  /** The provider's reference (of the refund, on a refund's receipt). */
  reference: string | null;
  /** The invoice whose VAT applies; null: exempt from VAT (ADR 0064). */
  vatInvoiceNumber: number | null;
}

const label = (locale: Locale, key: string, values: Record<string, string> = {}) =>
  render(locale, key, values, "payments.pdf.");

/** Renders the PDF; resolves with its bytes. */
export function renderReceiptPdf(doc: ReceiptDocument, locale: Locale): Promise<Buffer> {
  const title = label(locale, doc.kind === "payment" ? "receipt" : "refund");
  const pdf = new PdfDocument({
    size: "A4",
    margin: 50,
    info: { Title: `${title} ${doc.number}`, Author: doc.club.name },
  });
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  pdf.font("Helvetica-Bold").fontSize(20).text(title, 50, 50);
  const rows: [string, string | null][] = [
    ["number", String(doc.number)],
    ["club", doc.club.name],
    ["orgNumber", doc.club.organisationNumber],
    [doc.kind === "payment" ? "paidAt" : "refundedAt", formatDay(locale, doc.date)],
    [doc.kind === "payment" ? "paidBy" : "refundedTo", doc.payer],
    ["description", doc.description],
    ["method", label(locale, `methods.${doc.method}`)],
    ["reference", doc.reference],
    ["amount", formatMoney(locale, doc.amountMinor, doc.currency)],
    [
      "vat",
      doc.vatInvoiceNumber === null
        ? label(locale, "vatExempt")
        : label(locale, "vatOnInvoice", { number: String(doc.vatInvoiceNumber) }),
    ],
  ];
  let y = 95;
  pdf.fontSize(11);
  for (const [key, value] of rows) {
    if (!value) continue;
    pdf.font("Helvetica-Bold").text(label(locale, key), 50, y, { width: 160 });
    pdf.font("Helvetica").text(value, 215, y, { width: 330 });
    y = Math.max(pdf.y, y + 14) + 6;
  }
  pdf.end();
  return done;
}
