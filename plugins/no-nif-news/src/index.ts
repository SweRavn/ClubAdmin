// SPDX-License-Identifier: AGPL-3.0-only
// Norges idrettsforbund's news as a news source (P3.19 part A, ADR 0051 as
// amended for plugin API 1.2.0). www.idrettsforbundet.no publishes no RSS
// or Atom feed, so this reviewed plugin reads the listing page
// (https://www.idrettsforbundet.no/nyheter/). The page is rendered on the
// server: every item is a link `<a href="/nyheter/<year>/<slug>/"
// class="box">` holding a heading (`<h2>`, the title), a date
// ("11. des 2026", Oslo) in an element with the class `opacity-50` and an
// ingress (`<p>`, the summary, cut by the site with "..."). The plugin scans
// these anchors with a small, careful scanner (no HTML parser dependency);
// items that link to other sites (Olympiatoppen, Team Norway, the
// paraidrett pages) are left out, as the plugin may only link to its own
// host. When the page changes so that no item is found, the fetch fails
// (`NewsSourceError`) and the plugin needs a fix.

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

export const NIF_HOST = "www.idrettsforbundet.no";
const ORIGIN = `https://${NIF_HOST}`;
export const NEWS_URL = `${ORIGIN}/nyheter/`;
const TIME_ZONE = "Europe/Oslo";

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  mai: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  okt: 10,
  nov: 11,
  des: 12,
};

/** The attributes of a start tag's source (`<a href="…" class="box">`), names in lower case. */
export function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const attr = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = tag.replace(/^<[a-zA-Z0-9]+/, "").replace(/\/?>$/, "");
  for (let m = attr.exec(inner); m; m = attr.exec(inner)) {
    const name = m[1]!.toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

const hasClass = (attrs: Record<string, string>, name: string) =>
  (attrs.class ?? "").split(/\s+/).includes(name);

/** The anchors with the class `box`: their attributes and inner HTML. */
export function boxes(html: string): { href: string; inner: string }[] {
  const out: { href: string; inner: string }[] = [];
  const start = /<a\b[^>]*>/gi;
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const attrs = attributes(m[0]);
    if (!hasClass(attrs, "box") || !attrs.href) continue;
    const from = m.index + m[0].length;
    const end = html.slice(from).search(/<\/a\s*>/i);
    if (end < 0) break;
    out.push({ href: attrs.href, inner: html.slice(from, from + end) });
    start.lastIndex = from + end;
  }
  return out;
}

/** The inner HTML of the first element `tag` (optionally with a class) in a fragment. */
function firstElement(fragment: string, tag: string, className?: string): string | null {
  const open = new RegExp(`<${tag}\\b[^>]*>`, "gi");
  for (let m = open.exec(fragment); m; m = open.exec(fragment)) {
    if (className && !hasClass(attributes(m[0]), className)) continue;
    const from = m.index + m[0].length;
    const end = fragment.slice(from).search(new RegExp(`</${tag}\\s*>`, "i"));
    return end < 0 ? null : fragment.slice(from, from + end);
  }
  return null;
}

/** "11. des 2026" (Oslo) as midnight in Oslo; null when unreadable. */
export function listingDate(text: string): string | null {
  const m = /^\s*(\d{1,2})\.?\s+([a-zæøå]{3})[a-zæøå]*\.?\s+(\d{4})\s*$/i.exec(text);
  const month = m ? MONTHS[m[2]!.toLowerCase()] : undefined;
  if (!m || !month) return null;
  return zonedDateTime({ year: Number(m[3]), month, day: Number(m[1]) }, TIME_ZONE);
}

/** An item from one anchor; null when it links elsewhere or has no title. */
export function boxItem(box: { href: string; inner: string }): NewsItem | null {
  let url: URL;
  try {
    url = new URL(plainText(box.href), NEWS_URL);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== NIF_HOST || url.port || url.username) {
    return null;
  }
  if (!/^\/nyheter\/\d{4}\/[^/]+\/?$/.test(url.pathname)) return null;
  const heading = firstElement(box.inner, "h2") ?? firstElement(box.inner, "h3");
  const title = heading ? clip(plainText(heading), NEWS_TITLE_MAX) : "";
  if (!title) return null;
  const date = firstElement(box.inner, "div", "opacity-50");
  const paragraph = firstElement(box.inner, "p");
  const summary = paragraph ? plainText(paragraph) : "";
  const link = `${ORIGIN}${url.pathname}`;
  return {
    guid: link,
    title,
    link,
    publishedAt: date ? listingDate(plainText(date)) : null,
    summary: summary ? clip(summary, NEWS_SUMMARY_MAX) : null,
    categories: [],
  };
}

/** The listing's items, newest first as the page lists them (at most 50, no repeats). */
export function parseListing(html: string): NewsItem[] {
  const found = boxes(html);
  if (!found.length) throw new NewsSourceError("listing_not_found");
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const box of found) {
    const item = boxItem(box);
    if (!item || seen.has(item.guid)) continue;
    seen.add(item.guid);
    items.push(item);
    if (items.length === 50) break;
  }
  if (!items.length) throw new NewsSourceError("listing_not_found");
  return items;
}

async function fetchListing(ctx: PluginContext): Promise<{ items: NewsItem[] }> {
  const res = await ctx.http.request(NEWS_URL, { headers: { Accept: "text/html" } });
  if (res.status !== 200) {
    ctx.log.warn("nif_news.http_status", { status: res.status });
    throw new NewsSourceError("http_status");
  }
  return { items: parseListing(res.body) };
}

export const noNifNews = definePlugin({
  manifest: {
    id: "no.nif.news",
    version: "1.0.0",
    publisher: "ClubAdmin",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.2.0",
    capabilities: ["news-source"],
    regions: ["NO"],
    data: [],
    network: [NIF_HOST],
    texts: TEXTS,
  },
  newsSources: {
    sources: [
      {
        key: "nyheter",
        country: "NO",
        name: {
          sv: TEXTS.sv["source.nyheter"]!,
          en: TEXTS.en["source.nyheter"]!,
          nb: TEXTS.nb["source.nyheter"]!,
        },
        url: NEWS_URL,
      },
    ],
    async fetch(ctx, input) {
      if (input.source !== "nyheter") throw new NewsSourceError("unknown_source");
      return fetchListing(ctx);
    },
  },
});
