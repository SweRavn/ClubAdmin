// SPDX-License-Identifier: AGPL-3.0-only
// Norges idrettsforbund's news against the listing recorded on 2026-12-12
// (src/recorded/nyheter.html, the page's <main>): the items, their dates as
// midnight in Oslo, the summaries, links to other sites left out, at most 50
// items, and the conformance suite. Tests never fetch from the site.

import { readFileSync } from "node:fs";

import { NewsSourceError, type PluginHttpRequest } from "@clubadmin/plugin-api";
import { checkConformance, testContext } from "@clubadmin/plugin-api/testing";
import { describe, expect, it } from "vitest";

import {
  attributes,
  boxes,
  boxItem,
  listingDate,
  NEWS_URL,
  noNifNews,
  parseListing,
} from "./index.ts";

const PAGE = readFileSync(new URL("./recorded/nyheter.html", import.meta.url), "utf8");

const site = (status = 200, body = PAGE) => {
  const sent: { url: string; init: PluginHttpRequest }[] = [];
  const http = (url: string, init: PluginHttpRequest) => {
    sent.push({ url, init });
    if (url !== NEWS_URL) return Promise.resolve({ status: 404, headers: {}, body: "" });
    return Promise.resolve({ status, headers: { "content-type": "text/html" }, body });
  };
  return { sent, http };
};

describe("the recorded listing", () => {
  const items = parseListing(PAGE);

  it("finds every item and keeps the 50 newest on the site's own host", () => {
    const all = boxes(PAGE);
    expect(all).toHaveLength(78);
    // Two items link to other sites (paraidrett.no, teamnor.no): left out.
    expect(all.filter((b) => !b.href.startsWith("/nyheter/"))).toHaveLength(2);
    expect(items).toHaveLength(50);
    expect(items.at(-1)?.link).toBe(
      "https://www.idrettsforbundet.no/nyheter/2026/idretten-ber-om-okte-tilskudd-til-prioriterte-anlegg/",
    );
    for (const item of items) {
      expect(item.link).toMatch(/^https:\/\/www\.idrettsforbundet\.no\/nyheter\/2026\/[^/]+\/$/);
    }
  });

  it("reads the title, the date as midnight in Oslo and the ingress", () => {
    expect(items[0]).toEqual({
      guid: "https://www.idrettsforbundet.no/nyheter/2026/regjeringens-spillemiddeltildeling-sikrer-fortsatt-god-fart-i-norsk-idrett/",
      title: "Regjeringens spillemiddeltildeling sikrer fortsatt god fart i norsk idrett",
      link: "https://www.idrettsforbundet.no/nyheter/2026/regjeringens-spillemiddeltildeling-sikrer-fortsatt-god-fart-i-norsk-idrett/",
      publishedAt: "2026-12-11T00:00:00+01:00",
      summary:
        "Regjeringen tildelte i dag norsk idrett 1000 millioner kroner fra Norsk Tippings overskudd. Tildelingen er 35 millioner høyere enn i fjor. Det ble søkt om 1056 millioner kroner.",
      categories: [],
    });
    expect(items[1]).toMatchObject({
      title: "Et statsbudsjett for både topp- og breddeidretten",
      link: "https://www.idrettsforbundet.no/nyheter/2026/et-statsbudsjett-for-bade-topp--og-breddeidretten/",
      publishedAt: "2026-12-07T00:00:00+01:00",
    });
    expect(items[1]?.summary).toMatch(/^Norges idrettsforbund er svært tilfreds .*fo\.\.\.$/);
  });

  it("lists newest first, with summer dates in summer time", () => {
    const dates = items.map((i) => i.publishedAt!);
    const instants = dates.map((d) => Date.parse(d));
    expect(instants).toEqual([...instants].sort((a, b) => b - a));
    expect(dates.filter((d) => d.endsWith("+02:00")).length).toBeGreaterThan(0);
    expect(items.every((i) => i.summary !== null)).toBe(true);
  });
});

describe("parsing", () => {
  it("reads Norwegian dates", () => {
    expect(listingDate("11. des 2026")).toBe("2026-12-11T00:00:00+01:00");
    expect(listingDate("31. mai 2026")).toBe("2026-05-31T00:00:00+02:00");
    expect(listingDate(" 2. jan 2027 ")).toBe("2027-01-02T00:00:00+01:00");
    expect(listingDate("i går")).toBeNull();
    expect(listingDate("30. feb 2026")).toBeNull();
  });

  it("reads attributes in any order and quoting", () => {
    expect(attributes(`<a class='box big' data-x=1 href="/nyheter/2026/x/">`)).toEqual({
      class: "box big",
      "data-x": "1",
      href: "/nyheter/2026/x/",
    });
  });

  it("drops items outside the news, on other hosts or without a title", () => {
    const inner = "<h2>Tittel</h2>";
    expect(boxItem({ href: "https://example.com/nyheter/2026/x/", inner })).toBeNull();
    expect(boxItem({ href: "http://www.idrettsforbundet.no/nyheter/2026/x/", inner })).toBeNull();
    expect(boxItem({ href: "/klubbguiden/x/", inner })).toBeNull();
    expect(boxItem({ href: "/nyheter/2026/x/", inner: "<h2> </h2>" })).toBeNull();
    expect(boxItem({ href: "/nyheter/2026/x/?a=1", inner: "<h2>Ny &amp; viktig</h2>" })).toEqual({
      guid: "https://www.idrettsforbundet.no/nyheter/2026/x/",
      title: "Ny & viktig",
      link: "https://www.idrettsforbundet.no/nyheter/2026/x/",
      publishedAt: null,
      summary: null,
      categories: [],
    });
  });

  it("fails when the page no longer has the listing", () => {
    expect(() => parseListing("<main><h1>Nyheter</h1></main>")).toThrow(NewsSourceError);
    expect(() =>
      parseListing(`<a class="box" href="https://www.teamnor.no/x/"><h2>T</h2></a>`),
    ).toThrow(NewsSourceError);
  });
});

describe("fetching", () => {
  it("asks for the listing on www.idrettsforbundet.no only", async () => {
    const { sent, http } = site();
    const ctx = testContext({ network: noNifNews.manifest.network, http });
    const { items } = await noNifNews.newsSources!.fetch(ctx, { source: "nyheter" });
    expect(items).toHaveLength(50);
    expect(sent.map((s) => s.url)).toEqual([NEWS_URL]);
  });

  it("fails on an error answer or an unknown source", async () => {
    const ctx = testContext({ network: noNifNews.manifest.network, http: site(500, "").http });
    await expect(noNifNews.newsSources!.fetch(ctx, { source: "nyheter" })).rejects.toThrow(
      NewsSourceError,
    );
    await expect(noNifNews.newsSources!.fetch(ctx, { source: "x" })).rejects.toThrow(
      NewsSourceError,
    );
  });

  it("declares one source on its own host", () => {
    expect(noNifNews.manifest.network).toEqual(["www.idrettsforbundet.no"]);
    expect(noNifNews.manifest.data).toEqual([]);
    expect(noNifNews.manifest.secrets).toEqual([]);
    expect(noNifNews.newsSources!.sources.map((s) => [s.key, s.country, s.url])).toEqual([
      ["nyheter", "NO", "https://www.idrettsforbundet.no/nyheter/"],
    ]);
  });
});

describe("conformance", () => {
  it("passes the conformance suite against the recorded page", async () => {
    expect(await checkConformance(noNifNews, { http: site().http })).toEqual([]);
  });
});
