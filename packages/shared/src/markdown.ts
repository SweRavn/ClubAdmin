// SPDX-License-Identifier: AGPL-3.0-only
// The shared, safe Markdown subset (P2.3, ADR 0053; P2.4 reuses it): text is
// parsed into a small tree that the web and the app render with their own
// elements. No raw HTML ever: everything is text. Supported: paragraphs
// (blank lines separate them, single line breaks are kept), bullet lists
// (`- ` or `* `), numbered lists (`1. `), **strong**, *emphasis* (or
// _emphasis_), links `[text](url)` and bare `https://` addresses. Links are
// only `https:` and `mailto:`; anything else stays text. Email is sent as
// plain text, so the Markdown source reads as it is written.
//
// P2.4 adds headings (`#` to `###`, for statutes and minutes) and, only when
// asked for (`{ settings: true }`: governing documents), settings markers
// `{{setting key = value}}` (ADR 0037): adopting the text records those
// values as the club's board decisions. Elsewhere a marker is plain text.
//
// P3.14 adds, only for the help pages (`{ help: true }`, packages/help):
// links between them `[text](help:page#section)`, section names on headings
// `## Heading {#section}`, pictures by the ID of a screenshot, alone on
// their line, `![what it shows](shot:id)`, and a note "worth knowing", the
// lines of which start with `> `. Elsewhere all of these are plain text.
//
// P3.28 adds, only where the text can have pictures (`{ pictures: true }`,
// ADR 0088): a picture alone on its line, `![what it shows](picture:<uuid>)`.
// Whoever stores the text checks that the pictures are its own. The way back
// from the tree to text is markdown-write.ts.

type InlineOf<Extra> =
  | { type: "text"; text: string }
  | { type: "strong"; children: InlineOf<Extra>[] }
  | { type: "em"; children: InlineOf<Extra>[] }
  | { type: "link"; href: string; children: InlineOf<Extra>[] }
  | { type: "break" }
  | Extra;

type BlockOf<Inline> =
  { type: "paragraph"; children: Inline[] } | { type: "list"; ordered: boolean; items: Inline[][] };

/** A settings marker (governing documents only): the registry key and the value as written. */
interface SettingMarker {
  type: "setting";
  key: string;
  value: string;
}

export type MarkdownInline = InlineOf<SettingMarker>;

/** A picture of the text's own, by its ID; `alt` says what it shows and may be empty. */
export interface MarkdownPicture {
  type: "picture";
  id: string;
  alt: string;
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; children: MarkdownInline[] }
  | BlockOf<MarkdownInline>
  /** Only with `{ pictures: true }`. */
  | MarkdownPicture;

/** A link to another help page, or to a section of it (`page` is null: of the same page). */
export interface HelpLink {
  type: "help";
  page: string | null;
  section: string | null;
  children: HelpInline[];
}
export type HelpInline = InlineOf<HelpLink>;

export type HelpBlock =
  | { type: "heading"; level: 1 | 2 | 3; section: string | null; children: HelpInline[] }
  | BlockOf<HelpInline>
  /** "Worth knowing": a few lines that stand out. */
  | { type: "note"; children: HelpInline[] }
  /** A screenshot by its ID; `alt` says what it shows. */
  | { type: "picture"; id: string; alt: string };

type AnyInline = InlineOf<SettingMarker | HelpLink>;
type AnyBlock =
  | { type: "heading"; level: 1 | 2 | 3; section?: string | null; children: AnyInline[] }
  | BlockOf<AnyInline>
  | { type: "note"; children: AnyInline[] }
  | MarkdownPicture;

/** Whether a link target is allowed (https or mailto). */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:") return url.toString();
    if (url.protocol === "mailto:" && /^mailto:[^\s<>"]+@[^\s<>"]+$/i.test(trimmed)) return trimmed;
  } catch {
    return null;
  }
  return null;
}

export interface MarkdownOptions {
  /** Parse settings markers (governing documents). */
  settings?: boolean;
  /** Parse pictures alone on their line (texts with pictures of their own, ADR 0088). */
  pictures?: boolean;
  /** Parse the help pages' additions (packages/help only). */
  help?: boolean;
}

const HELP_ID = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const HELP_HREF = new RegExp(`^help:(${HELP_ID})?(?:#(${HELP_ID}))?$`);
const HELP_SECTION = new RegExp(`^(.*\\S)\\s+\\{#(${HELP_ID})\\}$`);
const HELP_PICTURE = new RegExp(`^!\\[([^\\]\\n]+)\\]\\(shot:(${HELP_ID})\\)$`);
const PICTURE =
  /^!\[([^\]\n]*)\]\(picture:([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})\)\s*$/;
const HELP_NOTE = /^>\s?(.*)$/;
const SETTING_MARKER = /^\{\{setting\s+([a-z][a-z0-9_]{0,63})\s*=\s*([^{}\n]{0,500}?)\s*\}\}/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;

/** Parses the inline syntax of one line (or several joined by breaks). */
export function parseInline(text: string, options: MarkdownOptions & { help: true }): HelpInline[];
export function parseInline(text: string, options?: MarkdownOptions): MarkdownInline[];
export function parseInline(
  text: string,
  options: MarkdownOptions = {},
): (MarkdownInline | HelpInline)[] {
  return inlines(text, options) as (MarkdownInline | HelpInline)[];
}

function inlines(text: string, options: MarkdownOptions): AnyInline[] {
  const out: AnyInline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) out.push({ type: "text", text: buffer });
    buffer = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    if (rest.startsWith("\n")) {
      flush();
      out.push({ type: "break" });
      i += 1;
      continue;
    }
    if (rest.startsWith("**")) {
      const end = rest.indexOf("**", 2);
      if (end > 2) {
        flush();
        out.push({ type: "strong", children: inlines(rest.slice(2, end), options) });
        i += end + 2;
        continue;
      }
    }
    if (options.settings && rest.startsWith("{{setting")) {
      const setting = SETTING_MARKER.exec(rest);
      if (setting) {
        flush();
        out.push({ type: "setting", key: setting[1]!, value: setting[2]! });
        i += setting[0].length;
        continue;
      }
    }
    const marker = rest[0];
    // An underscore inside a word (snake_case, an address) is text, as in CommonMark.
    const intraword = (at: number) => /[\p{L}\p{N}]/u.test(text[at] ?? "");
    if (
      (marker === "*" || (marker === "_" && !intraword(i - 1))) &&
      rest[1] !== marker &&
      rest[1] !== " "
    ) {
      const end = rest.indexOf(marker, 1);
      if (end > 1 && rest[end - 1] !== " " && (marker === "*" || !intraword(i + end + 1))) {
        flush();
        out.push({ type: "em", children: inlines(rest.slice(1, end), options) });
        i += end + 1;
        continue;
      }
    }
    if (marker === "[") {
      const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(rest);
      if (link) {
        const href = safeHref(link[2]!);
        const help = options.help && link[2] !== "help:" ? HELP_HREF.exec(link[2]!) : null;
        flush();
        if (help) {
          out.push({
            type: "help",
            page: help[1] ?? null,
            section: help[2] ?? null,
            children: inlines(link[1]!, options) as HelpInline[],
          });
        } else if (href) out.push({ type: "link", href, children: inlines(link[1]!, options) });
        else out.push({ type: "text", text: link[1]! });
        i += link[0].length;
        continue;
      }
    }
    if (rest.startsWith("https://") && (i === 0 || /\s|\(/.test(text[i - 1]!))) {
      const bare = /^https:\/\/[^\s<>()]+[^\s<>().,;:!?]/.exec(rest);
      const href = bare ? safeHref(bare[0]) : null;
      if (bare && href) {
        flush();
        out.push({ type: "link", href, children: [{ type: "text", text: bare[0] }] });
        i += bare[0].length;
        continue;
      }
    }
    buffer += rest[0];
    i += 1;
  }
  flush();
  return out;
}

/** Parses text into blocks (headings, paragraphs and lists). */
export function parseMarkdown(
  source: string,
  options: MarkdownOptions & { help: true },
): HelpBlock[];
export function parseMarkdown(source: string, options?: MarkdownOptions): MarkdownBlock[];
export function parseMarkdown(
  source: string,
  options: MarkdownOptions = {},
): MarkdownBlock[] | HelpBlock[] {
  return blocksOf(linesOf(source), options).map(({ block }) => block) as
    MarkdownBlock[] | HelpBlock[];
}

/** A block with the text it was read from, and what stood between it and the block before. */
export interface MarkdownPart {
  block: MarkdownBlock;
  text: string;
  before: string;
}

/** As parseMarkdown, for the editor: a block nobody changed is written back as it was. */
export function markdownParts(
  source: string,
  options: Omit<MarkdownOptions, "help"> = {},
): MarkdownPart[] {
  const lines = linesOf(source);
  let next = 0;
  return blocksOf(lines, options).map(({ block, first, last }) => {
    const text = lines.slice(first, last + 1).join("\n");
    const before = lines.slice(next, first).map((line) => `${line}\n`);
    // The break that ends the line of the block before.
    const gap = `${next > 0 ? "\n" : ""}${before.join("")}`;
    next = last + 1;
    return { block: block as MarkdownBlock, text, before: gap };
  });
}

const linesOf = (source: string) => source.replace(/\r\n?/g, "\n").split("\n");

/** The blocks with their first and last line. */
function blocksOf(
  lines: readonly string[],
  options: MarkdownOptions,
): { block: AnyBlock; first: number; last: number }[] {
  const found: { block: AnyBlock; first: number; last: number }[] = [];
  // The lines of the block being read.
  let first = -1;
  let last = -1;
  const blocks = {
    push(block: AnyBlock) {
      found.push({ block, first, last });
      first = -1;
    },
  };
  /** The line belongs to the block being read, or begins one. */
  const take = (at: number) => {
    if (first < 0) first = at;
    last = at;
  };
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let note: string[] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", children: inlines(paragraph.join("\n"), options) });
    }
    paragraph = [];
  };
  const endList = () => {
    if (list) {
      blocks.push({
        type: "list",
        ordered: list.ordered,
        items: list.items.map((item) => inlines(item, options)),
      });
    }
    list = null;
  };
  const endNote = () => {
    if (note.length > 0) {
      blocks.push({ type: "note", children: inlines(note.join("\n"), options) });
    }
    note = [];
  };
  for (const [at, raw] of lines.entries()) {
    const line = raw.replace(/\s+$/, "");
    if (options.help) {
      const noted = HELP_NOTE.exec(line);
      const picture = noted ? null : HELP_PICTURE.exec(line);
      if (noted || picture) {
        endParagraph();
        endList();
      }
      if (noted) {
        take(at);
        note.push(noted[1]!);
        continue;
      }
      endNote();
      if (picture) {
        take(at);
        blocks.push({ type: "picture", id: picture[2]!, alt: picture[1]! });
        continue;
      }
    }
    const picture = options.pictures ? PICTURE.exec(line) : null;
    if (picture) {
      endParagraph();
      endList();
      take(at);
      blocks.push({ type: "picture", id: picture[2]!.toLowerCase(), alt: picture[1]!.trim() });
      continue;
    }
    const heading = HEADING.exec(line);
    const bullet = heading ? null : BULLET.exec(line);
    const numbered = heading || bullet ? null : NUMBERED.exec(line);
    if (line.trim() === "") {
      endParagraph();
      endList();
    } else if (heading) {
      endParagraph();
      endList();
      const level = heading[1]!.length as 1 | 2 | 3;
      const title = heading[2]!.trim();
      take(at);
      const named = options.help ? HELP_SECTION.exec(title) : null;
      blocks.push({
        type: "heading",
        level,
        ...(options.help ? { section: named?.[2] ?? null } : {}),
        children: inlines(named?.[1] ?? title, options),
      });
    } else if (bullet || numbered) {
      endParagraph();
      const ordered = numbered !== null;
      if (list && list.ordered !== ordered) endList();
      take(at);
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]!);
    } else if (list && /^\s{2,}\S/.test(raw)) {
      // An indented line continues the list item.
      take(at);
      list.items[list.items.length - 1] += `\n${line.trim()}`;
    } else {
      endList();
      take(at);
      paragraph.push(line);
    }
  }
  endParagraph();
  endList();
  endNote();
  return found;
}

/** The text without markup (previews, search; push never uses it); a picture is its description. */
export function markdownToPlain(
  source: string,
  options: Omit<MarkdownOptions, "help"> = {},
): string {
  const inline = (nodes: MarkdownInline[]): string =>
    nodes
      .map((n) =>
        n.type === "text"
          ? n.text
          : n.type === "break"
            ? " "
            : n.type === "setting"
              ? n.value
              : inline(n.children),
      )
      .join("");
  return parseMarkdown(source, options)
    .map((b) =>
      b.type === "list"
        ? b.items.map((i) => inline(i)).join(" · ")
        : b.type === "picture"
          ? b.alt
          : inline(b.children),
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The settings markers of a governing document's text, in order. */
export function settingMarkers(source: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const walk = (nodes: readonly MarkdownInline[]) => {
    for (const n of nodes) {
      if (n.type === "setting") out.push({ key: n.key, value: n.value });
      else if (n.type === "strong" || n.type === "em" || n.type === "link") walk(n.children);
    }
  };
  for (const block of parseMarkdown(source, { settings: true })) {
    if (block.type === "list") block.items.forEach(walk);
    else if (block.type !== "picture") walk(block.children);
  }
  return out;
}

/** The pictures a text refers to, each once, in order, with the first description there is. */
export function pictureReferences(source: string): { id: string; alt: string }[] {
  const found = new Map<string, string>();
  // Most texts have none: they are not parsed.
  if (!source.includes("](picture:")) return [];
  for (const block of parseMarkdown(source, { pictures: true })) {
    if (block.type === "picture") found.set(block.id, found.get(block.id) || block.alt);
  }
  return [...found].map(([id, alt]) => ({ id, alt }));
}

/**
 * The text with its pictures' IDs exchanged (a copy with pictures of its
 * own); everything else is as it was, to the byte. A picture that is not in
 * the map keeps its ID: whoever copies the pictures has all of them.
 */
export function remapPictures(source: string, ids: ReadonlyMap<string, string>): string {
  return source
    .split(/(\r\n?|\n)/)
    .map((line) => {
      const id = PICTURE.exec(line)?.[2];
      const to = id && ids.get(id.toLowerCase());
      return to ? line.replace(`](picture:${id})`, `](picture:${to})`) : line;
    })
    .join("");
}
