// SPDX-License-Identifier: AGPL-3.0-only
// Feed parsing for watches (P3.19 part A): RSS 2.0, RSS 1.0, Atom, and
// documents that are refused.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { FeedParseError, parseFeed, parseFeedDate, plainSummary } from "./feeds.ts";

const sample = (name: string) =>
  readFileSync(join(import.meta.dirname, "testing", "feeds", name), "utf8");

describe("parseFeed: RSS 2.0", () => {
  const feed = parseFeed(sample("rss2.xml"), "https://forbund.example/feed.xml");

  it("reads the channel", () => {
    expect(feed.title).toBe("Förbundet & nyheter");
    expect(feed.link).toBe("https://forbund.example/nyheter");
  });

  it("reads items with guid, date, CDATA HTML summary and categories", () => {
    expect(feed.items[0]).toEqual({
      guid: "forbund-1234",
      title: "Nya tävlingsregler för ungdom",
      link: "https://forbund.example/nyheter/regler-2027",
      publishedAt: new Date("2026-12-08T08:30:00Z"),
      summary: "Från 1 januari gäller nya regler för ungdomsmatcher .",
      categories: ["Ungdom", "Regler & domare"],
    });
  });

  it("resolves relative links, uses the link as guid, decodes escaped HTML and named zones", () => {
    expect(feed.items[1]).toEqual({
      guid: "https://forbund.example/nyheter/bidrag",
      title: "Bidrag < 5 000 kr söks senast 15 mars",
      link: "https://forbund.example/nyheter/bidrag",
      publishedAt: new Date("2026-12-07T13:00:00Z"),
      summary: 'Ansök om "bidrag" & stöd',
      categories: [],
    });
  });

  it("keeps bad dates as null and skips javascript: links and items without a link", () => {
    expect(feed.items[2]?.publishedAt).toBeNull();
    expect(feed.items.map((item) => item.title)).toEqual([
      "Nya tävlingsregler för ungdom",
      "Bidrag < 5 000 kr söks senast 15 mars",
      "Utan datum",
    ]);
  });
});

describe("parseFeed: RSS 1.0 (RDF)", () => {
  it("reads items outside the channel with dc:date and dc:subject", () => {
    const feed = parseFeed(sample("rss1.xml"));
    expect(feed.title).toBe("Idrettskretsen");
    expect(feed.link).toBe("https://idrett.example/");
    expect(feed.items).toEqual([
      {
        guid: "https://idrett.example/a",
        title: "Kurs for trenere",
        link: "https://idrett.example/a",
        publishedAt: new Date("2026-12-01T09:00:00Z"),
        summary: "Påmelding åpner nå.",
        categories: ["Utdanning"],
      },
      {
        guid: "https://idrett.example/b",
        title: "Ny styreleder",
        link: "https://idrett.example/b",
        publishedAt: new Date("2026-11-30T00:00:00Z"),
        summary: null,
        categories: [],
      },
    ]);
  });
});

describe("parseFeed: Atom", () => {
  const feed = parseFeed(sample("atom.xml"), "https://stiftelse.example/feed.atom");

  it("reads the feed's alternate link, not self", () => {
    expect(feed.title).toBe("Stiftelsen");
    expect(feed.link).toBe("https://stiftelse.example/");
  });

  it("reads entries: id, alternate link, published, html title, xhtml summary, category labels", () => {
    expect(feed.items[0]).toEqual({
      guid: "tag:stiftelse.example,2026:utlysning-2027",
      title: "Utlysning: idrott för alla",
      link: "https://stiftelse.example/utlysningar/2027",
      publishedAt: new Date("2026-12-10T07:00:00Z"),
      summary: "Sök senast 1 mars & läs villkoren.",
      categories: ["Bidrag", "ungdom"],
    });
  });

  it("falls back to the link without an id, to content without a summary; a bad date is null", () => {
    expect(feed.items[1]).toEqual({
      guid: "https://stiftelse.example/inlagg",
      title: "Ett inlägg utan id",
      link: "https://stiftelse.example/inlagg",
      publishedAt: null,
      summary: "Innehåll",
      categories: [],
    });
  });
});

const rss = (items: string, channel = "") =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>${channel}${items}</channel></rss>`;

describe("parseFeed: limits and links", () => {
  it("keeps at most 200 items, 10 categories of 60 characters, titles of 300 and guids of 500", () => {
    const categories = Array.from(
      { length: 15 },
      (_, i) => `<category>c${i} ${"x".repeat(80)}</category>`,
    ).join("");
    const items = Array.from(
      { length: 250 },
      (_, i) =>
        `<item><title>${"T".repeat(400)}</title><link>https://a.example/${i}</link><guid>${"g".repeat(600)}${i}</guid>${categories}</item>`,
    ).join("");
    const feed = parseFeed(rss(items));
    expect(feed.items).toHaveLength(200);
    const first = feed.items[0];
    expect(first?.title.length).toBeLessThanOrEqual(300);
    expect(first?.guid).toHaveLength(500);
    expect(first?.categories).toHaveLength(10);
    for (const category of first?.categories ?? []) expect(category.length).toBeLessThanOrEqual(60);
  });

  it("keeps only http(s) links", () => {
    const items = [
      "javascript:alert(1)",
      "data:text/html,x",
      "ftp://a.example/x",
      "  JavaScript:void(0)",
      "http://a.example/ok",
    ]
      .map((link) => `<item><title>x</title><link>${link}</link></item>`)
      .join("");
    expect(parseFeed(rss(items)).items.map((item) => item.link)).toEqual(["http://a.example/ok"]);
  });

  it("resolves relative links against the channel link when there is no base URL, else skips them", () => {
    const item = "<item><title>x</title><link>/a</link></item>";
    expect(parseFeed(rss(item, "<link>https://site.example/news/</link>")).items[0]?.link).toBe(
      "https://site.example/a",
    );
    expect(parseFeed(rss(item)).items).toEqual([]);
  });

  it("decodes numeric character references and XML entities in plain elements", () => {
    const feed = parseFeed(
      rss(
        "<item><title>Sm&#229;l&#xE4;nning &amp; co</title><link>https://a.example/?a=1&amp;b=2</link></item>",
      ),
    );
    expect(feed.items[0]?.title).toBe("Smålänning & co");
    expect(feed.items[0]?.link).toBe("https://a.example/?a=1&b=2");
  });
});

describe("parseFeed: refused documents", () => {
  it("refuses entity expansion (billion laughs)", () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<rss version="2.0"><channel><title>&lol3;</title><item><title>&lol3;</title><link>https://a.example/</link></item></channel></rss>`;
    expect(() => parseFeed(bomb)).toThrow(FeedParseError);
  });

  it("refuses external entities", () => {
    const xxe = `<?xml version="1.0"?>
<!DOCTYPE rss [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<rss version="2.0"><channel><title>&xxe;</title></channel></rss>`;
    expect(() => parseFeed(xxe)).toThrow(FeedParseError);
    const parameter = `<?xml version="1.0"?><!DOCTYPE rss [ <!ELEMENT rss ANY> ]><rss version="2.0"><channel/></rss>`;
    expect(() => parseFeed(parameter)).toThrow(FeedParseError);
  });

  it("accepts a DOCTYPE without an internal subset and leaves undeclared entities alone", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE rss PUBLIC "-//Netscape Communications//DTD RSS 0.91//EN" "http://my.netscape.com/publish/formats/rss-0.91.dtd">
<rss version="0.91"><channel><title>Old &foo; feed</title><item><title>x</title><link>https://a.example/</link></item></channel></rss>`;
    const feed = parseFeed(xml);
    expect(feed.title).toBe("Old &foo; feed");
    expect(feed.items).toHaveLength(1);
  });

  it("refuses an HTML page", () => {
    const html = `<!DOCTYPE html><html lang="sv"><head><title>Förbundet</title></head><body><p>Hej</p></body></html>`;
    expect(() => parseFeed(html)).toThrow(FeedParseError);
    expect(() => parseFeed("")).toThrow(FeedParseError);
    expect(() => parseFeed("not xml at all")).toThrow(FeedParseError);
    expect(() => parseFeed('{"items": []}')).toThrow(FeedParseError);
  });
});

describe("plainSummary", () => {
  it("removes tags, scripts, styles and comments, decodes entities and collapses whitespace", () => {
    expect(
      plainSummary(
        "<style>p{color:red}</style><p>Hej&nbsp;&amp;\n\n  v&auml;lkommen</p><!-- secret --><script>alert('x')</script><br/>till &#8220;klubben&#8221; &unknown;",
      ),
    ).toBe("Hej & välkommen till “klubben” &unknown;");
  });

  it("cuts at a word boundary with an ellipsis", () => {
    const text = "ord ".repeat(200);
    const cut = plainSummary(text);
    expect(cut.length).toBeLessThanOrEqual(500);
    expect(cut.endsWith("ord…")).toBe(true);
    expect(plainSummary("Ett två tre fyra fem", 12)).toBe("Ett två…");
    expect(plainSummary("kort", 12)).toBe("kort");
  });

  it("cuts a long word when there is no boundary", () => {
    expect(plainSummary("a".repeat(50), 10)).toBe(`${"a".repeat(9)}…`);
  });
});

describe("parseFeedDate", () => {
  it.each([
    ["Tue, 08 Dec 2026 09:30:00 GMT", "2026-12-08T09:30:00.000Z"],
    ["8 Dec 2026 09:30 +0100", "2026-12-08T08:30:00.000Z"],
    ["Tue, 08 Dec 26 09:30:00 EST", "2026-12-08T14:30:00.000Z"],
    ["2026-12-08T09:30:00Z", "2026-12-08T09:30:00.000Z"],
    ["2026-12-08T09:30:00.123+02:00", "2026-12-08T07:30:00.000Z"],
    ["2026-12-08", "2026-12-08T00:00:00.000Z"],
  ])("%s", (input, expected) => {
    expect(parseFeedDate(input)?.toISOString()).toBe(expected);
  });

  it.each([
    "",
    "1",
    "yesterday",
    "2026-13-01",
    "31 Feb 2026 10:00 GMT",
    "Tue, 08 Dec 2026 09:30:00 XYZ",
  ])("%s is null", (input) => {
    expect(parseFeedDate(input)).toBeNull();
  });
});
