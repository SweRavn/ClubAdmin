// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { PdfDocument, pdfText } from "./pdf-text.ts";

describe("text in a PDF", () => {
  it("leaves what the built-in fonts have", () => {
    const text = "Årsavgift 2026 – Åsa Öberg, 1 200,50 € (moms ingår) © «ø»";
    expect(pdfText(text)).toBe(text);
  });

  it("leaves emoji out, with the space before them", () => {
    expect(pdfText("Årsfest 🎉 2026")).toBe("Årsfest 2026");
    expect(pdfText("Läger 👨‍👩‍👧‍👦👍🏽 🇸🇪")).toBe("Läger");
    expect(pdfText("❤️")).toBe("");
  });

  it("writes other letters as near as it can", () => {
    expect(pdfText("Łukasz Dvořák")).toBe("Lukasz Dvorák");
    expect(pdfText("\u2212100\u202f000")).toBe("-100\u00a0000");
    expect(pdfText("Анна")).toBe("????");
  });

  it("makes a page of a title with emoji", async () => {
    const pdf = new PdfDocument({ size: "A4", info: { Title: "Årsfest 🎉" }, compress: false });
    const chunks: Buffer[] = [];
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise((resolve) => pdf.on("end", resolve));
    pdf.font("Helvetica").text("Fest 🎉", 50, 50, { width: 100 });
    expect(pdf.widthOfString("Fest 🎉")).toBe(pdf.widthOfString("Fest"));
    expect(pdf.heightOfString("Fest 🎉", { width: 100 })).toBeGreaterThan(0);
    pdf.end();
    await done;
    const made = Buffer.concat(chunks).toString("latin1");
    expect(made.startsWith("%PDF")).toBe(true);
    // "Fest" and nothing after it (the letters stand in groups, with their kerning between).
    const shown = [...made.matchAll(/\[([^\]]*)\] TJ/g)].map(([, groups]) =>
      [...groups!.matchAll(/<([0-9a-f]+)>/g)].map(([, hex]) => hex).join(""),
    );
    expect(shown).toEqual(["46657374"]);
  });
});
