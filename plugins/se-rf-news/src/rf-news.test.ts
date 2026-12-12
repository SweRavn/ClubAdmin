// SPDX-License-Identifier: AGPL-3.0-only
// Riksidrottsförbundet's news archive against the page recorded on
// 2026-12-12 (src/recorded/nyhetsarkiv.html, trimmed): the items, their
// dates in Stockholm time, the sections as categories, the summaries, and
// the conformance suite. Tests never fetch from www.rf.se.

import { readFileSync } from "node:fs";

import { NewsSourceError, type PluginHttpRequest } from "@clubadmin/plugin-api";
import { checkConformance, testContext } from "@clubadmin/plugin-api/testing";
import { describe, expect, it } from "vitest";

import {
  ARCHIVE_URL,
  articleItem,
  articleTime,
  parseArchive,
  pathDate,
  seRfNews,
} from "./index.ts";

const PAGE = readFileSync(new URL("./recorded/nyhetsarkiv.html", import.meta.url), "utf8");

/** The site as recorded: the archive page, nothing else. */
const site = (status = 200, body = PAGE) => {
  const sent: { url: string; init: PluginHttpRequest }[] = [];
  const http = (url: string, init: PluginHttpRequest) => {
    sent.push({ url, init });
    if (url !== ARCHIVE_URL) return Promise.resolve({ status: 404, headers: {}, body: "" });
    return Promise.resolve({ status, headers: { "content-type": "text/html" }, body });
  };
  return { sent, http };
};

describe("the recorded archive page", () => {
  const items = parseArchive(PAGE);

  it("reads the ten newest articles, newest first", () => {
    expect(items).toHaveLength(10);
    expect(items.map((i) => i.publishedAt)).toEqual(
      [...items.map((i) => i.publishedAt)].sort().reverse(),
    );
    expect(items[0]).toEqual({
      guid: "https://www.rf.se/nyhetsarkiv/nyheter/2026-12-07-den-emotionellt-intelligenta-tranaren",
      title: "Den emotionellt intelligenta tränaren",
      link: "https://www.rf.se/nyhetsarkiv/nyheter/2026-12-07-den-emotionellt-intelligenta-tranaren",
      publishedAt: "2026-12-07T15:26:00+01:00",
      summary:
        "Den idrottspsykologiska rådgivaren Karin Moesch var en av föreläsarna på Riksidrottsförbundets konferens på Bosön den 26–27 november. Konferensen var en del av Riksidrottsförbundets arbete med psykisk hälsa. Hon föreläste om den emotionellt intellig…",
      categories: ["Nyheter"],
    });
  });

  it("files press releases under their own category", () => {
    const press = items.filter((i) => i.categories[0] === "Pressmeddelanden");
    expect(press).toHaveLength(7);
    expect(press[0]).toMatchObject({
      title: "Nike Örbrink - idrottsminister i nya regeringen",
      link: "https://www.rf.se/nyhetsarkiv/pressmeddelanden/2026-12-04-nike-orbrink---idrottsminister-i-nya-regeringen",
      publishedAt: "2026-12-04T10:01:00+01:00",
    });
  });

  it("gives no summary where the archive has no preamble", () => {
    const advent = items.find((i) => i.link.includes("rakna-ner-till-jul"));
    expect(advent?.summary).toBeNull();
    expect(items.filter((i) => i.summary !== null)).toHaveLength(9);
  });

  it("only links to www.rf.se over https", () => {
    for (const item of items) expect(item.link).toMatch(/^https:\/\/www\.rf\.se\/nyhetsarkiv\//);
  });
});

describe("parsing", () => {
  it("reads local Stockholm times, in winter and in summer", () => {
    expect(articleTime("07 dec 2026 15:26")).toBe("2026-12-07T15:26:00+01:00");
    expect(articleTime("15 jun 2026 08:05")).toBe("2026-06-15T08:05:00+02:00");
    expect(articleTime("3 maj 2026")).toBe("2026-05-03T00:00:00+02:00");
    expect(articleTime("igår")).toBeNull();
    expect(articleTime("31 feb 2026 10:00")).toBeNull();
  });

  it("falls back to the date in the path, as midnight in Stockholm", () => {
    expect(pathDate("/nyhetsarkiv/nyheter/2026-12-07-den-emotionellt")).toBe(
      "2026-12-07T00:00:00+01:00",
    );
    expect(articleItem({ title: "T", uri: "/nyhetsarkiv/nyheter/2026-07-01-t" })?.publishedAt).toBe(
      "2026-07-01T00:00:00+02:00",
    );
    expect(pathDate("/nyhetsarkiv/nyheter/utan-datum")).toBeNull();
  });

  it("drops articles outside the archive or on another host, and cleans markup", () => {
    expect(
      articleItem({ title: "T", uri: "https://example.com/nyhetsarkiv/nyheter/x" }),
    ).toBeNull();
    expect(articleItem({ title: "T", uri: "http://www.rf.se/nyhetsarkiv/nyheter/x" })).toBeNull();
    expect(articleItem({ title: "T", uri: "/bidrag-och-stod/lok-stod" })).toBeNull();
    expect(articleItem({ title: "  ", uri: "/nyhetsarkiv/nyheter/x" })).toBeNull();
    expect(articleItem({ uri: "/nyhetsarkiv/nyheter/x" })).toBeNull();
    expect(
      articleItem({
        title: "<b>Ny</b> &amp; viktig",
        preamble: "<p>Första&nbsp;stycket</p>",
        uri: "/nyhetsarkiv/nyheter/x?utm=1#a",
        date: "1 dec 2026 12:00",
      }),
    ).toEqual({
      guid: "https://www.rf.se/nyhetsarkiv/nyheter/x",
      title: "Ny & viktig",
      link: "https://www.rf.se/nyhetsarkiv/nyheter/x",
      publishedAt: "2026-12-01T12:00:00+01:00",
      summary: "Första stycket",
      categories: ["Nyheter"],
    });
  });

  it("cuts long titles and summaries", () => {
    const item = articleItem({
      title: "a".repeat(400),
      preamble: "b ".repeat(400),
      uri: "/nyhetsarkiv/nyheter/2026-12-01-x",
    });
    expect(item?.title.length).toBe(300);
    expect(item?.summary?.length).toBeLessThanOrEqual(500);
    expect(item?.summary?.endsWith("…")).toBe(true);
  });

  it("fails when the page no longer holds the archive's state", () => {
    expect(() => parseArchive("<html><body><h1>Nyhetsarkiv</h1></body></html>")).toThrow(
      NewsSourceError,
    );
    const other = `<script>AppRegistry.registerInitialState('12.1',{"route":"/"});</script>`;
    expect(() => parseArchive(other)).toThrow(NewsSourceError);
    const empty = `<script>AppRegistry.registerInitialState('12.2',{"articles":[]});</script>`;
    expect(parseArchive(other + empty)).toEqual([]);
  });
});

describe("fetching", () => {
  it("asks for the archive page on www.rf.se only", async () => {
    const { sent, http } = site();
    const ctx = testContext({ network: seRfNews.manifest.network, http });
    const { items } = await seRfNews.newsSources!.fetch(ctx, { source: "nyhetsarkiv" });
    expect(items).toHaveLength(10);
    expect(sent.map((s) => [s.url, s.init.method ?? "GET"])).toEqual([[ARCHIVE_URL, "GET"]]);
  });

  it("fails on an error answer or an unknown source", async () => {
    const ctx = testContext({ network: seRfNews.manifest.network, http: site(503, "").http });
    await expect(seRfNews.newsSources!.fetch(ctx, { source: "nyhetsarkiv" })).rejects.toThrow(
      NewsSourceError,
    );
    await expect(seRfNews.newsSources!.fetch(ctx, { source: "other" })).rejects.toThrow(
      NewsSourceError,
    );
  });

  it("declares one source on its own host", () => {
    expect(seRfNews.manifest.network).toEqual(["www.rf.se"]);
    expect(seRfNews.manifest.data).toEqual([]);
    expect(seRfNews.manifest.secrets).toEqual([]);
    expect(seRfNews.newsSources!.sources.map((s) => [s.key, s.country, s.url])).toEqual([
      ["nyhetsarkiv", "SE", "https://www.rf.se/nyhetsarkiv"],
    ]);
  });
});

describe("conformance", () => {
  it("passes the conformance suite against the recorded page", async () => {
    expect(await checkConformance(seRfNews, { http: site().http })).toEqual([]);
  });
});
