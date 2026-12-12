// SPDX-License-Identifier: AGPL-3.0-only
// Fetching watched sources (P3.19 part A, decision 3), the API job
// `watches:fetch` (every 15 minutes): it runs in the API process because
// plugin sources need the plugins registry (ADR 0051, ADR 0033).
// - Each pass takes the sources due that at least one club follows (a
//   lease keeps two passes apart) and fetches each once for every club:
//   a feed through safeFetch (HTTPS, public addresses checked after DNS and
//   on every redirect, port 443 only, size and time limits, no cookies, a
//   fixed user agent) with ETag/If-Modified-Since, parsed by parseFeed; a
//   plugin source through PluginsService.fetchNews.
// - The network call is outside any transaction; the result of each source
//   is stored in its own system transaction: new items (by guid, at most 50
//   per fetch), the source's health, and one `watch.item.new` per new item
//   and club whose keywords match, in the club's outbox.
// - A source fetched for the first time raises no events (its backlog is
//   not news), nor do items published more than 14 days ago.
// - Failures back off (1, 2, 4 … hours, at most a day): `failing` after
//   three, `dead` after seven days without success; success resets.
// Logs carry the source's ID, counts and codes only.

import { type Database, inClub, outbox } from "@clubadmin/db";
import { type FeedItem, FeedParseError, parseFeed } from "@clubadmin/server-kit/feeds";
import {
  safeFetch,
  SafeFetchError,
  type SafeFetchResponse,
} from "@clubadmin/server-kit/safe-fetch";
import { WATCH_LIMITS, watchItemMatches } from "@clubadmin/shared";

import { isDomainError } from "../../platform/domain/domain-error.ts";
import type { NewsItem, PluginsService } from "../plugins/index.ts";
import * as repo from "./watches.repository.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Sources fetched per pass; the next pass (15 minutes later) takes the rest. */
export const SOURCES_PER_PASS = 100;
/** How long a claimed source is kept from other passes. */
const LEASE_MS = 30 * 60 * 1000;
export const FAILING_AFTER = 3;
export const DEAD_AFTER_DAYS = 7;
/** Items published longer ago than this are stored but raise no event. */
const NEWS_MAX_AGE_MS = 14 * DAY_MS;
const FEED_MAX_BYTES = 2 * 1024 * 1024;
const FEED_TIMEOUT_MS = 15_000;

/** A feed's HTTP request (tests inject a fixture). */
export type FeedFetch = (
  url: string,
  headers: Record<string, string>,
) => Promise<Pick<SafeFetchResponse, "status" | "headers" | "body">>;

export interface FetcherDeps {
  plugins: Pick<PluginsService, "fetchNews">;
  /** Hosts that may resolve to private addresses (development fixtures; refused in production). */
  privateHosts?: readonly string[];
  fetchFeed?: FeedFetch;
  now?: () => Date;
  log?: (fields: Record<string, string | number>, message: string) => void;
}

export interface FetchSummary {
  sources: number;
  items: number;
  events: number;
  failed: number;
}

type Outcome =
  | {
      kind: "items";
      items: repo.NewItem[];
      title: string | null;
      cache: { etag: string | null; lastModified: string | null } | null;
    }
  | { kind: "not_modified" }
  | { kind: "failed"; code: string };

const LINK = /^https?:\/\//i;
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/** A feed's or plugin's item as stored (lengths and link checked), or null without a title. */
function normalise(item: {
  guid: string;
  title: string;
  link: string | null;
  publishedAt: Date | null;
  summary: string | null;
  categories: readonly string[];
}): repo.NewItem | null {
  const title = clip(item.title.trim(), 300);
  const guid = clip(item.guid.trim() || (item.link ?? "").trim(), 500);
  if (!title || !guid) return null;
  const link = item.link && LINK.test(item.link) && item.link.length <= 2000 ? item.link : null;
  const publishedAt =
    item.publishedAt && !Number.isNaN(item.publishedAt.getTime()) ? item.publishedAt : null;
  return {
    guid,
    title,
    link,
    publishedAt,
    summary: item.summary ? clip(item.summary.trim(), 500) || null : null,
    categories: item.categories
      .map((c) => clip(c.trim(), 60))
      .filter(Boolean)
      .slice(0, 10),
  };
}

/** The newest items first (undated last), at most the per-fetch limit, one per guid. */
function newest(items: readonly (repo.NewItem | null)[]): repo.NewItem[] {
  const seen = new Set<string>();
  return items
    .filter((i): i is repo.NewItem => i !== null)
    .filter((i) => !seen.has(i.guid) && Boolean(seen.add(i.guid)))
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
    .slice(0, WATCH_LIMITS.itemsPerFetch);
}

/** The text of a feed's body: the charset of the header or the XML declaration, else UTF-8. */
export function decodeFeed(body: Buffer, contentType: string | undefined): string {
  const declared =
    /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1] ??
    /^<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(body.subarray(0, 200).toString("latin1"))?.[1];
  try {
    return new TextDecoder(declared ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

export class WatchesFetcher {
  private readonly db: Database;
  private readonly d: FetcherDeps;
  private readonly fetchFeed: FeedFetch;

  constructor(db: Database, deps: FetcherDeps) {
    this.db = db;
    this.d = deps;
    const privateHosts = deps.privateHosts ?? [];
    this.fetchFeed =
      deps.fetchFeed ??
      ((url, headers) =>
        safeFetch(url, {
          headers,
          maxBytes: FEED_MAX_BYTES,
          timeoutMs: FEED_TIMEOUT_MS,
          defaultPortOnly: true,
          ...(privateHosts.length > 0 ? { privateHosts } : {}),
        }));
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** One pass: the sources due now, each fetched once and stored on its own. */
  async fetchDue(): Promise<FetchSummary> {
    const sources = await this.db.withSystem("watches:fetch", {}, (tx) =>
      repo.claimDue(tx, { now: this.now(), limit: SOURCES_PER_PASS, leaseMs: LEASE_MS }),
    );
    const summary: FetchSummary = { sources: sources.length, items: 0, events: 0, failed: 0 };
    for (const source of sources) {
      const result = await this.fetchSource(source);
      summary.items += result.items;
      summary.events += result.events;
      if (result.failed) summary.failed += 1;
    }
    return summary;
  }

  /** Fetches one source and stores the outcome (exported for tests). */
  async fetchSource(
    source: repo.SourceRow,
  ): Promise<{ items: number; events: number; failed: boolean }> {
    const outcome = await this.fetch(source);
    const now = this.now();
    return this.db.withSystem("watches:fetch", {}, async (tx) => {
      if (outcome.kind === "failed") {
        await repo.recordFailure(tx, {
          sourceId: source.id,
          now,
          code: outcome.code,
          failingAfter: FAILING_AFTER,
          deadAfterDays: DEAD_AFTER_DAYS,
        });
        this.d.log?.({ sourceId: source.id, code: outcome.code }, "watch source failed");
        return { items: 0, events: 0, failed: true };
      }
      const added =
        outcome.kind === "items"
          ? await repo.insertItems(tx, { sourceId: source.id, items: outcome.items, now })
          : [];
      await repo.recordSuccess(tx, {
        sourceId: source.id,
        now,
        nextAt: new Date(now.getTime() + HOUR_MS),
        cache: outcome.kind === "items" ? outcome.cache : null,
        title: outcome.kind === "items" ? outcome.title : null,
      });
      let events = 0;
      // The first fetch's items are the source's backlog, not news.
      const news = source.lastSuccessAt
        ? added.filter(
            (i) => !i.publishedAt || i.publishedAt.getTime() >= now.getTime() - NEWS_MAX_AGE_MS,
          )
        : [];
      if (news.length > 0) {
        for (const club of await repo.followersOf(tx, source.id)) {
          const payloads = news
            .filter((item) => watchItemMatches(item, club.keywords))
            .map((item) => ({ clubId: club.clubId, itemId: item.id, sourceId: source.id }));
          if (payloads.length === 0) continue;
          await inClub(tx, club.clubId, () => outbox.publishMany(tx, "watch.item.new", payloads));
          events += payloads.length;
        }
      }
      this.d.log?.(
        { sourceId: source.id, items: added.length, events },
        outcome.kind === "not_modified" ? "watch source not modified" : "watch source fetched",
      );
      return { items: added.length, events, failed: false };
    });
  }

  private async fetch(source: repo.SourceRow): Promise<Outcome> {
    try {
      if (source.kind === "plugin") {
        const items = await this.d.plugins.fetchNews(source.pluginKey!, source.pluginSource!);
        return { kind: "items", items: newest(items.map(fromPlugin)), title: null, cache: null };
      }
      const headers: Record<string, string> = {
        accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.1",
      };
      if (source.etag) headers["if-none-match"] = source.etag;
      if (source.lastModified) headers["if-modified-since"] = source.lastModified;
      const res = await this.fetchFeed(source.url, headers);
      if (res.status === 304) return { kind: "not_modified" };
      if (res.status < 200 || res.status > 299)
        return { kind: "failed", code: `http_${res.status}` };
      const feed = parseFeed(decodeFeed(res.body, res.headers["content-type"]), source.url);
      return {
        kind: "items",
        items: newest(feed.items.map(fromFeed)),
        title: feed.title ? clip(feed.title.trim(), 300) || null : null,
        cache: {
          etag: res.headers.etag ? clip(res.headers.etag, 500) : null,
          lastModified: res.headers["last-modified"]
            ? clip(res.headers["last-modified"], 100)
            : null,
        },
      };
    } catch (error) {
      if (error instanceof SafeFetchError) return { kind: "failed", code: error.code };
      if (error instanceof FeedParseError) return { kind: "failed", code: "parse" };
      if (isDomainError(error)) return { kind: "failed", code: error.code };
      return { kind: "failed", code: "error" };
    }
  }
}

const fromFeed = (item: FeedItem) => normalise(item);

const fromPlugin = (item: NewsItem) =>
  normalise({ ...item, publishedAt: item.publishedAt ? new Date(item.publishedAt) : null });
