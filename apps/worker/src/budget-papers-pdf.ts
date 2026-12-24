// SPDX-License-Identifier: AGPL-3.0-only
// A budget paper as PDF (P3.10, ADR 0076): the figures the API kept, laid
// out as tables that go on over the pages, in the club's language. Amounts
// and names of groups, accounts and categories, never people.

import { type Locale, productName } from "@laganda/i18n";
import type { BudgetPaperContent, BudgetPaperLabel } from "@laganda/shared";
import PDFDocument from "pdfkit";

import { formatDay } from "./fees-pdf.ts";
import { render } from "./mail.ts";

const label = (locale: Locale, key: string, values: Record<string, string> = {}) =>
  render(locale, key, values, "budgetPapers.");

const NAMES = {
  proposal: "proposal",
  follow_up: "followUp",
  income_statement: "incomeStatement",
  balance_sheet: "balanceSheet",
} as const;

const LEFT = 50;
const RIGHT = 545;
const BOTTOM = 770;
const COLUMN = 90;

/** Characters the PDF's built-in fonts lack: the true minus and the narrow space of some locales. */
const plain = (text: string) => text.replaceAll("\u2212", "-").replaceAll("\u202f", "\u00a0");

export function renderBudgetPaper(
  locale: Locale,
  clubName: string,
  paper: BudgetPaperContent,
  /** The day it is made, in the club's time zone. */
  madeOn: string,
): Promise<Buffer> {
  const what = label(locale, `kind.${NAMES[paper.kind]}`);
  const pdf = new PDFDocument({
    size: "A4",
    margins: { top: 50, left: LEFT, right: 50, bottom: 20 },
    bufferPages: true,
    info: { Title: paper.title ? `${what}: ${paper.title}` : what, Author: clubName },
  });
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });

  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const unknown = label(locale, "unknown");
  // Whole units, as budgets are read; never "-0".
  const money = (minor: number | null | undefined) =>
    minor === null || minor === undefined
      ? unknown
      : plain(amount.format(Math.round(minor / 100) + 0));
  const text = (l: BudgetPaperLabel) =>
    plain("key" in l ? label(locale, l.key) : "names" in l ? l.names[locale] : l.text);

  pdf.font("Helvetica-Bold").fontSize(18).text(what, LEFT, 50);
  pdf.font("Helvetica").fontSize(11).text(plain(clubName));
  if (paper.title) {
    const version =
      paper.versionNumber === null
        ? ""
        : ` (${label(locale, "version", { number: String(paper.versionNumber) })})`;
    pdf.text(plain(`${paper.title}${version}`));
  }
  pdf.moveDown(0.5).fontSize(9);
  pdf.text(
    label(locale, "period", {
      from: formatDay(locale, paper.from),
      to: formatDay(locale, paper.to),
    }),
  );
  if (paper.through) {
    pdf.text(label(locale, "throughDate", { date: formatDay(locale, paper.through) }));
  }
  pdf.text(label(locale, "amountsIn", { currency: paper.currency }));
  pdf.text(label(locale, "madeOn", { date: formatDay(locale, madeOn) }));
  if (paper.kind === "income_statement" || paper.kind === "balance_sheet") {
    pdf.text(label(locale, "summaryNote", { product: productName() }), { width: RIGHT - LEFT });
  }

  let y = pdf.y + 16;
  const labelWidth = RIGHT - LEFT - paper.columns.length * COLUMN - 10;
  const row = (left: string, values: string[], bold: boolean) => {
    pdf.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9);
    const height = Math.max(pdf.heightOfString(left, { width: labelWidth }), 11);
    pdf.text(left, LEFT, y, { width: labelWidth });
    values.forEach((v, i) => {
      pdf.text(v, RIGHT - (values.length - i) * COLUMN, y, {
        width: COLUMN,
        align: "right",
        lineBreak: false,
      });
    });
    y += height + 3;
  };
  const columns = () => {
    row(
      label(locale, "columns.item"),
      paper.columns.map((c) => label(locale, `columns.${c}`)),
      true,
    );
    pdf
      .moveTo(LEFT, y - 1)
      .lineTo(RIGHT, y - 1)
      .lineWidth(0.5)
      .stroke();
    y += 3;
  };
  const room = (points: number, withColumns: boolean) => {
    if (y + points <= BOTTOM) return;
    pdf.addPage();
    y = 50;
    if (withColumns) columns();
  };

  if (paper.sections.length === 0) row(label(locale, "noLines"), [], false);
  for (const section of paper.sections) {
    room(90, false);
    pdf
      .font("Helvetica-Bold")
      .fontSize(12)
      .text(text(section.heading), LEFT, y, {
        width: RIGHT - LEFT,
      });
    y = pdf.y + 5;
    columns();
    for (const r of section.rows) {
      room(r.style === "heading" ? 40 : 26, true);
      if (r.style === "heading") y += 4;
      row(text(r.label), r.style === "heading" ? [] : r.values.map(money), r.style !== "row");
    }
    y += 16;
  }

  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    pdf.switchToPage(i);
    pdf
      .font("Helvetica")
      .fontSize(8)
      .text(label(locale, "page", { page: String(i + 1), pages: String(count) }), LEFT, 800, {
        width: RIGHT - LEFT,
        align: "right",
        lineBreak: false,
      });
  }
  pdf.end();
  return done;
}
