// SPDX-License-Identifier: AGPL-3.0-only
// The watch forms (P3.19): keywords as typed, "Skicka vidare"'s audience,
// the calls the actions make and where they go next.
import { describe, expect, it } from "vitest";

import { catalogueNames, forwardAudience, keywordsOf, WATCH_ACTIONS } from "./watch-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const ITEM = "0199a000-0000-7000-8001-000000000002";
const GROUP = "0199a000-0000-7000-8001-000000000003";
const DRAFT = "0199a000-0000-7000-8001-000000000004";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};

describe("keywordsOf", () => {
  it("splits on commas and lines, trims, keeps the first of words differing only in case", () => {
    expect(
      keywordsOf(form({ keywords: " ungdom, Domare,\n domare ,,  bidrag   ansökan " })),
    ).toEqual(["ungdom", "Domare", "bidrag ansökan"]);
    expect(keywordsOf(form({ keywords: "" }))).toEqual([]);
    expect(keywordsOf(form({}))).toEqual([]);
  });

  it("cuts a word at 40 characters and refuses more than ten words", () => {
    expect(keywordsOf(form({ keywords: "x".repeat(50) }))).toEqual(["x".repeat(40)]);
    const eleven = Array.from({ length: 11 }, (_, i) => `ord${i}`).join(",");
    expect(keywordsOf(form({ keywords: eleven }))).toBeNull();
  });
});

describe("forwardAudience", () => {
  it("is the whole club or one group", () => {
    expect(forwardAudience(form({ audience: "club" }))).toEqual([{ kind: "club" }]);
    expect(forwardAudience(form({}))).toEqual([{ kind: "club" }]);
    expect(forwardAudience(form({ audience: GROUP }))).toEqual([{ kind: "group", groupId: GROUP }]);
    expect(forwardAudience(form({ audience: "everyone" }))).toBeNull();
  });
});

describe("the watch actions", () => {
  it("forwards to the chosen group and goes to the draft", () => {
    const action = WATCH_ACTIONS["watch-item-forward"]!;
    const values = form({ clubId: CLUB, itemId: ITEM, audience: GROUP, back: "/x" });
    expect(action.call(values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches/items/${ITEM}/forward`,
      method: "POST",
      body: { audience: [{ kind: "group", groupId: GROUP }] },
    });
    expect(action.done(values, { announcementId: DRAFT })).toBe(
      `/clubs/${CLUB}/announcements/${DRAFT}`,
    );
    // Without a draft (an unexpected answer) back where it was.
    expect(action.done(values, null)).toBe("/x");
  });

  it("marks read in place, on the page it was posted from", () => {
    const action = WATCH_ACTIONS["watch-item-read"]!;
    const values = form({
      clubId: CLUB,
      itemId: ITEM,
      back: `/clubs/${CLUB}/watches?state=unread`,
    });
    expect(action.call(values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches/items/${ITEM}/read`,
      method: "POST",
      body: {},
    });
    expect(action.done(values, null)).toBe(`/clubs/${CLUB}/watches?state=unread`);
    expect(action.call(form({ clubId: CLUB, itemId: "nope" }))).toBeNull();
  });

  it("adds a feed with keywords; refuses an empty URL or too many keywords", () => {
    const action = WATCH_ACTIONS["watch-add-feed"]!;
    expect(
      action.call(
        form({ clubId: CLUB, url: " https://example.org/feed.xml ", keywords: "ungdom, bidrag" }),
      ),
    ).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches`,
      method: "POST",
      body: { url: "https://example.org/feed.xml", keywords: ["ungdom", "bidrag"] },
    });
    expect(action.call(form({ clubId: CLUB, url: "" }))).toEqual({
      invalid: "watch_url_invalid",
      fields: { url: "required" },
    });
    expect(
      action.call(
        form({ clubId: CLUB, url: "https://example.org/", keywords: "a,b,c,d,e,f,g,h,i,j,k" }),
      ),
    ).toEqual({ invalid: "invalid_input", fields: { keywords: "watch_keywords" } });
    expect(action.done(form({ clubId: CLUB, back: `/clubs/${CLUB}/watches/sources` }), null)).toBe(
      `/clubs/${CLUB}/watches/sources?added=1`,
    );
  });

  it("follows a source with one tap and saves keywords", () => {
    expect(WATCH_ACTIONS["watch-follow"]!.call(form({ clubId: CLUB, sourceId: ITEM }))).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches`,
      method: "POST",
      body: { sourceId: ITEM },
    });
    expect(WATCH_ACTIONS["watch-unfollow"]!.call(form({ clubId: CLUB, watchId: ITEM }))).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches/${ITEM}`,
      method: "DELETE",
    });
    expect(
      WATCH_ACTIONS["watch-keywords"]!.call(form({ clubId: CLUB, watchId: ITEM, keywords: "" })),
    ).toEqual({
      path: `/api/v1/clubs/${CLUB}/watches/${ITEM}`,
      method: "PATCH",
      body: { keywords: [] },
    });
  });

  it("adds a catalogue feed only with a name in every language", () => {
    expect(catalogueNames(form({ "name.sv": "Förbund", "name.en": "Federation" }))).toBeNull();
    const action = WATCH_ACTIONS["ops-watch-source-add"]!;
    expect(
      action.call(
        form({
          url: "https://example.org/feed.xml",
          country: "NO",
          "name.sv": "Förbund",
          "name.en": "Federation",
          "name.nb": "Forbund",
        }),
      ),
    ).toEqual({
      path: "/api/v1/ops/watch-sources",
      method: "POST",
      body: {
        url: "https://example.org/feed.xml",
        country: "NO",
        name: { sv: "Förbund", en: "Federation", nb: "Forbund" },
      },
    });
    expect(
      action.call(
        form({
          url: "https://x.org/",
          country: "",
          "name.sv": "a",
          "name.en": "b",
          "name.nb": "c",
        }),
      ),
    ).toMatchObject({ body: { country: null } });
  });
});
