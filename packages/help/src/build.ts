// SPDX-License-Identifier: AGPL-3.0-only
// From the Markdown files in content/<locale>/<page>.md to what is served
// (P3.14; Node only). `readHelp` reads the files, `helpProblems` says what
// is wrong with them, `buildHelp` makes the pages and the index.
//
// A file starts with its front matter, between two lines of `---`:
//
//   id: take-attendance          the file's name; the same in every language
//   title: Så tar du närvaro
//   summary: One sentence.
//   guides: leader 40            guides it is in, and its place there
//   permissions: a.b, c.d        any one of them is enough; leave out: everyone
//   screens: /me/tasks           the web's pages it is about, as in src/app
//   keywords: lista, frånvaro    other words people search for (optional)
//   related: answer-activity     pages worth reading next (optional)
//   updated: 2026-12-24
//
// The text is the shared Markdown with the help's additions
// (packages/shared/src/markdown.ts). Words on buttons and headings of the
// apps are quoted exactly, in the language's quotation marks (”…”, “…”, «…»).

import { readdirSync, readFileSync } from "node:fs";

import { type Catalogue, type Locale, SUPPORTED_LOCALES, templates } from "@laganda/i18n";
import {
  type HelpBlock,
  type HelpInline,
  isPermission,
  parseMarkdown,
  PRODUCT_NAME,
} from "@laganda/shared";

import { HELP_GUIDE_IDS, HELP_GUIDES, type HelpGuideId, isHelpGuide } from "./guides.ts";
import type { HelpBuild, HelpIndex, HelpPage, HelpPageBlock } from "./types.ts";

export const CONTENT_DIR = new URL("../content/", import.meta.url);

/** Fields that say the same in every language; title, summary and keywords are translated. */
const SHARED_FIELDS = ["guides", "permissions", "screens", "related", "updated"] as const;
const REQUIRED_FIELDS = ["id", "title", "summary", "guides", "screens", "updated"] as const;
const FIELDS: readonly string[] = [
  "id",
  "title",
  "summary",
  "guides",
  "permissions",
  "screens",
  "keywords",
  "related",
  "updated",
];

export interface HelpSource {
  locale: Locale;
  /** The file's name without `.md`. */
  id: string;
  fields: Readonly<Record<string, string>>;
  /** The text after the front matter. */
  body: string;
  blocks: HelpBlock[];
}

export type HelpSources = Readonly<Record<Locale, readonly HelpSource[]>>;

const listOf = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** "leader 40" → the guide and the page's place in it. */
const guidesOf = (source: HelpSource): { id: string; place: number }[] =>
  listOf(source.fields.guides).map((entry) => {
    const [, id = entry, place = "NaN"] = /^(\S+)\s+(\d+)$/.exec(entry) ?? [];
    return { id, place: Number(place) };
  });

export const screensOf = (source: HelpSource): string[] => listOf(source.fields.screens);

/** One file's text; throws when it has no front matter. */
export function parseHelpFile(locale: Locale, id: string, text: string): HelpSource {
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n?/g, "\n"));
  if (!parts) throw new Error(`${locale}/${id}.md: no front matter`);
  const fields: Record<string, string> = {};
  for (const line of parts[1]!.split("\n")) {
    const field = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!field) throw new Error(`${locale}/${id}.md: not a field: ${line}`);
    fields[field[1]!] = field[2]!.trim();
  }
  const body = parts[2]!;
  return { locale, id, fields, body, blocks: parseMarkdown(body, { help: true }) };
}

export function readHelp(directory: URL = CONTENT_DIR): HelpSources {
  const read = (locale: Locale) => {
    const files = new URL(`${locale}/`, directory);
    return readdirSync(files)
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map((name) =>
        parseHelpFile(locale, name.slice(0, -3), readFileSync(new URL(name, files), "utf8")),
      );
  };
  return Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, read(l)])) as unknown as HelpSources;
}

const plainText = (nodes: readonly HelpInline[]): string =>
  nodes
    .map((n) => (n.type === "text" ? n.text : n.type === "break" ? " " : plainText(n.children)))
    .join("");

const sectionsOf = (source: Pick<HelpSource, "blocks">): { id: string; title: string }[] =>
  source.blocks.flatMap((b) =>
    b.type === "heading" && b.section ? [{ id: b.section, title: plainText(b.children) }] : [],
  );

function linksOf(source: HelpSource): { page: string | null; section: string | null }[] {
  const found: { page: string | null; section: string | null }[] = [];
  const walk = (nodes: readonly HelpInline[]) => {
    for (const n of nodes) {
      if (n.type === "help") found.push({ page: n.page, section: n.section });
      if ("children" in n) walk(n.children);
    }
  };
  for (const b of source.blocks) {
    if (b.type === "list") b.items.forEach(walk);
    else if (b.type !== "picture") walk(b.children);
  }
  return found;
}

const picturesOf = (source: HelpSource): string[] =>
  source.blocks.flatMap((b) => (b.type === "picture" ? [b.id] : []));

function messagesOf(catalogue: Catalogue, found = new Set<string>()): Set<string> {
  for (const value of Object.values(catalogue)) {
    if (typeof value === "string") found.add(value);
    else messagesOf(value, found);
  }
  return found;
}

/** A permission's name as the role editor shows it; undefined when no club can give it. */
function permissionName(locale: Locale, permission: string): string | undefined {
  const entry = (templates[locale].permissionCatalogue as Catalogue).permissions as Catalogue;
  const own = entry[permission.replaceAll(".", "_")];
  return typeof own === "object" && typeof own.name === "string" ? own.name : undefined;
}

const QUOTES: Record<Locale, RegExp> = { sv: /”([^”]+)”/g, en: /“([^”]+)”/g, nb: /«([^»]+)»/g };
const ALL_QUOTES: Record<Locale, RegExp> = { sv: /["“„«»]/, en: /["„«»]/, nb: /["“”„]/ };

function problemsOf(source: HelpSource, sources: HelpSources, messages: Set<string>): string[] {
  const { locale, fields, blocks } = source;
  const found: string[] = [];
  for (const name of Object.keys(fields)) {
    if (!FIELDS.includes(name)) found.push(`unknown field: ${name}`);
  }
  for (const name of REQUIRED_FIELDS) if (!fields[name]) found.push(`${name} is missing`);
  if (fields.id !== source.id) found.push(`id is not the file's name: ${fields.id}`);
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(source.id)) found.push("not a page ID");
  if ((fields.title ?? "").length > 70) found.push("the title is over 70 characters");
  if ((fields.summary ?? "").length > 160) found.push("the summary is over 160 characters");
  const day = new Date(`${fields.updated}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== fields.updated) {
    found.push(`updated is not a day: ${fields.updated}`);
  }
  for (const guide of guidesOf(source)) {
    if (!isHelpGuide(guide.id)) found.push(`unknown guide: ${guide.id}`);
    else if (Number.isNaN(guide.place)) found.push(`no place in the guide: ${guide.id}`);
  }
  for (const permission of listOf(fields.permissions)) {
    if (!isPermission(permission)) found.push(`unknown permission: ${permission}`);
    else if (permissionName(locale, permission) === undefined) {
      found.push(`a permission that a club cannot give: ${permission}`);
    }
  }

  const page = (id: string) => sources[locale].find((s) => s.id === id);
  for (const id of listOf(fields.related)) {
    if (!page(id) || id === source.id) found.push(`related: no other page ${id}`);
  }
  for (const link of linksOf(source)) {
    const target = link.page === null ? source : page(link.page);
    if (!target) found.push(`link to a page that does not exist: ${link.page}`);
    else if (link.section && !sectionsOf(target).some((s) => s.id === link.section)) {
      found.push(`link to a section that does not exist: ${target.id}#${link.section}`);
    }
  }
  const sections = new Set<string>();
  for (const block of blocks) {
    if (block.type !== "heading") continue;
    const title = plainText(block.children);
    if (block.level === 1) found.push(`"# ${title}": the title is in the front matter; use ##`);
    if (!block.section) found.push(`a heading without a section name: ${title}`);
    else if (sections.has(block.section)) found.push(`section named twice: ${block.section}`);
    else sections.add(block.section);
  }

  const texts = [fields.title, fields.summary, fields.keywords, source.body].join("\n");
  for (const quoted of texts.matchAll(QUOTES[locale])) {
    if (!messages.has(quoted[1]!)) found.push(`not a text in the apps: ${quoted[0]}`);
  }
  if (ALL_QUOTES[locale].test(texts))
    found.push("quotation marks of another language, or straight");
  if (texts.includes(PRODUCT_NAME)) found.push("the product is written {product}");
  if (/\{product\}\p{L}/u.test(texts)) found.push("{product} is never declined");
  if (/\{(?!product\}|#[a-z0-9-]+\}\s*$)/mu.test(texts)) found.push("a { that means nothing");
  if (/<\/?[a-z]/i.test(texts)) found.push("HTML is shown as text");
  return found;
}

/** What is wrong with the texts, one line each ("sv/chat.md: …"). */
export function helpProblems(sources: HelpSources): string[] {
  const found: string[] = [];
  for (const locale of SUPPORTED_LOCALES) {
    // Without the help's own short texts: they would let any quotation pass.
    const { helpTopics: _, ...catalogue } = templates[locale];
    const messages = messagesOf(catalogue);
    for (const source of sources[locale]) {
      found.push(
        ...problemsOf(source, sources, messages).map((p) => `${locale}/${source.id}.md: ${p}`),
      );
    }
    const guides = new Map<string, string>();
    for (const source of sources[locale]) {
      for (const { id, place } of guidesOf(source)) {
        const other = guides.get(`${id} ${place}`);
        if (other) found.push(`${locale}/${source.id}.md: same place in ${id} as ${other}`);
        guides.set(`${id} ${place}`, source.id);
      }
    }
  }
  // Every language has the same pages, facts, sections and pictures as Swedish.
  const pages = new Set(SUPPORTED_LOCALES.flatMap((l) => sources[l].map((s) => s.id)));
  for (const id of pages) {
    const [first, ...others] = SUPPORTED_LOCALES.map((l) => sources[l].find((s) => s.id === id));
    for (const [i, locale] of SUPPORTED_LOCALES.entries()) {
      if (!sources[locale].some((s) => s.id === id)) found.push(`${locale}/${id}.md is missing`);
      const other = i === 0 ? undefined : others[i - 1];
      if (!first || !other) continue;
      for (const field of SHARED_FIELDS) {
        if (first.fields[field] !== other.fields[field]) {
          found.push(`${locale}/${id}.md: ${field} differs from ${first.locale}`);
        }
      }
      const same = (of: (s: HelpSource) => string[]) => of(first).join() === of(other).join();
      if (!same((s) => sectionsOf(s).map((x) => x.id))) {
        found.push(`${locale}/${id}.md: sections differ from ${first.locale}`);
      }
      if (!same(picturesOf)) found.push(`${locale}/${id}.md: pictures differ from ${first.locale}`);
    }
  }
  return found;
}

export interface BuildOptions {
  /**
   * The size of a screenshot, undefined when there is none yet: the picture
   * is then left out of the page (part D of P3.14 takes the screenshots).
   */
  picture?: (locale: Locale, id: string) => { width: number; height: number } | undefined;
}

/** The pages and indexes; the sources must be without problems. */
export function buildHelp(sources: HelpSources, options: BuildOptions = {}): HelpBuild {
  const build = (locale: Locale): HelpBuild[Locale] => {
    const all = sources[locale];
    const title = (id: string) => all.find((s) => s.id === id)?.fields.title ?? id;
    const pages = all.map((source): HelpPage => ({
      id: source.id,
      locale,
      title: source.fields.title!,
      summary: source.fields.summary!,
      guides: guidesOf(source).map((g) => g.id as HelpGuideId),
      permissions: listOf(source.fields.permissions).map((id) => ({
        id,
        name: permissionName(locale, id) ?? id,
      })),
      related: listOf(source.fields.related).map((id) => ({ id, title: title(id) })),
      updated: source.fields.updated!,
      blocks: source.blocks.flatMap((block): HelpPageBlock[] => {
        if (block.type !== "picture") return [block];
        const size = options.picture?.(locale, block.id);
        return size ? [{ ...block, ...size }] : [];
      }),
    }));
    const texts = (templates[locale].help as Catalogue).guides as Record<
      HelpGuideId,
      { title: string; text: string }
    >;
    const guides = HELP_GUIDE_IDS.map((id): HelpIndex["guides"][number] => ({
      id,
      title: texts[id].title,
      text: texts[id].text,
      permissions: [...HELP_GUIDES[id].permissions],
      pages: all
        .flatMap((s) =>
          guidesOf(s)
            .filter((g) => g.id === id)
            .map((g) => ({ page: s.id, place: g.place })),
        )
        .sort((a, b) => a.place - b.place)
        .map((p) => p.page),
    })).filter((g) => g.pages.length > 0);
    return {
      index: {
        locale,
        guides,
        pages: all.map((source) => ({
          id: source.id,
          title: source.fields.title!,
          summary: source.fields.summary!,
          keywords: listOf(source.fields.keywords),
          sections: sectionsOf(source),
          updated: source.fields.updated!,
        })),
      },
      pages: Object.fromEntries(pages.map((p) => [p.id, p])),
    };
  };
  return Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, build(l)])) as unknown as HelpBuild;
}
