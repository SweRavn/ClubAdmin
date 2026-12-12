// SPDX-License-Identifier: AGPL-3.0-only
// Riksidrottsförbundet's news archive as a news source (P3.19 part A,
// ADR 0051 as amended for plugin API 1.2.0). www.rf.se publishes no RSS or
// Atom feed, so this reviewed plugin reads the archive page
// (https://www.rf.se/nyhetsarkiv), which holds both news (`/nyhetsarkiv/
// nyheter/…`) and press releases (`/nyhetsarkiv/pressmeddelanden/…`).
// The page is a Sitevision page whose news archive app is rendered in the
// browser from a JSON state embedded in the page
// (`AppRegistry.registerInitialState('<id>', {"articles": [...]})`): each
// article has a title, a preamble, a site-relative URI and a local date and
// time ("07 dec 2026 15:26", Europe/Stockholm). The plugin finds the state
// holding `articles` and reads nothing else. When the page changes so that
// no such state is found, the fetch fails (`NewsSourceError`) and the
// plugin needs a fix.

import {
  clip,
  definePlugin,
  NEWS_SUMMARY_MAX,
  NEWS_TITLE_MAX,
  type NewsItem,
  NewsSourceError,
  plainText,
  type PluginContext,
  zonedDateTime,
} from "@clubadmin/plugin-api";

import { TEXTS } from "./texts.ts";

export const RF_HOST = "www.rf.se";
const ORIGIN = `https://${RF_HOST}`;
export const ARCHIVE_URL = `${ORIGIN}/nyhetsarkiv`;
const TIME_ZONE = "Europe/Stockholm";

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  maj: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  okt: 10,
  nov: 11,
  dec: 12,
};

/** The archive's sections as categories (the path segment after /nyhetsarkiv/). */
const SECTIONS: Record<string, string> = {
  nyheter: "Nyheter",
  pressmeddelanden: "Pressmeddelanden",
};

/**
 * The JSON value starting at `start` (an object or array), found by matching
 * brackets outside strings; null when it does not end or is not JSON.
 */
export function jsonAt(text: string, start: number): unknown {
  const open = text[start];
  if (open !== "{" && open !== "[") return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1)) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** The articles of the archive app's initial state; null when the page has none. */
export function archiveArticles(html: string): unknown[] | null {
  const call = /AppRegistry\.registerInitialState\(\s*'[^']*'\s*,\s*/g;
  for (let m = call.exec(html); m; m = call.exec(html)) {
    const state = jsonAt(html, m.index + m[0].length);
    if (state && typeof state === "object" && !Array.isArray(state)) {
      const articles = (state as { articles?: unknown }).articles;
      if (Array.isArray(articles)) return articles as unknown[];
    }
  }
  return null;
}

/** "07 dec 2026 15:26" (Stockholm time) as an ISO date-time; null when unreadable. */
export function articleTime(date: string): string | null {
  const m =
    /^\s*(\d{1,2})\s+([a-zåäö]{3})[a-zåäö]*\.?\s+(\d{4})(?:\s+(\d{1,2}):(\d{2}))?\s*$/i.exec(date);
  const month = m ? MONTHS[m[2]!.toLowerCase()] : undefined;
  if (!m || !month) return null;
  return zonedDateTime(
    {
      year: Number(m[3]),
      month,
      day: Number(m[1]),
      ...(m[4] ? { hour: Number(m[4]), minute: Number(m[5]) } : {}),
    },
    TIME_ZONE,
  );
}

/** The date in an article's path (`/nyhetsarkiv/nyheter/2026-12-07-…`) as Stockholm midnight. */
export function pathDate(path: string): string | null {
  const m = /\/(\d{4})-(\d{2})-(\d{2})-[^/]*$/.exec(path);
  return m
    ? zonedDateTime({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }, TIME_ZONE)
    : null;
}

/** One article as an item; null when it has no title or no link into the archive. */
export function articleItem(article: unknown): NewsItem | null {
  if (!article || typeof article !== "object") return null;
  const a = article as Record<string, unknown>;
  if (typeof a.title !== "string" || typeof a.uri !== "string") return null;
  let url: URL;
  try {
    url = new URL(a.uri, ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== RF_HOST) return null;
  const section = /^\/nyhetsarkiv\/([^/]+)\/[^/]+$/.exec(url.pathname)?.[1];
  if (!section) return null;
  const title = clip(plainText(a.title), NEWS_TITLE_MAX);
  if (!title) return null;
  const summary = typeof a.preamble === "string" ? plainText(a.preamble) : "";
  const link = `${ORIGIN}${url.pathname}`;
  const category = SECTIONS[section];
  return {
    guid: link,
    title,
    link,
    publishedAt:
      (typeof a.date === "string" ? articleTime(a.date) : null) ?? pathDate(url.pathname),
    summary: summary ? clip(summary, NEWS_SUMMARY_MAX) : null,
    categories: category ? [category] : [],
  };
}

/** The archive page's items, newest first as the page lists them (at most 50, no repeats). */
export function parseArchive(html: string): NewsItem[] {
  const articles = archiveArticles(html);
  if (!articles) throw new NewsSourceError("listing_not_found");
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const article of articles) {
    const item = articleItem(article);
    if (!item || seen.has(item.guid)) continue;
    seen.add(item.guid);
    items.push(item);
    if (items.length === 50) break;
  }
  return items;
}

async function fetchArchive(ctx: PluginContext): Promise<{ items: NewsItem[] }> {
  const res = await ctx.http.request(ARCHIVE_URL, { headers: { Accept: "text/html" } });
  if (res.status !== 200) {
    ctx.log.warn("rf_news.http_status", { status: res.status });
    throw new NewsSourceError("http_status");
  }
  return { items: parseArchive(res.body) };
}

export const seRfNews = definePlugin({
  manifest: {
    id: "se.rf.news",
    version: "1.0.0",
    publisher: "ClubAdmin",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.2.0",
    capabilities: ["news-source"],
    regions: ["SE"],
    data: [],
    network: [RF_HOST],
    texts: TEXTS,
  },
  newsSources: {
    sources: [
      {
        key: "nyhetsarkiv",
        country: "SE",
        name: {
          sv: TEXTS.sv["source.nyhetsarkiv"]!,
          en: TEXTS.en["source.nyhetsarkiv"]!,
          nb: TEXTS.nb["source.nyhetsarkiv"]!,
        },
        url: ARCHIVE_URL,
      },
    ],
    async fetch(ctx, input) {
      if (input.source !== "nyhetsarkiv") throw new NewsSourceError("unknown_source");
      return fetchArchive(ctx);
    },
  },
});
