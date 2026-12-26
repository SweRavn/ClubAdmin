// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  type MarkdownBlock,
  type MarkdownInline,
  markdownParts,
  markdownToPlain,
  parseMarkdown,
  pictureReferences,
  remapPictures,
} from "./markdown.ts";
import { pictureAlt, sameMarkdown, serialiseMarkdown } from "./markdown-write.ts";

const ALL = { settings: true, pictures: true } as const;
const A = "0199a000-0000-7000-8000-0000000000aa";
const B = "0199a000-0000-7000-8000-0000000000bb";
const again = (source: string) => serialiseMarkdown(parseMarkdown(source, ALL), ALL);

/** The same numbers every time (mulberry32), so that a failure can be repeated. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A block with marks and beside them a loose sign: there is no way to say that a
 * sign is only a sign, so what it means can depend on the signs around it. The
 * same goes for a line that looks like a list once the mark before it has ended.
 */
function loose(block: MarkdownBlock): boolean {
  if (block.type === "picture") return false;
  let marks = false;
  const words = (nodes: readonly MarkdownInline[]): string =>
    nodes
      .map((n) => {
        if (n.type === "text") return n.text;
        if (n.type === "break") return "\n";
        marks = true;
        return n.type === "setting" ? "x" : words(n.children);
      })
      .join("");
  const text = (block.type === "list" ? block.items : [block.children]).map(words).join("\n");
  return marks && /[*_]|^\s*(-|\d+[.)]|#{1,3})\s|\shttps:/m.test(text);
}

describe("writing Markdown", () => {
  it("leaves what is written the usual way as it is", () => {
    for (const source of [
      "Hej!\nVi ses.\n\nAndra stycket",
      "# Ett\n\n## Två\n\n### Tre",
      "- ett\n- två\n  rad två\n\n1. först\n2. sedan",
      "**Viktigt** och *lite* [läs](https://example.org/a)",
      "**fet med _kursiv_ i** och *kursiv*",
      "Se https://example.org/x. Skriv till [oss](mailto:kansli@example.org)",
      `Så här:\n\n![Tre spelare](picture:${A})\n\nSlut`,
      "Avgiften är {{setting membership_fee = 300 kr}} om året.",
      "Fil_namn_med_streck, 2 * 3 * 4 och a**b",
    ])
      expect(again(source)).toBe(source);
  });

  it("writes everything the subset can say so that it reads the same", () => {
    const parts = [
      ..."ab åX1.,:;!?(){}<>#-*_\\|`~&",
      ...["**", "**", "*", "_", " ", " ", "\n", "\n", "\n\n", "- ", "1. ", "\n- ", "\n2) ", "\n  "],
      ...["# ", "### ", "ord", "två ord", "https://example.org/a_b", "https://x.se", "[ord]"],
      ...["[ord](https://x.se/*)", "[**o** r](mailto:a@b.se)", "http://x.se"],
      ...[`\n![Bild](picture:${A})\n`, `\n![](picture:${B})\n`, "{{setting quorum = 10}}"],
    ];
    const next = random(28);
    const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!;
    const wrong: string[] = [];
    for (let n = 0; n < 10_000; n++) {
      const source = Array.from({ length: 1 + Math.floor(next() * 14) }, () => pick(parts)).join(
        "",
      );
      const read = parseMarkdown(source, ALL);
      const written = serialiseMarkdown(read, ALL);
      if (!sameMarkdown(parseMarkdown(written, ALL), read) && !read.some(loose))
        wrong.push(`${source} => ${written}`);
    }
    expect(wrong).toEqual([]);
    // Ten thousand texts: a loaded machine needs more than the usual 5 s.
  }, 30_000);

  it("knows the text of each block, and what is between them", () => {
    const source = `\n\nEtt\ntvå  \n- a\n  b\n- c\n\n\n- d\n# Tre\n![x](picture:${A})\nSlut`;
    const parts = markdownParts(source, ALL);
    expect(parts.map((p) => p.text)).toEqual([
      "Ett\ntvå  ",
      "- a\n  b\n- c",
      "- d",
      "# Tre",
      `![x](picture:${A})`,
      "Slut",
    ]);
    expect(parts.map((p) => p.before + p.text).join("")).toBe(source);
    expect(parts.map((p) => p.block)).toEqual(parseMarkdown(source, ALL));
  });

  it("writes any marks on ordinary words so that they read the same", () => {
    const next = random(7);
    const words = ["ett", "två ", " tre", "fyra, ", "5", " ", "(sex)"];
    const wrong: unknown[] = [];
    for (let n = 0; n < 5_000; n++) {
      const children = Array.from({ length: 1 + Math.floor(next() * 6) }, (): MarkdownInline => {
        let node: MarkdownInline = { type: "text", text: words[Math.floor(next() * 7)]! };
        if (next() < 0.1) node = { type: "break" };
        else {
          if (next() < 0.25) node = { type: "link", href: "https://x.se/a(b)", children: [node] };
          if (next() < 0.4) node = { type: "em", children: [node] };
          if (next() < 0.4) node = { type: "strong", children: [node] };
        }
        return node;
      });
      const type = next() < 0.5 ? "paragraph" : "heading";
      const block = { type, level: 2, children } as MarkdownBlock;
      if (!sameMarkdown(parseMarkdown(serialiseMarkdown([block])), [block]))
        wrong.push([serialiseMarkdown([block]), JSON.stringify(block)]);
    }
    expect(wrong).toEqual([]);
  });

  it("never lets a link's words or a picture's description end it", () => {
    const link: MarkdownInline = {
      type: "link",
      href: "https://x.se/",
      children: [{ type: "text", text: "se [1]" }],
    };
    expect(serialiseMarkdown([{ type: "paragraph", children: [link] }])).toBe(
      "[se (1)](https://x.se/)",
    );
    expect(pictureAlt(" a\n[b] ")).toBe("a (b)");
  });

  it("leaves out what is empty", () => {
    const empty: MarkdownBlock[] = [
      { type: "paragraph", children: [] },
      { type: "list", ordered: false, items: [[], [{ type: "text", text: " " }]] },
      { type: "heading", level: 1, children: [] },
      { type: "paragraph", children: [{ type: "break" }, { type: "text", text: "x" }] },
    ];
    expect(serialiseMarkdown(empty)).toBe("x");
  });
});

describe("pictures in a text", () => {
  const source = `Först\r\n![Tre [spelare](picture:${A})\r\n- ![x](picture:${B})\n![](picture:${B.toUpperCase()})  `;
  it("stand alone on their line, only where they are asked for", () => {
    expect(parseMarkdown(`a\n![Tre](picture:${A})\nb`, { pictures: true })).toEqual([
      { type: "paragraph", children: [{ type: "text", text: "a" }] },
      { type: "picture", id: A, alt: "Tre" },
      { type: "paragraph", children: [{ type: "text", text: "b" }] },
    ]);
    for (const [text, options] of [
      [`![Tre](picture:${A})`, {}],
      [`Se ![Tre](picture:${A})`, { pictures: true }],
      ["![Tre](picture:1)", { pictures: true }],
      ["![Tre](https://example.org/x.png)", { pictures: true }],
    ] as const)
      expect(parseMarkdown(text, options).map((b) => b.type)).toEqual(["paragraph"]);
  });
  it("are listed once each", () => {
    expect(pictureReferences(source)).toEqual([
      { id: A, alt: "Tre [spelare" },
      { id: B, alt: "" },
    ]);
    expect(pictureReferences("Ingen bild")).toEqual([]);
  });
  it("get other IDs, and the rest is as it was", () => {
    const to = "0199a000-0000-7000-8000-0000000000cc";
    expect(remapPictures(source, new Map([[A, to]]))).toBe(source.replace(A, to));
    expect(remapPictures(source, new Map([[B, to]]))).toBe(source.replace(B.toUpperCase(), to));
  });
  it("are their description in plain text", () => {
    expect(markdownToPlain(`Se:\n![Tre](picture:${A})\nBra`, { pictures: true })).toBe(
      "Se: Tre Bra",
    );
  });
});
