// SPDX-License-Identifier: AGPL-3.0-only
// From the Markdown tree back to text (P3.28, ADR 0088), for the text editor.
// What is written reads as the same tree again: the same words with the same
// marks, although not always with the same signs (`_x_` may become `*x*`).
//
// The subset has no way to say that a sign is only a sign. A text typed with
// loose stars can therefore not always be written so that it reads the same;
// then the nearest is written, and the editor shows what it became.

import {
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownOptions,
  parseInline,
  safeHref,
} from "./markdown.ts";

type WriteOptions = Pick<MarkdownOptions, "settings">;

/** A piece of a line with one set of marks. A line break has none. */
type Piece = { text: string } | { key: string; value: string };
type Run = Piece & { strong: boolean; em: boolean; href: string | null };
type Item = Run | null;

/** An address without the bracket that would end it. */
const addressOf = (href: string) => href.replaceAll("(", "%28").replaceAll(")", "%29");
const isText = (run: Item): run is { text: string } & Run => run !== null && "text" in run;
const sameMarks = (a: Run, b: Run) => a.strong === b.strong && a.em === b.em && a.href === b.href;

/**
 * The tree as runs: marks inside themselves count once, neighbours with the
 * same marks are one, a line break has no marks, and a mark does not begin
 * or end with a space. `null` is a line break.
 */
function runsOf(nodes: readonly MarkdownInline[]): Item[] {
  const all: Item[] = [];
  const walk = (list: readonly MarkdownInline[], marks: Pick<Run, "strong" | "em" | "href">) => {
    for (const n of list) {
      if (n.type === "text") {
        for (const [i, text] of n.text.split("\n").entries()) {
          if (i > 0) all.push(null);
          if (text) all.push({ text, ...marks });
        }
      } else if (n.type === "break") all.push(null);
      else if (n.type === "setting") all.push({ key: n.key, value: n.value, ...marks });
      else if (n.type === "link")
        walk(n.children, { ...marks, href: marks.href ?? addressOf(n.href) });
      else walk(n.children, { ...marks, [n.type]: true });
    }
  };
  walk(nodes, { strong: false, em: false, href: null });
  return merged((["strong", "em", "href"] as const).reduce<Item[]>(withoutLooseMarks, merged(all)));
}

function merged(items: readonly Item[]): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    const last = out.at(-1) ?? null;
    if (isText(item) && isText(last) && sameMarks(item, last)) last.text += item.text;
    else if (!isText(item) || item.text) out.push(item && { ...item });
  }
  return out;
}

/** Takes the mark off spaces at the ends of where it stands. */
function withoutLooseMarks(items: readonly Item[], mark: "strong" | "em" | "href"): Item[] {
  const strip = (list: readonly Item[], atStart: boolean): Item[] => {
    const out: Item[] = [];
    let edge = true;
    for (const item of atStart ? list : [...list].reverse()) {
      if (!item?.[mark]) {
        edge = true;
        out.push(item);
        continue;
      }
      if (!edge || !isText(item)) {
        edge = false;
        out.push(item);
        continue;
      }
      const [loose = ""] = (atStart ? /^\s*/ : /\s*$/).exec(item.text) ?? [];
      const rest = atStart
        ? item.text.slice(loose.length)
        : item.text.slice(0, item.text.length - loose.length);
      if (loose) out.push({ ...item, text: loose, [mark]: mark === "href" ? null : false });
      if (rest) {
        edge = false;
        out.push({ ...item, text: rest });
      }
    }
    return atStart ? out : out.reverse();
  };
  return strip(strip(items, true), false);
}

/** The runs with no marks on the spaces at their ends: what two texts are compared by. */
function bare(items: readonly Item[]): Item[] {
  const none = { strong: false, em: false, href: null };
  return merged(
    items.flatMap((item): Item[] => {
      if (!isText(item)) return [item];
      const [, before = "", words = "", after = ""] =
        /^(\s*)([\s\S]*?)(\s*)$/.exec(item.text) ?? [];
      return [
        { text: before, ...none },
        { ...item, text: words },
        { text: after, ...none },
      ];
    }),
  );
}

/** Without spaces at the ends of a line, as the text is read again. */
function trimmed(items: readonly Item[], start: "all" | "after breaks"): Item[] {
  const out = items.map((i) => i && { ...i });
  for (const [i, item] of out.entries()) {
    if (!isText(item)) continue;
    if (i === out.length - 1 || out[i + 1] === null) item.text = item.text.trimEnd();
    if (i === 0 ? start === "all" : start === "all" && out[i - 1] === null)
      item.text = item.text.trimStart();
  }
  const kept = merged(out);
  // An empty line would end the paragraph.
  const lines = kept.filter((item, i) => item || (i > 0 && kept[i - 1] && kept[i + 1]));
  return lines.length === kept.length ? kept : trimmed(lines, start);
}

const ADDRESS = /^https:\/\/[^\s<>()]+[^\s<>().,;:!?]$/;

interface Way {
  /** How far a mark goes: around its runs in a line, over line breaks too, or around one run. */
  reach: "line" | "breaks" | "run";
  /** One bit for each choice met on the way: the other sign than the usual. */
  choices: number;
}

function write(items: readonly Item[], way: Way): { text: string; choices: number } {
  let met = 0;
  const other = () => ((way.choices >> met++) & 1) === 1;
  const has = (run: Item | undefined, mark: "strong" | "em" | "href", like: Run): boolean =>
    Boolean(run?.[mark]) && run?.[mark] === like[mark];
  const inner = (list: readonly Item[], done: readonly string[]): string => {
    let out = "";
    let i = 0;
    while (i < list.length) {
      const run = list[i]!;
      if (run === null) {
        out += "\n";
        i += 1;
        continue;
      }
      // The mark that goes on the longest is outermost.
      let mark: "strong" | "em" | "href" | null = null;
      let end = i + 1;
      for (const m of ["strong", "em", "href"] as const) {
        if (done.includes(m) || !run[m]) continue;
        let to = i + 1;
        while (way.reach !== "run") {
          const next = way.reach === "breaks" && list[to] === null ? to + 1 : to;
          if (!has(list[next], m, run)) break;
          to = next + 1;
        }
        if (mark === null || to > end) [mark, end] = [m, to];
      }
      if (mark === null) {
        out += "text" in run ? run.text : `{{setting ${run.key} = ${run.value}}}`;
        i += 1;
        continue;
      }
      const part = list.slice(i, end);
      if (mark === "strong") out += `**${inner(part, [...done, mark])}**`;
      else if (mark === "em") {
        const mixed = done.includes("strong") || part.some((r) => r?.strong);
        const sign = mixed !== other() ? "_" : "*";
        out += `${sign}${inner(part, [...done, mark])}${sign}`;
      } else {
        const href = run.href!;
        const only = part.length === 1 && isText(run) ? run.text : "";
        const plain = ADDRESS.test(only) && safeHref(only) === href;
        if (plain && !other()) out += only;
        else {
          let words = inner(part, [...done, mark]);
          // The words end at the first bracket.
          if (words.includes("]")) words = words.replaceAll("[", "(").replaceAll("]", ")");
          out += `[${words}](${href})`;
        }
      }
      i = end;
    }
    return out;
  };
  return { text: inner(items, []), choices: met };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** More choices than this in one paragraph are not tried in every combination. */
const CHOICES_MAX = 6;

/** The runs written so that they read the same, or null when no way does. */
function exact(items: readonly Item[], options: WriteOptions): string | null {
  const wanted = bare(items);
  for (const reach of ["line", "breaks", "run"] as const) {
    let ways = 1;
    for (let choices = 0; choices < ways; choices++) {
      const written = write(reach === "run" ? wanted : items, { reach, choices });
      ways = 1 << Math.min(written.choices, CHOICES_MAX);
      if (same(bare(runsOf(parseInline(written.text, options))), wanted)) return written.text;
    }
  }
  return null;
}

function lineOf(items: readonly Item[], options: WriteOptions): string {
  const text = exact(items, options);
  if (text !== null) return text;
  // A loose bracket before a link would be read as the link's own.
  const round = items.map((run) =>
    isText(run) ? { ...run, text: run.text.replaceAll("[", "(").replaceAll("]", ")") } : run,
  );
  return exact(round, options) ?? write(items, { reach: "line", choices: 0 }).text;
}

/** One block as the serialiser sees it; null: nothing is left of it. */
type Plain =
  | { type: "heading"; level: 1 | 2 | 3; runs: Item[] }
  | { type: "paragraph"; runs: Item[] }
  | { type: "list"; ordered: boolean; items: Item[][] }
  | { type: "picture"; id: string; alt: string };

/** What a picture's description may hold: one line without the signs that end it. */
export const pictureAlt = (alt: string): string =>
  alt.replaceAll("[", "(").replaceAll("]", ")").replace(/\s+/g, " ").trim();

function plainOf(block: MarkdownBlock): Plain | null {
  switch (block.type) {
    case "picture":
      return { type: "picture", id: block.id.toLowerCase(), alt: pictureAlt(block.alt) };
    case "list": {
      const items = block.items
        .map((item) => trimmed(runsOf(item), "all"))
        .filter((runs) => runs.length > 0);
      return items.length > 0 ? { type: "list", ordered: block.ordered, items } : null;
    }
    case "heading": {
      // A heading is one line.
      const runs = trimmed(runsOf(block.children), "all").map((item) =>
        item === null ? { text: " ", strong: false, em: false, href: null } : item,
      );
      return runs.length > 0 ? { type: "heading", level: block.level, runs: merged(runs) } : null;
    }
    case "paragraph": {
      const runs = trimmed(runsOf(block.children), "after breaks");
      const empty = runs.every((run) => run === null || (isText(run) && run.text.trim() === ""));
      return empty ? null : { type: "paragraph", runs };
    }
  }
}

/** One block as text; empty when nothing is left of it. */
export function serialiseBlock(block: MarkdownBlock, options: WriteOptions = {}): string {
  const plain = plainOf(block);
  switch (plain?.type) {
    case undefined:
      return "";
    case "picture":
      return `![${plain.alt}](picture:${plain.id})`;
    case "heading":
      return `${"#".repeat(plain.level)} ${lineOf(plain.runs, options)}`;
    case "paragraph":
      return lineOf(plain.runs, options);
    case "list":
      return plain.items
        .map((runs, i) => {
          // Numbers have at most three digits.
          const sign = plain.ordered ? `${Math.min(i + 1, 999)}. ` : "- ";
          return sign + lineOf(runs, options).replaceAll("\n", "\n  ");
        })
        .join("\n");
  }
}

/** The tree as Markdown, one empty line between the blocks. */
export function serialiseMarkdown(
  blocks: readonly MarkdownBlock[],
  options: WriteOptions = {},
): string {
  return blocks
    .map((block) => serialiseBlock(block, options))
    .filter(Boolean)
    .join("\n\n");
}

/** Whether two trees say the same: the same words with the same marks in the same blocks. */
export function sameMarkdown(a: readonly MarkdownBlock[], b: readonly MarkdownBlock[]): boolean {
  const plain = (blocks: readonly MarkdownBlock[]) =>
    blocks
      .map(plainOf)
      .filter((block) => block !== null)
      .map((block) =>
        block.type === "picture"
          ? block
          : block.type === "list"
            ? { ...block, items: block.items.map(bare) }
            : { ...block, runs: bare(block.runs) },
      );
  return same(plain(a), plain(b));
}
