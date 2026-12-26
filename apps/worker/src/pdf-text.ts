// SPDX-License-Identifier: AGPL-3.0-only
// Text in the PDFs (invoices, receipts, budget papers, signatures). They use
// the PDF's built-in fonts, which have the letters of western Europe only;
// pdfkit writes anything else as unreadable signs. Emoji are left out and
// other letters lose their accent or become "?", so a name or a title with
// one never spoils the page.
import PDFDocument from "pdfkit";

/** What Windows-1252 has beyond Latin-1. */
const EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const has = (c: string) => /^[\n\r\t\x20-\x7e\xa0-\xff]$/.test(c) || EXTRA.has(c);
const SAME: Record<string, string> = {
  "\u2212": "-",
  "\u2010": "-",
  "\u2011": "-",
  "\u202f": "\u00a0",
  "\u2009": " ",
  Ł: "L",
  ł: "l",
  Đ: "D",
  đ: "d",
};
/** An emoji with what belongs to it, and the space before it. */
const EMOJI =
  / ?(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u{e0020}-\u{e007f}]|\u200d|\ufe0e|\ufe0f|\u20e3)+/gu;

export function pdfText(text: string): string {
  if (Array.from(text).every(has)) return text;
  return Array.from(text.replace(EMOJI, (m) => (/[©®™]/.test(m) ? m : "")))
    .map((c) => {
      if (has(c)) return c;
      if (SAME[c] !== undefined) return SAME[c];
      if (/\p{M}|\p{Cf}/u.test(c)) return "";
      const base = c.normalize("NFD").charAt(0);
      return has(base) ? base : "?";
    })
    .join("");
}

type TextOptions = PDFKit.Mixins.TextOptions;

/** A PDF whose every text is one its fonts can show. */
export class PdfDocument extends PDFDocument {
  override text(text: string, x?: number | TextOptions, y?: number, options?: TextOptions): this {
    return super.text(pdfText(text), x as number, y, options);
  }
  override widthOfString(text: string, options?: TextOptions): number {
    return super.widthOfString(pdfText(text), options);
  }
  override heightOfString(text: string, options?: TextOptions): number {
    return super.heightOfString(pdfText(text), options);
  }
}
