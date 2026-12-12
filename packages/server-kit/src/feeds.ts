// SPDX-License-Identifier: AGPL-3.0-only
// Feed parsing for watches (P3.19 part A, decisions 1 and 4): RSS 2.0,
// RSS 1.0 (RDF) and Atom 1.0 into the few fields that are kept (title, link,
// publication time, a short plain-text summary, categories). Never the full
// article or its images.
//
// The XML is untrusted: documents whose DOCTYPE has an internal subset or
// that declare entities are refused (no external entities, no entity
// expansion, so no "billion laughs"), and the parser itself expands no
// entities. Text is decoded here: the five XML entities and character
// references, then HTML is removed.

import { XMLParser } from "fast-xml-parser";

export interface FeedItem {
  guid: string;
  title: string;
  link: string;
  publishedAt: Date | null;
  summary: string | null;
  categories: string[];
}

export interface ParsedFeed {
  title: string | null;
  link: string | null;
  items: FeedItem[];
}

export class FeedParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FeedParseError";
  }
}

export const FEED_LIMITS = {
  items: 200,
  guid: 500,
  title: 300,
  summary: 500,
  categories: 10,
  category: 60,
} as const;

// --- Text ------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  shy: "",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  deg: "°",
  times: "×",
  aring: "å",
  Aring: "Å",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  oslash: "ø",
  Oslash: "Ø",
  aelig: "æ",
  AElig: "Æ",
  uuml: "ü",
  Uuml: "Ü",
  eacute: "é",
  Eacute: "É",
  egrave: "è",
  aacute: "á",
  agrave: "à",
  ccedil: "ç",
  szlig: "ß",
};

const XML_ENTITIES = new Set(["amp", "lt", "gt", "quot", "apos"]);

function codePoint(value: number): string {
  return Number.isInteger(value) &&
    value > 0 &&
    value <= 0x10ffff &&
    !(value >= 0xd800 && value <= 0xdfff)
    ? String.fromCodePoint(value)
    : "�";
}

/** Decodes character references and named entities (all HTML ones above, or only XML's five). */
function decodeEntities(text: string, xmlOnly = false): string {
  return text.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/g,
    (whole, ref: string) => {
      if (ref.startsWith("#x") || ref.startsWith("#X"))
        return codePoint(Number.parseInt(ref.slice(2), 16));
      if (ref.startsWith("#")) return codePoint(Number.parseInt(ref.slice(1), 10));
      if (xmlOnly && !XML_ENTITIES.has(ref)) return whole;
      return NAMED_ENTITIES[ref] ?? whole;
    },
  );
}

/** Cuts text at `max` characters on a word boundary, ending with "…". */
function cut(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const head = chars.slice(0, Math.max(0, max - 1)).join("");
  const space = head.search(/\s\S*$/);
  const at = space > head.length / 2 ? head.slice(0, space) : head;
  return `${at.replace(/[\s,.;:–—-]+$/u, "")}…`;
}

/**
 * HTML to plain text: scripts, styles and comments removed, tags removed,
 * entities decoded, whitespace collapsed, cut at `max` characters (default
 * 500) on a word boundary with "…".
 */
export function plainSummary(html: string, max: number = FEED_LIMITS.summary): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|iframe|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
    .replace(/<!\[CDATA\[|\]\]>/g, " ");
  const decoded = decodeEntities(text)
    // Control characters (from character references) are dropped.
    // eslint-disable-next-line no-control-regex -- removing them is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cut(decoded, max);
}

/**
 * The text of an element whose raw inner XML was kept (stop node): CDATA
 * sections verbatim, the rest with XML entities decoded. The result may be
 * HTML (escaped or CDATA content, Atom's xhtml), so callers run it through
 * plainSummary.
 */
function rawText(raw: string): string {
  let out = "";
  let rest = raw;
  for (;;) {
    const start = rest.indexOf("<![CDATA[");
    if (start < 0) return out + decodeEntities(rest, true);
    const end = rest.indexOf("]]>", start + 9);
    out += decodeEntities(rest.slice(0, start), true);
    if (end < 0) return out + rest.slice(start + 9);
    out += rest.slice(start + 9, end);
    rest = rest.slice(end + 3);
  }
}

// --- XML -------------------------------------------------------------------

/** Elements read as text; their inner XML is kept raw and decoded by rawText. */
const TEXT_ELEMENTS = ["title", "description", "summary", "content", "encoded", "subtitle"];

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  processEntities: false,
  htmlEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  cdataPropName: "#cdata",
  stopNodes: TEXT_ELEMENTS.map((name) => `*.${name}`),
  isArray: (name) => ["item", "entry", "link", "category", "subject", "guid", "id"].includes(name),
});

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** The text of a plain element (no stop node): CDATA and text, entities decoded. */
function textOf(value: unknown): string {
  if (typeof value === "string") return decodeEntities(value, true);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (isNode(value)) {
    const text = typeof value["#text"] === "string" ? decodeEntities(value["#text"], true) : "";
    return text + asArray(value["#cdata"]).map(String).join("");
  }
  return "";
}

/** The raw inner XML of a stop node (with or without attributes). */
function rawOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (isNode(value) && typeof value["#text"] === "string") return value["#text"];
  return "";
}

function attr(value: unknown, name: string): string | null {
  return isNode(value) && typeof value[`@${name}`] === "string"
    ? (value[`@${name}`] as string)
    : null;
}

/** An element's text as plain text, cut at max. */
function plain(value: unknown, max: number): string | null {
  const text = plainSummary(rawText(rawOf(asArray(value)[0])), max);
  return text || null;
}

function absoluteLink(link: string, baseUrl: string | undefined): string | null {
  const trimmed = link.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
}

// --- Dates -----------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ZONES: Record<string, number> = {
  UT: 0,
  UTC: 0,
  GMT: 0,
  Z: 0,
  EST: -5 * 60,
  EDT: -4 * 60,
  CST: -6 * 60,
  CDT: -5 * 60,
  MST: -7 * 60,
  MDT: -6 * 60,
  PST: -8 * 60,
  PDT: -7 * 60,
  WET: 0,
  WEST: 60,
  CET: 60,
  CEST: 2 * 60,
  MET: 60,
  MEST: 2 * 60,
  EET: 2 * 60,
  EEST: 3 * 60,
};

const RFC822 =
  /^(?:[A-Za-z]{2,9},?\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{2}:?\d{2}|[A-Za-z]{1,5})?$/;
const ISO8601 =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;

function offsetMinutes(zone: string | undefined): number | null {
  if (!zone) return 0;
  const numeric = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (numeric) {
    const minutes = Number(numeric[2]) * 60 + Number(numeric[3]);
    return numeric[1] === "-" ? -minutes : minutes;
  }
  return ZONES[zone.toUpperCase()] ?? null;
}

function fromParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offset: number | null,
): Date | null {
  if (offset === null) return null;
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60)
    return null;
  const date = new Date(
    Date.UTC(year, month, day, hour, minute, Math.min(second, 59)) - offset * 60_000,
  );
  if (Number.isNaN(date.getTime()) || new Date(Date.UTC(year, month, day)).getUTCDate() !== day)
    return null;
  return date;
}

/** RFC 822/1123 and ISO 8601 dates; anything else is null. */
export function parseFeedDate(value: string): Date | null {
  const text = value.trim().replace(/\s+/g, " ");
  const rfc = RFC822.exec(text);
  if (rfc) {
    const month = MONTHS.indexOf((rfc[2] ?? "").toLowerCase());
    let year = Number(rfc[3]);
    if ((rfc[3] ?? "").length === 2) year += year < 50 ? 2000 : 1900;
    return fromParts(
      year,
      month,
      Number(rfc[1]),
      Number(rfc[4]),
      Number(rfc[5]),
      Number(rfc[6] ?? 0),
      offsetMinutes(rfc[7]),
    );
  }
  const iso = ISO8601.exec(text);
  if (iso) {
    return fromParts(
      Number(iso[1]),
      Number(iso[2]) - 1,
      Number(iso[3]),
      Number(iso[4] ?? 0),
      Number(iso[5] ?? 0),
      Number(iso[6] ?? 0),
      offsetMinutes(iso[7]),
    );
  }
  return null;
}

// --- Feeds -----------------------------------------------------------------

/** RSS `<link>` text, else Atom-style `<link href>` (rel alternate or none). */
function linkOf(node: Node, baseUrl: string | undefined): string | null {
  const links = asArray(node.link);
  for (const link of links) {
    if (isNode(link) && attr(link, "href") !== null) continue;
    const absolute = absoluteLink(textOf(link), baseUrl);
    if (absolute) return absolute;
  }
  const hrefs = links.filter((link) => attr(link, "href") !== null);
  const preferred = [
    ...hrefs.filter((link) => (attr(link, "rel") ?? "alternate") === "alternate"),
    ...hrefs.filter((link) => (attr(link, "rel") ?? "alternate") !== "self"),
  ];
  for (const link of preferred) {
    const absolute = absoluteLink(attr(link, "href") ?? "", baseUrl);
    if (absolute) return absolute;
  }
  return null;
}

function categoriesOf(node: Node): string[] {
  const values = [...asArray(node.category), ...asArray(node.subject)].map((category) =>
    plainSummary(
      attr(category, "label") ?? attr(category, "term") ?? textOf(category),
      FEED_LIMITS.category,
    ),
  );
  return [...new Set(values.filter(Boolean))].slice(0, FEED_LIMITS.categories);
}

function itemOf(node: Node, baseUrl: string | undefined): FeedItem | null {
  const link = linkOf(node, baseUrl);
  if (!link) return null;
  const guid =
    [...asArray(node.guid), ...asArray(node.id)]
      .map((value) => textOf(value).trim())
      .find(Boolean) ?? link;
  const summary = plain(
    node.description ?? node.summary ?? node.content ?? node.encoded,
    FEED_LIMITS.summary,
  );
  const title =
    plain(node.title, FEED_LIMITS.title) ??
    (summary ? plainSummary(summary, FEED_LIMITS.title) : link);
  const dateText = [
    node.pubDate,
    node.published,
    node.date,
    node.issued,
    node.updated,
    node.modified,
  ]
    .map((value) => textOf(asArray(value)[0]).trim())
    .find(Boolean);
  return {
    guid: Array.from(guid).slice(0, FEED_LIMITS.guid).join(""),
    title: title.slice(0, FEED_LIMITS.title),
    link,
    publishedAt: dateText ? parseFeedDate(dateText) : null,
    summary,
    categories: categoriesOf(node),
  };
}

/** Refuses DTDs that could define entities (external or expanding ones). */
function refuseEntityDeclarations(xml: string): void {
  if (/<!ENTITY/i.test(xml)) throw new FeedParseError("entity declarations are not allowed");
  const doctype = /<!DOCTYPE\b[^>[]*(\[)?/i.exec(xml);
  if (doctype?.[1]) throw new FeedParseError("an internal DTD subset is not allowed");
}

/**
 * Parses an RSS 2.0, RSS 1.0 (RDF) or Atom 1.0 document. Relative links are
 * resolved against `baseUrl` (the feed's URL); items without an http(s)
 * link are skipped; at most 200 items.
 */
export function parseFeed(xml: string, baseUrl?: string): ParsedFeed {
  refuseEntityDeclarations(xml);
  let document: Node;
  try {
    document = parser.parse(xml.replace(/^\uFEFF/, "")) as Node;
  } catch (error) {
    throw new FeedParseError("the document is not well-formed XML", { cause: error });
  }

  let channel: Node;
  let items: unknown[];
  if (isNode(document.rss)) {
    channel = isNode(document.rss.channel) ? document.rss.channel : {};
    items = asArray(channel.item);
  } else if (isNode(document.RDF)) {
    channel = isNode(document.RDF.channel) ? document.RDF.channel : {};
    items = asArray(document.RDF.item);
  } else if (isNode(document.feed)) {
    channel = document.feed;
    items = asArray(channel.entry);
  } else {
    throw new FeedParseError("the document is not an RSS or Atom feed");
  }

  const feedLink = linkOf(channel, baseUrl);
  const result: FeedItem[] = [];
  for (const node of items) {
    if (result.length >= FEED_LIMITS.items) break;
    if (!isNode(node)) continue;
    const item = itemOf(node, feedLink && !baseUrl ? feedLink : baseUrl);
    if (item) result.push(item);
  }
  return { title: plain(channel.title, FEED_LIMITS.title), link: feedLink, items: result };
}
