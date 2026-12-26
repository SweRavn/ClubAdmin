// SPDX-License-Identifier: AGPL-3.0-only
// Member fee documents (P3.7, ADR 0065): the invoice, the credit note and the
// reminder as PDF, rendered with pdfkit from the invoice's own rows (the
// account to pay into as it was when issued), so the document never changes
// when details change later. Labels in the payer's language. Names only
// through the club's visibility rules (ADR 0022): a protected person's name
// is left out, and a protected payer has no address.

import { type Locale } from "@laganda/i18n";

import { formatMoney } from "./billing-pdf.ts";
import { render } from "./mail.ts";
import { PdfDocument } from "./pdf-text.ts";

export interface FeeDocument {
  kind: "invoice" | "credit_note" | "reminder";
  number: number;
  /** The issue date, or the day the reminder was sent (ISO dates). */
  date: string;
  /** The last day to pay (an invoice's, or the reminder's new one). */
  dueDate: string | null;
  /** A reminder: its step and the invoice's own due date. */
  step: number | null;
  originalDueDate: string | null;
  creditedNumber: number | null;
  reason: string | null;
  currency: string;
  seller: {
    name: string;
    organisationNumber: string | null;
    address: { street?: string; postalCode?: string; city?: string } | null;
    email: string | null;
  };
  buyer: {
    name: string | null;
    address: { street?: string; postalCode?: string; city?: string } | null;
  };
  lines: {
    description: string;
    /** The person the fee is for; null when not shown. */
    person: string | null;
    periodStart: string | null;
    periodEnd: string | null;
    instalment: number;
    instalments: number;
    amountMinor: number;
    vatMinor: number;
  }[];
  totalMinor: number;
  vatMinor: number;
  creditedMinor: number;
  paidMinor: number;
  /**
   * Credits (P3.9), part of `paidMinor`: used from earlier invoices, and
   * what was paid too much and left this invoice (kept for the payer).
   */
  creditsUsed: { fromNumber: number; amountMinor: number }[];
  creditKeptMinor: number;
  /** A reminder: what was left of the lines, and the fee charged. */
  leftMinor: number;
  reminderFeeMinor: number;
  /** What to pay now (an invoice, a reminder). */
  toPayMinor: number;
  payment: {
    accountKind: "bankgiro" | "plusgiro" | "iban" | "no_account";
    account: string;
    referenceKind: "ocr" | "kid" | null;
    reference: string | null;
  } | null;
  terms: string | null;
}

const label = (locale: Locale, key: string, values: Record<string, string> = {}) =>
  render(locale, key, values, "fees.pdf.");

/** A calendar date, as the reader writes it (no time zone shift: noon UTC). */
export function formatDay(locale: Locale, isoDate: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${isoDate}T12:00:00Z`),
  );
}

/** Renders the PDF; resolves with its bytes. */
export function renderFeePdf(doc: FeeDocument, locale: Locale): Promise<Buffer> {
  const title =
    doc.kind === "invoice"
      ? label(locale, "invoice")
      : doc.kind === "credit_note"
        ? label(locale, "creditNote")
        : label(locale, "reminderStep", { step: String(doc.step ?? 1) });
  const pdf = new PdfDocument({
    size: "A4",
    margin: 50,
    info: { Title: `${title} ${doc.number}`, Author: doc.seller.name },
  });
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  const money = (minor: number) => formatMoney(locale, minor, doc.currency);
  const day = (d: string) => formatDay(locale, d);
  const left = 50;
  const right = 545;

  // Header: the document and its facts.
  pdf.font("Helvetica-Bold").fontSize(20).text(title, left, 50);
  pdf.font("Helvetica").fontSize(10);
  const facts: [string, string][] = [[label(locale, "number"), String(doc.number)]];
  if (doc.kind === "reminder") {
    facts.push([label(locale, "reminderDate"), day(doc.date)]);
    if (doc.originalDueDate) facts.push([label(locale, "originalDue"), day(doc.originalDueDate)]);
  } else {
    facts.push([label(locale, "date"), day(doc.date)]);
  }
  if (doc.dueDate && doc.kind !== "credit_note")
    facts.push([label(locale, "due"), day(doc.dueDate)]);
  if (doc.creditedNumber !== null) {
    facts.push([label(locale, "credits"), String(doc.creditedNumber)]);
  }
  let y = 85;
  for (const [k, v] of facts) {
    pdf.font("Helvetica-Bold").text(k, 330, y, { width: 110 });
    pdf.font("Helvetica").text(v, 440, y, { width: right - 440 });
    y += 14;
  }

  const block = (heading: string, lines: string[], x: number, top: number) => {
    pdf.font("Helvetica-Bold").fontSize(9).text(heading.toUpperCase(), x, top);
    pdf.font("Helvetica").fontSize(10);
    let at = top + 13;
    for (const line of lines.filter(Boolean)) {
      pdf.text(line, x, at, { width: 240 });
      at += 13;
    }
    return at;
  };
  const top = y + 20;
  const s = doc.seller;
  const sellerEnd = block(
    label(locale, "from"),
    [
      s.name,
      s.address?.street ?? "",
      [s.address?.postalCode, s.address?.city].filter(Boolean).join(" "),
      s.organisationNumber ? `${label(locale, "orgNumber")} ${s.organisationNumber}` : "",
      s.email ?? "",
    ],
    left,
    top,
  );
  const b = doc.buyer;
  const buyerEnd = block(
    label(locale, "to"),
    [
      b.name ?? "",
      b.address?.street ?? "",
      [b.address?.postalCode, b.address?.city].filter(Boolean).join(" "),
    ],
    300,
    top,
  );
  y = Math.max(sellerEnd, buyerEnd) + 20;

  if (doc.kind === "reminder") {
    pdf.text(
      label(locale, "reminderText", {
        number: String(doc.number),
        due: doc.originalDueDate ? day(doc.originalDueDate) : "",
      }),
      left,
      y,
      { width: right - left },
    );
    y = pdf.y + 15;
  }
  if (doc.kind === "credit_note" && doc.reason) {
    pdf.font("Helvetica-Bold").text(label(locale, "reason"), left, y);
    pdf.font("Helvetica").text(doc.reason, left + 110, y, { width: right - left - 110 });
    y = pdf.y + 15;
  }

  // Lines (not on a reminder: it refers to the invoice).
  if (doc.kind !== "reminder") {
    const header = () => {
      pdf.font("Helvetica-Bold").fontSize(9);
      pdf.text(label(locale, "description"), left, y, { width: 250 });
      pdf.text(label(locale, "period"), 305, y, { width: 150 });
      pdf.text(label(locale, "amount"), 455, y, { width: right - 455, align: "right" });
      y += 14;
      pdf.moveTo(left, y).lineTo(right, y).stroke();
      y += 6;
      pdf.font("Helvetica").fontSize(10);
    };
    header();
    for (const line of doc.lines) {
      if (y > 680) {
        pdf.addPage();
        y = 50;
        header();
      }
      const parts = [line.description];
      if (line.instalments > 1) {
        parts.push(
          label(locale, "instalment", {
            instalment: String(line.instalment),
            instalments: String(line.instalments),
          }),
        );
      }
      const text = parts.join(", ");
      pdf.text(line.person ? `${line.person}: ${text}` : text, left, y, { width: 250 });
      const after = pdf.y;
      pdf.text(
        line.periodStart && line.periodEnd
          ? `${day(line.periodStart)} – ${day(line.periodEnd)}`
          : "",
        305,
        y,
        { width: 150 },
      );
      pdf.text(money(line.amountMinor), 455, y, { width: right - 455, align: "right" });
      y = Math.max(after, y + 14) + 4;
    }
    pdf.moveTo(300, y).lineTo(right, y).stroke();
    y += 8;
  }

  // Totals.
  const total = (k: string, v: string, bold = false) => {
    if (y > 740) {
      pdf.addPage();
      y = 50;
    }
    pdf.font(bold ? "Helvetica-Bold" : "Helvetica").text(k, 300, y, { width: 150 });
    pdf.text(v, 455, y, { width: right - 455, align: "right" });
    y += 15;
  };
  if (doc.kind === "reminder") {
    total(label(locale, "left"), money(doc.leftMinor));
    if (doc.reminderFeeMinor > 0) total(label(locale, "reminderFee"), money(doc.reminderFeeMinor));
    total(label(locale, "toPay"), money(doc.toPayMinor), true);
  } else if (doc.kind === "credit_note") {
    total(label(locale, "total"), money(doc.totalMinor), true);
    if (doc.vatMinor !== 0) total(label(locale, "vatIncluded"), money(doc.vatMinor));
  } else {
    total(label(locale, "total"), money(doc.totalMinor));
    if (doc.vatMinor !== 0) total(label(locale, "vatIncluded"), money(doc.vatMinor));
    if (doc.creditedMinor > 0) total(label(locale, "credited"), money(-doc.creditedMinor));
    for (const c of doc.creditsUsed) {
      total(label(locale, "creditUsed", { number: String(c.fromNumber) }), money(-c.amountMinor));
    }
    const used = doc.creditsUsed.reduce((s, c) => s + c.amountMinor, 0);
    const paid = doc.paidMinor - used + doc.creditKeptMinor;
    if (paid !== 0) total(label(locale, "paid"), money(-paid));
    if (doc.creditKeptMinor > 0) total(label(locale, "creditKept"), money(doc.creditKeptMinor));
    total(label(locale, "toPay"), money(doc.toPayMinor), true);
  }

  // How to pay (an invoice or a reminder with something left).
  if (doc.kind !== "credit_note" && doc.payment && doc.toPayMinor > 0) {
    y += 15;
    pdf.font("Helvetica-Bold").text(label(locale, "payment"), left, y);
    y += 14;
    pdf.font("Helvetica");
    const p = doc.payment;
    const rows = [
      label(locale, "payTo", {
        kind: label(locale, `accountKinds.${p.accountKind}`),
        account: p.account,
      }),
      p.reference
        ? label(locale, "reference", {
            kind: label(locale, p.referenceKind ?? "referenceOther"),
            reference: p.reference,
          })
        : "",
      doc.dueDate ? label(locale, "payBy", { due: day(doc.dueDate) }) : "",
      label(locale, "payInApp"),
    ];
    for (const row of rows.filter(Boolean)) {
      pdf.text(row, left, y, { width: right - left });
      y = pdf.y + 3;
    }
  }

  if (doc.terms) {
    y += 15;
    if (y > 700) {
      pdf.addPage();
      y = 50;
    }
    pdf.font("Helvetica-Bold").fontSize(9).text(label(locale, "terms").toUpperCase(), left, y);
    pdf
      .font("Helvetica")
      .fontSize(9)
      .text(doc.terms, left, pdf.y + 3, { width: right - left });
  }
  pdf.end();
  return done;
}
