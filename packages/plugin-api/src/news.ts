// SPDX-License-Identifier: AGPL-3.0-only
// The news-source capability (plugin API 1.2.0, P3.19 part A, ADR 0051 as
// amended). Federation news normally comes from RSS or Atom feeds; a site
// without a feed is read by a reviewed plugin per site that parses its news
// listing. Sources are global (the same for every club): the host fetches
// them once for all clubs with a neutral context (no club, no state, no
// secrets) and an HTTP client limited to the manifest's hosts. Items are
// public information about organisations; the host keeps only those that
// pass `newsItemProblems` (invalid ones are dropped, the rest kept).

import { z } from "@clubadmin/shared";

import type { PluginContext } from "./context.ts";

/** At most this many items per fetch (newest first). */
export const MAX_NEWS_ITEMS = 50;
export const NEWS_TITLE_MAX = 300;
export const NEWS_SUMMARY_MAX = 500;

export interface NewsSourceInfo {
  /** Unique within the plugin, e.g. `nyhetsarkiv`. */
  key: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  name: { sv: string; en: string; nb: string };
  /** The human page the items come from (https, on a declared host). */
  url: string;
}

export interface NewsItem {
  /** Stable per item (the article's URL is fine). */
  guid: string;
  /** Plain text, at most 300 characters. */
  title: string;
  /** Absolute https URL on one of the manifest's hosts. */
  link: string;
  /** ISO 8601 date-time with offset; midnight in the source's time zone when only a date is known. */
  publishedAt: string | null;
  /** Plain text, at most 500 characters; null when the listing has none. */
  summary: string | null;
  categories: string[];
}

export interface NewsSources {
  /** The sources this plugin reads (static). */
  sources: readonly NewsSourceInfo[];
  /** The current items of one source, newest first (at most 50). */
  fetch(ctx: PluginContext, input: { source: string }): Promise<{ items: NewsItem[] }>;
}

export const NewsSourceInfoSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    country: z.string().regex(/^[A-Z]{2}$/),
    name: z
      .object({
        sv: z.string().min(1).max(200),
        en: z.string().min(1).max(200),
        nb: z.string().min(1).max(200),
      })
      .strict(),
    url: z.string().max(2000),
  })
  .strict();

export const NewsItemSchema = z
  .object({
    guid: z.string().min(1).max(500),
    title: z.string().min(1).max(NEWS_TITLE_MAX),
    link: z.string().min(1).max(2000),
    publishedAt: z.iso.datetime({ offset: true }).nullable(),
    summary: z.string().max(NEWS_SUMMARY_MAX).nullable(),
    categories: z.array(z.string().min(1).max(100)).max(20),
  })
  .strict();

/** What the host accepts from `fetch` before checking each item. */
export const NewsFetchOutputSchema = z.object({ items: z.array(z.unknown()) }).strict();

/** Whether a URL is https on one of the hosts (no credentials in it). */
export function isHttpsOnHosts(url: string, hosts: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    hosts.includes(parsed.hostname) &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port
  );
}

const TAG = /<\/?[a-zA-Z!][^>]*>/;
const ENTITY = /&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]{2,8});/;
// eslint-disable-next-line no-control-regex -- control characters are what this finds
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** Whether a text is plain: no markup, no undecoded entities, no control characters. */
export function isPlainText(text: string): boolean {
  return !TAG.test(text) && !ENTITY.test(text) && !CONTROL.test(text);
}

/** Problems with one item (empty: the host keeps it). */
export function newsItemProblems(item: unknown, hosts: readonly string[]): string[] {
  const parsed = NewsItemSchema.safeParse(item);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`.trim());
  }
  const problems: string[] = [];
  const { title, link, summary } = parsed.data;
  if (!title.trim()) problems.push("title is empty");
  if (!isPlainText(title)) problems.push("title is not plain text");
  if (summary !== null && !isPlainText(summary)) problems.push("summary is not plain text");
  if (!isHttpsOnHosts(link, hosts)) problems.push("link is not https on a declared host");
  return problems;
}

/** Problems with a fetch's items: too many, repeated guids, and each item's own. */
export function newsItemsProblems(items: readonly unknown[], hosts: readonly string[]): string[] {
  const problems: string[] = [];
  if (items.length > MAX_NEWS_ITEMS)
    problems.push(`${items.length} items, more than ${MAX_NEWS_ITEMS}`);
  const guids = new Set<string>();
  for (const [i, item] of items.entries()) {
    for (const p of newsItemProblems(item, hosts)) problems.push(`[${i}]: ${p}`);
    const guid = (item as { guid?: unknown } | null)?.guid;
    if (typeof guid === "string") {
      if (guids.has(guid)) problems.push(`[${i}]: guid repeated`);
      guids.add(guid);
    }
  }
  return problems;
}

/** The items the host keeps: valid ones, the first of a repeated guid, at most 50. */
export function acceptNewsItems(
  items: readonly unknown[],
  hosts: readonly string[],
): { items: NewsItem[]; dropped: number } {
  const kept: NewsItem[] = [];
  const guids = new Set<string>();
  for (const item of items) {
    if (kept.length >= MAX_NEWS_ITEMS) break;
    if (newsItemProblems(item, hosts).length) continue;
    const valid = NewsItemSchema.parse(item);
    if (guids.has(valid.guid)) continue;
    guids.add(valid.guid);
    kept.push({ ...valid, title: valid.title.trim(), categories: [...valid.categories] });
  }
  return { items: kept, dropped: items.length - kept.length };
}

/** Problems with a plugin's declared sources (checked when the host starts). */
export function newsSourceProblems(
  sources: readonly NewsSourceInfo[],
  network: readonly string[],
): string[] {
  const problems: string[] = [];
  if (!sources.length) problems.push("news-source declares no sources");
  const keys = new Set<string>();
  for (const source of sources) {
    const parsed = NewsSourceInfoSchema.safeParse(source);
    if (!parsed.success) {
      problems.push(`news source ${String(source.key)}: invalid`);
      continue;
    }
    if (keys.has(source.key)) problems.push(`news source ${source.key} is listed twice`);
    keys.add(source.key);
    if (!isHttpsOnHosts(source.url, network)) {
      problems.push(`news source ${source.key}: url is not https on a declared host`);
    }
  }
  return problems;
}

// --- Helpers for plugins that parse a listing ------------------------------------

/**
 * A source could not be read: the site answered with an error or its
 * listing is no longer where the plugin looks (the site changed; the plugin
 * needs a fix). The host logs the name only.
 */
export class NewsSourceError extends Error {
  constructor(code: "http_status" | "listing_not_found" | "unknown_source") {
    super(code);
    this.name = "NewsSourceError";
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  shy: "",
  aring: "å",
  Aring: "Å",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  aelig: "æ",
  AElig: "Æ",
  oslash: "ø",
  Oslash: "Ø",
  eacute: "é",
  Eacute: "É",
  uuml: "ü",
  Uuml: "Ü",
};

/** Decodes HTML character references (numeric and the common named ones). */
export function decodeEntities(text: string): string {
  return text.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z]{2,8});/g, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code =
        ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      return Number.isInteger(code) &&
        code > 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : "";
    }
    return NAMED_ENTITIES[ref] ?? whole;
  });
}

/** A fragment of HTML as plain text: tags and comments removed, entities decoded, spaces collapsed. */
export function plainText(html: string): string {
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  );
  return (
    text
      // eslint-disable-next-line no-control-regex -- control characters are what this removes
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
      .replace(/[<>]/g, " ")
      .replace(/&(?=#?[a-zA-Z0-9]+;)/g, "& ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** A text cut to at most `max` characters, ending with "…" when cut. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The time zone's offset from UTC (minutes) at an instant. */
function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(utcMs))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - utcMs) / 60_000);
}

/**
 * A local date (and time) in a time zone as an ISO 8601 date-time with its
 * offset, e.g. `2026-12-07T00:00:00+01:00`; null for a date that does not exist.
 */
export function zonedDateTime(
  local: { year: number; month: number; day: number; hour?: number; minute?: number },
  timeZone: string,
): string | null {
  const { year, month, day, hour = 0, minute = 0 } = local;
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (
    !Number.isInteger(year) ||
    year < 1000 ||
    year > 9999 ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }
  let offset = offsetMinutes(wall, timeZone);
  offset = offsetMinutes(wall - offset * 60_000, timeZone);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return (
    `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}
