// SPDX-License-Identifier: AGPL-3.0-only
// The editor's document and the stored text (P3.28, ADR 0088). What needs a
// browser (typing, pasting, the toolbar) is in e2e/text-editor.spec.ts.
import { parseMarkdown } from "@laganda/shared/markdown";
import { sameMarkdown } from "@laganda/shared/markdown-write";
import { Fragment } from "prosemirror-model";
import { describe, expect, it } from "vitest";

import { documentOf, nodesOf, schemaFor } from "./document.ts";

const ALL = { pictures: true, settings: true };
const schema = schemaFor(ALL);
const PICTURE = "0199a000-0000-7000-8000-000000000001";
const same = (a: string, b: string) => sameMarkdown(parseMarkdown(a, ALL), parseMarkdown(b, ALL));

/** Numbers that are the same every time (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PIECES = [
  "Passa bollen",
  "**två och två**",
  "*lugnt*",
  "[regler](https://example.org/a)",
  "- en punkt",
  "1. först",
  "2) sen",
  "# Rubrik",
  "### Mindre",
  `![Två lag](picture:${PICTURE})`,
  "{{fee.due|30 dagar}}",
  "5 * 3 * 2",
  "a_b_c",
  "<b>inte html</b>",
  "  indraget",
  "\t",
  "",
  "",
  "\n",
];

describe("a text in the editor", () => {
  it("is written as it was, to the byte, when nobody has changed it", () => {
    const next = random(1);
    for (let n = 0; n < 5000; n++) {
      const lines = Array.from(
        { length: Math.floor(next() * 7) },
        () => PIECES[Math.floor(next() * PIECES.length)]!,
      );
      const source = lines.join(next() < 0.5 ? "\n" : "\r\n");
      const { doc, write } = documentOf(schema, source);
      expect(() => doc.check()).not.toThrow();
      expect(write(doc)).toBe(source);
    }
  });

  it("keeps the blocks around a changed one to the byte, and what it reads as", () => {
    const next = random(2);
    const extra = nodesOf(schema, "Ny **rad**");
    for (let n = 0; n < 5000; n++) {
      const source = Array.from(
        { length: 1 + Math.floor(next() * 6) },
        () => PIECES[Math.floor(next() * PIECES.length)]!,
      ).join("\n\n");
      const { doc, write } = documentOf(schema, source);
      const changed = doc.copy(doc.content.append(extra));
      const text = write(changed);
      const blocks = parseMarkdown(source, ALL);
      const read = parseMarkdown(text, ALL);
      expect(sameMarkdown(read.slice(0, -1), blocks), JSON.stringify([source, text])).toBe(true);
      expect(same(text.slice(text.lastIndexOf("Ny ")), "Ny **rad**")).toBe(true);
    }
  });

  it("has a place to write around a picture, which is not stored", () => {
    const source = `![Två lag](picture:${PICTURE})`;
    const { doc, write } = documentOf(schema, source);
    expect(doc.childCount).toBe(3);
    expect(write(doc.copy(Fragment.from([doc.child(1), schema.nodes.paragraph!.create()])))).toBe(
      source,
    );
  });

  it("without pictures has none: the line is text, as where it is read", () => {
    const plain = schemaFor({ pictures: false, settings: false });
    const { doc } = documentOf(plain, `![x](picture:${PICTURE})`);
    expect(doc.firstChild!.type.name).toBe("paragraph");
    expect(plain.nodes.picture).toBeUndefined();
  });
});
