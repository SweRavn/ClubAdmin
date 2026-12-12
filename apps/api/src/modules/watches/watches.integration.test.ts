// SPDX-License-Identifier: AGPL-3.0-only
// Watches through the HTTP API and the fetch job (P3.19 part A): the
// country pack's catalogue is loaded for installed plugins only; a club
// follows a catalogue source and a feed by URL (with keywords); the fetch
// job stores items once (conditional GET, dedup), raises `watch.item.new`
// only for new items matching each club's keywords (never for the first
// fetch's backlog), and backs off failing sources until they are dead; the
// inbox pages newest first with read and handled marks; forwarding makes
// the club's announcement draft; the operators see health and follower
// counts and disable sources; another club gets 404 and no items.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type {
  ForwardedWatchItem,
  OpsWatchSourcePage,
  Watch,
  WatchItemPage,
  WatchList,
  WatchSourceList,
  WatchUnreadCount,
} from "@clubadmin/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import type { NewsItem } from "../plugins/index.ts";
import { loadWatchCatalogue, packCatalogue } from "./watches.catalogue.ts";
import { type FeedFetch, WatchesFetcher } from "./watches.fetcher.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let clubA: BuiltClub;
let clubB: BuiltClub;
let treasurer: BuiltPerson;
let operator: BuiltPerson;

const RF_URL = "https://www.rf.se/nyheter";
const FEED_URL = "https://news.example.org/feed.xml";
const INSTALLED = [
  {
    pluginKey: "se.rf.news",
    source: {
      key: "nyhetsarkiv",
      country: "SE",
      name: { sv: "RF", en: "RF", nb: "RF" },
      url: RF_URL,
    },
  },
];

/** What the stubbed plugin and feed answer (changed by the tests). */
let pluginItems: NewsItem[] = [];
let feed: { status: number; body: string; headers?: Record<string, string> } = {
  status: 200,
  body: "",
};
const feedRequests: Record<string, string>[] = [];

const fetchFeed: FeedFetch = (_url, headers) => {
  feedRequests.push(headers);
  return Promise.resolve({
    status: feed.status,
    headers: feed.headers ?? {},
    body: Buffer.from(feed.body),
  });
};
let fetcher: WatchesFetcher;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function rss(items: { guid: string; title: string; description?: string; date?: string }[]) {
  const entries = items
    .map(
      (i) => `<item><guid>${i.guid}</guid><title>${i.title}</title>
        <link>https://news.example.org/${i.guid}</link>
        ${i.description ? `<description>${i.description}</description>` : ""}
        <pubDate>${new Date(i.date ?? daysAgo(0)).toUTCString()}</pubDate></item>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
    <title>Example news</title><link>https://news.example.org/</link>${entries}</channel></rss>`;
}

const news = (guid: string, title: string, days = 0): NewsItem => ({
  guid,
  title,
  link: `${RF_URL}/${guid}`,
  publishedAt: daysAgo(days),
  summary: `Om ${title}`,
  categories: ["Idrott"],
});

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  fetcher = new WatchesFetcher(t.db, {
    plugins: { fetchNews: () => Promise.resolve(pluginItems) },
    fetchFeed,
  });
  clubA = await buildClub(s);
  clubB = await buildClub(s);
  treasurer = await buildPerson(s);
  await s.memberships.addMember(clubA.ctx, treasurer.id);
  await s.roles.assignRole(clubA.ctx, treasurer.id, "treasurer");
  operator = await buildPerson(s);
  await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [operator.id]);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function api(
  personId: string,
  method: Method,
  url: string,
  options: { body?: unknown; mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
      },
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}

/** Makes every followed source due now (the fetch job's next pass takes them). */
async function due(): Promise<void> {
  await t.query("admin", "UPDATE watch_sources SET next_fetch_at = now() - interval '1 minute'");
}

async function events(clubId: string) {
  const { rows } = await t.query<{ payload: { itemId: string; sourceId: string } }>(
    "admin",
    "SELECT payload FROM outbox.events WHERE type = 'watch.item.new' AND club_id = $1",
    [clubId],
  );
  return rows.map((r) => r.payload);
}

let rfId = "";
let feedId = "";
let feedWatch: Watch;

describe("watches", () => {
  it("loads the catalogue of installed plugins only, once", async () => {
    expect(await loadWatchCatalogue(t.db, packCatalogue(), INSTALLED)).toBe(1);
    expect(await loadWatchCatalogue(t.db, packCatalogue(), INSTALLED)).toBe(0);
    const res = await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watch-sources`);
    expect(res.statusCode).toBe(200);
    const list = res.json<WatchSourceList>();
    expect(list.items.map((x) => [x.kind, x.url, x.catalogue, x.watchId])).toEqual([
      ["plugin", RF_URL, true, null],
    ]);
    expect(list.items[0]!.name.en).toBe("Swedish Sports Confederation (RF)");
    rfId = list.items[0]!.id;
  });

  it("follows a catalogue source and a feed by URL; refuses repeats and bad URLs", async () => {
    const rf = await api(clubA.manager.id, "POST", `/clubs/${clubA.id}/watches`, {
      body: { sourceId: rfId },
    });
    expect(rf.statusCode).toBe(201);
    expect(rf.json<Watch>().source.watchId).toBe(rf.json<Watch>().id);
    const again = await api(clubA.manager.id, "POST", `/clubs/${clubA.id}/watches`, {
      body: { sourceId: rfId },
    });
    expect(again.statusCode).toBe(409);

    const bad = await api(clubA.manager.id, "POST", `/clubs/${clubA.id}/watches`, {
      body: { url: "http://news.example.org/feed.xml" },
    });
    expect(bad.statusCode).toBe(400);

    const res = await api(clubA.manager.id, "POST", `/clubs/${clubA.id}/watches`, {
      body: { url: FEED_URL, keywords: ["bidrag"] },
    });
    expect(res.statusCode).toBe(201);
    feedWatch = res.json<Watch>();
    expect(feedWatch.source).toMatchObject({ kind: "feed", url: FEED_URL, catalogue: false });
    expect(feedWatch.source.lastFetchedAt).toBeNull();
    expect(feedWatch.keywords).toEqual(["bidrag"]);
    feedId = feedWatch.source.id;

    // Club B follows the same feed (one source, two followers) without keywords.
    const b = await api(clubB.manager.id, "POST", `/clubs/${clubB.id}/watches`, {
      body: { url: FEED_URL },
    });
    expect(b.statusCode).toBe(201);
    expect(b.json<Watch>().source.id).toBe(feedId);

    const { rows } = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE club_id = $1 AND action LIKE 'watch.%'",
      [clubA.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["watch.subscribed", "watch.subscribed"]);

    const list = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches`)
    ).json<WatchList>();
    expect(list.items.map((w) => w.source.id).sort()).toEqual([rfId, feedId].sort());
  });

  it("is for the club's board: read and manage apart, other clubs 404", async () => {
    expect((await api(treasurer.id, "GET", `/clubs/${clubA.id}/watches/items`)).statusCode).toBe(
      200,
    );
    const post = await api(treasurer.id, "POST", `/clubs/${clubA.id}/watches`, {
      body: { sourceId: rfId },
    });
    expect(post.statusCode).toBe(403);
    expect((await api(clubB.manager.id, "GET", `/clubs/${clubA.id}/watches`)).statusCode).toBe(404);
    const patch = await api(
      clubB.manager.id,
      "PATCH",
      `/clubs/${clubB.id}/watches/${feedWatch.id}`,
      {
        body: { keywords: [] },
      },
    );
    expect(patch.statusCode).toBe(404);
  });

  it("stores the first fetch's items without events, then raises events for new matching items", async () => {
    pluginItems = [news("rf-1", "Ny ordförande"), news("rf-2", "Årsmöte")];
    feed = {
      status: 200,
      body: rss([
        { guid: "f-1", title: "Nya regler för bidrag" },
        { guid: "f-2", title: "Sommarläger" },
      ]),
      headers: { etag: '"v1"', "content-type": "application/rss+xml; charset=utf-8" },
    };
    const first = await fetcher.fetchDue();
    expect(first).toMatchObject({ sources: 2, items: 4, events: 0, failed: 0 });
    expect(await events(clubA.id)).toEqual([]);

    // Nothing new: the same items again, and a 304 for the feed.
    await due();
    feed = { status: 304, body: "" };
    expect(await fetcher.fetchDue()).toMatchObject({ sources: 2, items: 0, events: 0 });
    expect(feedRequests.at(-1)?.["if-none-match"]).toBe('"v1"');

    // New items: the plugin's for club A (no keywords), the feed's by keyword per club.
    await due();
    pluginItems = [news("rf-3", "Idrottslyftet"), news("rf-old", "Gammalt", 30), ...pluginItems];
    feed = {
      status: 200,
      body: rss([
        { guid: "f-3", title: "Bidrag till föreningar", description: "Sök senast i maj" },
        { guid: "f-4", title: "Cupresultat" },
        { guid: "f-1", title: "Nya regler för bidrag" },
      ]),
    };
    const third = await fetcher.fetchDue();
    expect(third).toMatchObject({ items: 4, failed: 0 });
    const titles = async (clubId: string) => {
      const ids = (await events(clubId)).map((e) => e.itemId);
      const { rows } = await t.query<{ title: string }>(
        "admin",
        "SELECT title FROM watch_items WHERE id = ANY ($1::uuid[]) ORDER BY title",
        [ids],
      );
      return rows.map((r) => r.title);
    };
    // Old items (published 30 days ago) are stored but raise nothing.
    expect(await titles(clubA.id)).toEqual(["Bidrag till föreningar", "Idrottslyftet"]);
    expect(await titles(clubB.id)).toEqual(["Bidrag till föreningar", "Cupresultat"]);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM watch_items WHERE source_id = $1",
      [feedId],
    );
    expect(rows[0]!.n).toBe(4);
  });

  it("pages the inbox newest first with the club's keywords, read and handled marks", async () => {
    const all = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?limit=50`)
    ).json<WatchItemPage>();
    // The feed's items match "bidrag" only; every RF item.
    expect(all.items.map((i) => i.title).sort()).toEqual(
      [
        "Bidrag till föreningar",
        "Gammalt",
        "Idrottslyftet",
        "Ny ordförande",
        "Nya regler för bidrag",
        "Årsmöte",
      ].sort(),
    );
    expect(all.items.at(-1)!.title).toBe("Gammalt");
    const first = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?limit=2`)
    ).json<WatchItemPage>();
    expect(first.nextCursor).toBe(first.items[1]!.id);
    const second = (
      await api(
        clubA.manager.id,
        "GET",
        `/clubs/${clubA.id}/watches/items?limit=50&cursor=${first.nextCursor}`,
      )
    ).json<WatchItemPage>();
    expect([...first.items, ...second.items].map((i) => i.id)).toEqual(all.items.map((i) => i.id));
    const onlyFeed = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?source=${feedId}`)
    ).json<WatchItemPage>();
    expect(onlyFeed.items).toHaveLength(2);

    const count = async () =>
      (
        await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items/unread-count`)
      ).json<WatchUnreadCount>().count;
    expect(await count()).toBe(6);
    const item = all.items[0]!;
    const read = await api(
      treasurer.id,
      "POST",
      `/clubs/${clubA.id}/watches/items/${item.id}/read`,
    );
    expect(read.statusCode).toBe(204);
    expect(await count()).toBe(5);
    const handledByTreasurer = await api(
      treasurer.id,
      "POST",
      `/clubs/${clubA.id}/watches/items/${item.id}/handled`,
    );
    expect(handledByTreasurer.statusCode).toBe(403);
    const handled = await api(
      clubA.manager.id,
      "POST",
      `/clubs/${clubA.id}/watches/items/${all.items[1]!.id}/handled`,
    );
    expect(handled.statusCode).toBe(204);
    expect(await count()).toBe(4);
    const handledList = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?state=handled`)
    ).json<WatchItemPage>();
    expect(handledList.items.map((i) => i.id)).toEqual([all.items[1]!.id]);

    // Club B sees only its own matches; club A's items of a source B does not follow are 404.
    const b = (
      await api(clubB.manager.id, "GET", `/clubs/${clubB.id}/watches/items?limit=50`)
    ).json<WatchItemPage>();
    expect(b.items.every((i) => i.source.id === feedId)).toBe(true);
    expect(b.items.every((i) => i.readAt === null && i.handledAt === null)).toBe(true);
    const rfItem = all.items.find((i) => i.source.id === rfId)!;
    const other = await api(
      clubB.manager.id,
      "POST",
      `/clubs/${clubB.id}/watches/items/${rfItem.id}/read`,
    );
    expect(other.statusCode).toBe(404);
  });

  it("forwards an item as the club's announcement draft with a link to the source", async () => {
    const page = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?source=${feedId}`)
    ).json<WatchItemPage>();
    const item = page.items.find((i) => i.title === "Bidrag till föreningar")!;
    const res = await api(
      clubA.manager.id,
      "POST",
      `/clubs/${clubA.id}/watches/items/${item.id}/forward`,
      { body: {} },
    );
    expect(res.statusCode).toBe(201);
    const { announcementId } = res.json<ForwardedWatchItem>();
    const { rows } = await t.query<{ title: string; body: string; sent_at: string | null }>(
      "admin",
      "SELECT title, body, sent_at FROM announcements WHERE id = $1 AND club_id = $2",
      [announcementId, clubA.id],
    );
    expect(rows[0]).toMatchObject({ title: "Bidrag till föreningar", sent_at: null });
    expect(rows[0]!.body).toContain("Sök senast i maj");
    expect(rows[0]!.body).toContain("(https://news.example.org/f-3)");
    expect(rows[0]!.body).toContain("Example news");
    const after = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?state=handled`)
    ).json<WatchItemPage>();
    expect(after.items.find((i) => i.id === item.id)?.forwardedAnnouncementId).toBe(announcementId);
    const audit = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE club_id = $1 AND resource_id = $2",
      [clubA.id, item.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["watch.item.forwarded"]);
    // The treasurer may read but not forward.
    const refused = await api(
      treasurer.id,
      "POST",
      `/clubs/${clubA.id}/watches/items/${item.id}/forward`,
      { body: {} },
    );
    expect(refused.statusCode).toBe(403);
  });

  it("changes keywords and unfollows (the follower count follows)", async () => {
    const res = await api(clubA.manager.id, "PATCH", `/clubs/${clubA.id}/watches/${feedWatch.id}`, {
      body: { keywords: ["cup", "bidrag"] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Watch>().keywords).toEqual(["cup", "bidrag"]);
    const followers = async () =>
      (
        await t.query<{ followers: number }>(
          "admin",
          "SELECT followers FROM watch_sources WHERE id = $1",
          [feedId],
        )
      ).rows[0]!.followers;
    expect(await followers()).toBe(2);
    const del = await api(clubA.manager.id, "DELETE", `/clubs/${clubA.id}/watches/${feedWatch.id}`);
    expect(del.statusCode).toBe(204);
    expect(await followers()).toBe(1);
    // The club's read marks stay; the inbox no longer lists the source.
    const page = (
      await api(clubA.manager.id, "GET", `/clubs/${clubA.id}/watches/items?limit=50`)
    ).json<WatchItemPage>();
    expect(page.items.every((i) => i.source.id === rfId)).toBe(true);
  });

  it("backs off a failing source, marks it failing after 3 failures and dead after 7 days", async () => {
    feed = { status: 500, body: "" };
    const state = async () =>
      (
        await t.query<{ status: string; failures: number; last_error: string; hours: number }>(
          "admin",
          `SELECT status, failures, last_error,
             round(extract(epoch FROM next_fetch_at - now()) / 3600)::int AS hours
           FROM watch_sources WHERE id = $1`,
          [feedId],
        )
      ).rows[0]!;
    await due();
    await fetcher.fetchDue();
    expect(await state()).toMatchObject({
      status: "active",
      failures: 1,
      last_error: "http_500",
      hours: 1,
    });
    await due();
    await fetcher.fetchDue();
    await due();
    await fetcher.fetchDue();
    expect(await state()).toMatchObject({ status: "failing", failures: 3, hours: 4 });
    await t.query("admin", "UPDATE watch_sources SET last_success_at = $2 WHERE id = $1", [
      feedId,
      daysAgo(8),
    ]);
    await due();
    await fetcher.fetchDue();
    expect(await state()).toMatchObject({ status: "dead", failures: 4, hours: 8 });
    // A success revives it.
    feed = { status: 200, body: rss([{ guid: "f-5", title: "Tillbaka" }]) };
    await due();
    await fetcher.fetchDue();
    expect(await state()).toMatchObject({ status: "active", failures: 0, hours: 1 });
  });

  it("shows operators the sources' health and lets them disable one", async () => {
    expect((await api(operator.id, "GET", "/ops/watch-sources")).statusCode).toBe(403);
    expect(
      (await api(clubA.manager.id, "GET", "/ops/watch-sources", { mfa: true })).statusCode,
    ).toBe(403);
    const page = (
      await api(operator.id, "GET", "/ops/watch-sources", { mfa: true })
    ).json<OpsWatchSourcePage>();
    const rf = page.items.find((x) => x.id === rfId)!;
    expect(rf).toMatchObject({ followers: 1, addedByClub: false, catalogue: true });
    expect(page.items.find((x) => x.id === feedId)).toMatchObject({
      followers: 1,
      addedByClub: true,
    });
    const disabled = await api(operator.id, "PATCH", `/ops/watch-sources/${rfId}`, {
      body: { enabled: false },
      mfa: true,
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json<{ status: string }>().status).toBe("disabled");
    const follow = await api(clubB.manager.id, "POST", `/clubs/${clubB.id}/watches`, {
      body: { sourceId: rfId },
    });
    expect(follow.statusCode).toBe(409);
    const added = await api(operator.id, "POST", "/ops/watch-sources", {
      body: {
        url: "https://federation.example.org/news.rss",
        country: "SE",
        name: { sv: "Förbundet", en: "The federation", nb: "Forbundet" },
      },
      mfa: true,
    });
    expect(added.statusCode).toBe(201);
    const sources = (
      await api(clubB.manager.id, "GET", `/clubs/${clubB.id}/watch-sources`)
    ).json<WatchSourceList>();
    expect(sources.items.map((x) => x.name.sv)).toContain("Förbundet");
    expect(sources.items.map((x) => x.id)).not.toContain(rfId);
  });
});
