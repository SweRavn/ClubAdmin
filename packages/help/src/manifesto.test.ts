// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from "node:fs";

import { parseMarkdown } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { manifestoText, readManifesto } from "./manifesto.ts";

describe("the manifesto", () => {
  it("is the same in every language: headings, paragraphs and lists", () => {
    const shape = (text: string) =>
      parseMarkdown(text).map((b) => (b.type === "list" ? `list ${b.items.length}` : b.type));
    const { sv, en, nb } = readManifesto();
    expect(shape(sv).length).toBeGreaterThan(15);
    expect(shape(en)).toEqual(shape(sv));
    expect(shape(nb)).toEqual(shape(sv));
  });

  it("links only to files there are", () => {
    for (const text of Object.values(readManifesto())) {
      const links = [...text.matchAll(/\]\(repo:([^)]+)\)/g)].map((m) => m[1]!);
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        expect(existsSync(new URL(`../../../${link}`, import.meta.url)), link).toBe(true);
      }
    }
  });

  it("joins wrapped lines and leaves the title out", () => {
    const text =
      "# T\n\n*[På svenska](a.md)*\n\nEn\ntvå.\n\n## R\n\n- a\n  b\n- [c](d.md)\n\n1. e\n   f\n";
    expect(manifestoText(text)).toBe("En två.\n\n## R\n\n- a b\n- [c](repo:d.md)\n\n1. e f");
  });
});
