// SPDX-License-Identifier: AGPL-3.0-only
/* eslint-disable @typescript-eslint/require-await -- fake sites answer at once */
// The news-source capability (plugin API 1.2.0, P3.19): the contract
// version, the declared sources, the checks the host applies to items, the
// conformance suite and the helpers for plugins that parse a listing.

import { describe, expect, it } from "vitest";

import {
  acceptNewsItems,
  clip,
  decodeEntities,
  definePlugin,
  type NewsItem,
  newsItemProblems,
  newsItemsProblems,
  plainText,
  PLUGIN_API_VERSION,
  type PluginContext,
  pluginProblems,
  satisfiesApiRange,
  zonedDateTime,
} from "../src/index.ts";
import { checkConformance } from "../src/testing/index.ts";

const HOST = "news.example.org";

const item = (over: Partial<NewsItem> = {}): NewsItem => ({
  guid: `https://${HOST}/a/1`,
  title: "A title",
  link: `https://${HOST}/a/1`,
  publishedAt: "2026-12-07T00:00:00+01:00",
  summary: "A summary.",
  categories: ["News"],
  ...over,
});

const newsPlugin = (items: unknown[], sourceUrl = `https://${HOST}/news`) =>
  definePlugin({
    manifest: {
      id: "org.example.news",
      version: "1.0.0",
      publisher: "Example",
      licence: "AGPL-3.0-only",
      pluginApi: "^1.2.0",
      capabilities: ["news-source"],
      regions: ["SE"],
      data: [],
      network: [HOST],
      texts: { sv: {}, en: {}, nb: {} },
    },
    newsSources: {
      sources: [
        {
          key: "news",
          country: "SE",
          name: { sv: "Nyheter", en: "News", nb: "Nyheter" },
          url: sourceUrl,
        },
      ],
      fetch: async () => ({ items: items as NewsItem[] }),
    },
  });

describe("contract version", () => {
  it("is 1.4.0 and keeps plugins of 1.0 to 1.3 working", () => {
    expect(PLUGIN_API_VERSION).toBe("1.4.0");
    expect(satisfiesApiRange("^1.0.0")).toBe(true);
    expect(satisfiesApiRange("^1.1.0")).toBe(true);
    expect(satisfiesApiRange("^1.2.0")).toBe(true);
    expect(satisfiesApiRange("^1.3.0")).toBe(true);
    expect(satisfiesApiRange("^1.4.0")).toBe(true);
    expect(satisfiesApiRange("^1.5.0")).toBe(false);
  });
});

describe("declared sources", () => {
  it("accepts a plugin with its sources on a declared host", () => {
    expect(pluginProblems(newsPlugin([item()]))).toEqual([]);
  });

  it("refuses the capability without an implementation, and sources off the declared hosts", () => {
    const plugin = newsPlugin([]);
    expect(pluginProblems({ manifest: plugin.manifest })[0]).toMatch(/news-source is declared/);
    expect(pluginProblems(newsPlugin([], "https://elsewhere.example.org/news"))).toContain(
      "news source news: url is not https on a declared host",
    );
    expect(pluginProblems(newsPlugin([], `http://${HOST}/news`))).toContain(
      "news source news: url is not https on a declared host",
    );
    const twice = {
      ...plugin,
      newsSources: {
        ...plugin.newsSources!,
        sources: [...plugin.newsSources!.sources, ...plugin.newsSources!.sources],
      },
    };
    expect(pluginProblems(twice)).toContain("news source news is listed twice");
    const none = { ...plugin, newsSources: { ...plugin.newsSources!, sources: [] } };
    expect(pluginProblems(none)).toContain("news-source declares no sources");
  });
});

describe("items", () => {
  it("accepts a valid item", () => {
    expect(newsItemProblems(item(), [HOST])).toEqual([]);
    expect(
      newsItemProblems(item({ publishedAt: null, summary: null, categories: [] }), [HOST]),
    ).toEqual([]);
  });

  it("refuses links that are not https on a declared host", () => {
    for (const link of [
      `http://${HOST}/a`,
      "https://evil.example.com/a",
      `https://user@${HOST}/a`,
      `https://${HOST}:8443/a`,
      "javascript:alert(1)",
      "/a/1",
    ]) {
      expect(newsItemProblems(item({ link }), [HOST])).toContain(
        "link is not https on a declared host",
      );
    }
  });

  it("refuses empty or long titles, long or marked-up summaries and bad dates", () => {
    expect(newsItemProblems(item({ title: "" }), [HOST])).not.toEqual([]);
    expect(newsItemProblems(item({ title: "   " }), [HOST])).toContain("title is empty");
    expect(newsItemProblems(item({ title: "x".repeat(301) }), [HOST])).not.toEqual([]);
    expect(newsItemProblems(item({ summary: "x".repeat(501) }), [HOST])).not.toEqual([]);
    expect(newsItemProblems(item({ summary: "<p>Hi</p>" }), [HOST])).toContain(
      "summary is not plain text",
    );
    expect(newsItemProblems(item({ summary: "Fish &amp; chips" }), [HOST])).toContain(
      "summary is not plain text",
    );
    expect(newsItemProblems(item({ title: "<b>T</b>" }), [HOST])).toContain(
      "title is not plain text",
    );
    expect(newsItemProblems(item({ publishedAt: "7 Dec 2026" }), [HOST])).not.toEqual([]);
    expect(newsItemProblems({ ...item(), extra: 1 }, [HOST])).not.toEqual([]);
    expect(newsItemProblems(null, [HOST])).not.toEqual([]);
  });

  it("reports too many items and repeated guids", () => {
    const many = Array.from({ length: 51 }, (_, i) =>
      item({ guid: `g${i}`, link: `https://${HOST}/a/${i}` }),
    );
    expect(newsItemsProblems(many, [HOST])).toEqual(["51 items, more than 50"]);
    expect(newsItemsProblems([item(), item()], [HOST])).toEqual(["[1]: guid repeated"]);
  });

  it("keeps the valid ones (the first of a guid, at most 50) and counts the dropped", () => {
    const valid = Array.from({ length: 60 }, (_, i) =>
      item({ guid: `g${i}`, link: `https://${HOST}/a/${i}` }),
    );
    const input = [item({ link: "https://evil.example.com/" }), item(), item(), ...valid];
    const { items, dropped } = acceptNewsItems(input, [HOST]);
    expect(items).toHaveLength(50);
    expect(items[0]).toEqual(item());
    expect(items[1]?.guid).toBe("g0");
    expect(dropped).toBe(input.length - 50);
  });
});

describe("conformance", () => {
  it("passes a plugin with valid items", async () => {
    expect(await checkConformance(newsPlugin([item()]))).toEqual([]);
  });

  it("catches every broken rule", async () => {
    const problems = await checkConformance(
      newsPlugin([
        item(),
        item(),
        item({ guid: "x", link: "http://news.example.org/x" }),
        item({ guid: "y", summary: "<b>bold</b>" }),
      ]),
    );
    expect(problems).toEqual([
      "news.news[1]: guid repeated",
      "news.news[2]: link is not https on a declared host",
      "news.news[3]: summary is not plain text",
    ]);
    expect(await checkConformance(newsPlugin([]))).toEqual(["news.news: no items"]);
    expect(await checkConformance(newsPlugin([]), { news: { allowEmpty: true } })).toEqual([]);
    expect(await checkConformance(newsPlugin([item()]), { news: { sources: ["other"] } })).toEqual([
      "news.other: not a declared source",
    ]);
  });

  it("reports a source that fails or calls an undeclared host", async () => {
    const plugin = newsPlugin([]);
    const failing = {
      ...plugin,
      newsSources: {
        ...plugin.newsSources!,
        fetch: async (ctx: PluginContext) => {
          await ctx.http.request("https://elsewhere.example.org/");
          return { items: [] };
        },
      },
    };
    const problems = await checkConformance(failing);
    expect(problems).toContain("news.news: plugin_failed (PluginNetworkError)");
    expect(problems).toContain("calls an undeclared host: elsewhere.example.org");
  });
});

describe("helpers for parsing a listing", () => {
  it("turns HTML into plain text", () => {
    expect(plainText("<p>Hej&nbsp;<b>v&#228;rlden</b> &amp; <!-- x --> alla&#x21;</p>")).toBe(
      "Hej världen & alla!",
    );
    expect(plainText("<script>alert(1)</script>Text")).toBe("Text");
    expect(plainText("a &amp;lt;b&amp;gt;")).not.toMatch(/&lt;/);
    expect(decodeEntities("&oslash;&aring;&aelig; &unknown; &#0;")).toBe("øåæ &unknown; ");
  });

  it("cuts text with an ellipsis", () => {
    expect(clip("short", 10)).toBe("short");
    expect(clip("a long sentence here", 10)).toBe("a long se…");
    expect(clip("a long sentence here", 10).length).toBeLessThanOrEqual(10);
  });

  it("gives local times with the zone's offset, across daylight saving", () => {
    const sthlm = "Europe/Stockholm";
    expect(zonedDateTime({ year: 2026, month: 12, day: 7 }, sthlm)).toBe(
      "2026-12-07T00:00:00+01:00",
    );
    expect(zonedDateTime({ year: 2026, month: 7, day: 1, hour: 9, minute: 5 }, sthlm)).toBe(
      "2026-07-01T09:05:00+02:00",
    );
    // The last Sunday of March: 02:00 does not exist; the offset after the change is used.
    expect(zonedDateTime({ year: 2026, month: 3, day: 29, hour: 1 }, sthlm)).toBe(
      "2026-03-29T01:00:00+01:00",
    );
    expect(zonedDateTime({ year: 2026, month: 3, day: 29, hour: 3 }, sthlm)).toBe(
      "2026-03-29T03:00:00+02:00",
    );
    expect(zonedDateTime({ year: 2026, month: 2, day: 30 }, sthlm)).toBeNull();
    expect(zonedDateTime({ year: 2026, month: 12, day: 7 }, "UTC")).toBe(
      "2026-12-07T00:00:00+00:00",
    );
  });
});
