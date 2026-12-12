// SPDX-License-Identifier: AGPL-3.0-only
import { parseMarkdown } from "@clubadmin/shared";
import { describe, expect, it } from "vitest";

import { decodeFeed } from "./watches.fetcher.ts";
import { forwardedText, inertMarkdown, sourceNames } from "./watches.service.ts";

describe("watches", () => {
  it("forwards the title, the summary and a link to the source, never a feed's own links", () => {
    const { title, body } = forwardedText(
      {
        title: "Nya regler",
        summary: "Läs [här](https://evil.example.org) om\nreglerna",
        link: "https://www.rf.se/nyheter/(1)",
      },
      "Riksidrottsförbundet [RF]",
      "sv",
    );
    expect(title).toBe("Nya regler");
    expect(body).toBe(
      "Läs [här] (https://evil.example.org) om reglerna\n\n" +
        "[Läs mer hos Riksidrottsförbundet RF](https://www.rf.se/nyheter/%281%29)",
    );
    const links = JSON.stringify(parseMarkdown(body));
    expect(links).not.toContain('"href":"https://evil.example.org"');
    expect(links).toContain('"href":"https://www.rf.se/nyheter/%281%29"');
  });

  it("shortens long titles and keeps http links as text", () => {
    const { title, body } = forwardedText(
      { title: "x".repeat(200), summary: null, link: "http://example.org/a" },
      "Källa",
      "en",
    );
    expect(title).toHaveLength(150);
    expect(title.endsWith("…")).toBe(true);
    expect(body).toBe("http://example.org/a");
  });

  it("makes feed text inert as Markdown", () => {
    expect(inertMarkdown("[a](https://x.example)\nb")).toBe("[a] (https://x.example) b");
  });

  it("names a source by the catalogue, the feed's title or its host", () => {
    expect(sourceNames({ name: null, title: null, url: "https://news.example.org/f" }).sv).toBe(
      "news.example.org",
    );
    expect(sourceNames({ name: null, title: "Nyheter", url: "https://x.example" }).nb).toBe(
      "Nyheter",
    );
  });

  it("decodes a feed by the header's or the declaration's charset", () => {
    const latin1 = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><t>åäö</t>', "latin1");
    expect(decodeFeed(latin1, undefined)).toContain("åäö");
    expect(decodeFeed(Buffer.from("<t>å</t>"), "application/xml; charset=utf-8")).toBe("<t>å</t>");
    expect(decodeFeed(Buffer.from("<t>å</t>"), "text/xml; charset=nonsense")).toBe("<t>å</t>");
  });
});
