// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  CreateWatchSchema,
  normaliseWatchFeedUrl,
  watchFeedUrlProblem,
  watchItemMatches,
} from "./watches.ts";

describe("watches", () => {
  it("accepts only https feed URLs on the default port", () => {
    expect(watchFeedUrlProblem("https://news.example.org/feed.xml")).toBeNull();
    expect(watchFeedUrlProblem("https://news.example.org:443/feed")).toBeNull();
    expect(watchFeedUrlProblem("http://news.example.org/feed")).toBe("not_https");
    expect(watchFeedUrlProblem("https://news.example.org:8443/feed")).toBe("port");
    expect(watchFeedUrlProblem("https://user:pw@news.example.org/feed")).toBe("invalid");
    expect(watchFeedUrlProblem("not a url")).toBe("invalid");
    expect(normaliseWatchFeedUrl(" https://News.Example.org/feed#top ")).toBe(
      "https://news.example.org/feed",
    );
  });

  it("matches any keyword in the title, summary or categories, ignoring case", () => {
    const item = { title: "Nya regler för BIDRAG", summary: null, categories: ["Fotboll"] };
    expect(watchItemMatches(item, [])).toBe(true);
    expect(watchItemMatches(item, ["bidrag"])).toBe(true);
    expect(watchItemMatches(item, ["cup", "fotboll"])).toBe(true);
    expect(watchItemMatches(item, ["cup"])).toBe(false);
  });

  it("follows a source by ID or URL, with distinct keywords", () => {
    expect(
      CreateWatchSchema.safeParse({ sourceId: "0190e6b0-0000-7000-8000-000000000000" }).success,
    ).toBe(true);
    expect(CreateWatchSchema.safeParse({}).success).toBe(false);
    expect(
      CreateWatchSchema.safeParse({ url: "https://a.example.org/f", keywords: ["Cup", "cup"] })
        .success,
    ).toBe(false);
  });
});
