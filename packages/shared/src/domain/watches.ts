// SPDX-License-Identifier: AGPL-3.0-only
// Watches (P3.19 part A): a club follows the news of its federations and
// other sources. A source is an RSS or Atom feed, or a reviewed plugin's
// news source for a site without a feed (ADR 0051); the catalogue comes from
// the country packs, and a club may add any other feed URL. Items keep only
// the title, link, publication time, a short plain summary and the
// categories, never the article (copyright). Forwarding an item creates an
// announcement draft (ADR 0053) that links to the source.

import { z } from "../zod.ts";
import { AnnouncementAudienceSchema } from "./announcements.ts";

export const WATCH_SOURCE_KINDS = ["feed", "plugin"] as const;
export type WatchSourceKind = (typeof WATCH_SOURCE_KINDS)[number];

/**
 * `failing` after three failures in a row (fetched less often), `dead`
 * after seven days without success (operators see it; still tried daily),
 * `disabled` by an operator (never fetched).
 */
export const WATCH_SOURCE_STATUSES = ["active", "failing", "dead", "disabled"] as const;
export type WatchSourceStatus = (typeof WATCH_SOURCE_STATUSES)[number];

export const WATCH_LIMITS = {
  /** Sources a club follows at most. */
  subscriptions: 50,
  keywords: 10,
  keyword: 40,
  /** A feed URL a club or an operator adds. */
  url: 500,
  /** New items kept per fetch. */
  itemsPerFetch: 50,
  /** Unread items counted at most (shown as "99+"). */
  unreadCount: 100,
} as const;

/** Days an item is kept (decision 4). */
/**
 * Whether an item matches a watch's keywords (none: every item): any
 * keyword in its title, summary or categories, ignoring case. The inbox's
 * SQL filter matches the same way.
 */
export function watchItemMatches(
  item: { title: string; summary: string | null; categories: readonly string[] },
  keywords: readonly string[],
): boolean {
  if (keywords.length === 0) return true;
  const text = `${item.title} ${item.summary ?? ""} ${item.categories.join(" ")}`.toLowerCase();
  return keywords.some((k) => text.includes(k.toLowerCase()));
}

export const WATCH_ITEM_RETENTION_DAYS = 365;
/** Days a source a club added is kept once nobody follows it. */
export const WATCH_UNFOLLOWED_SOURCE_DAYS = 30;

/**
 * What is wrong with a feed URL a club or an operator enters, if anything:
 * HTTPS only, no user name or password, the default port (443) only, at
 * most 500 characters. Where it may lead (public addresses only) is checked
 * when it is fetched (safeFetch).
 */
export function watchFeedUrlProblem(input: string): "invalid" | "not_https" | "port" | null {
  if (input.length > WATCH_LIMITS.url) return "invalid";
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "https:") return "not_https";
  if (url.username || url.password || !url.hostname) return "invalid";
  if (url.port !== "" && url.port !== "443") return "port";
  return null;
}

/** The URL as stored: parsed and serialised, without a fragment. */
export function normaliseWatchFeedUrl(input: string): string {
  return new URL(input.trim()).toString().replace(/#.*$/, "");
}

const Keyword = z.string().trim().min(1).max(WATCH_LIMITS.keyword);
const Keywords = z
  .array(Keyword)
  .max(WATCH_LIMITS.keywords)
  .refine(
    (list) => new Set(list.map((k) => k.toLocaleLowerCase())).size === list.length,
    "duplicate_keyword",
  );

const FeedUrl = z
  .string()
  .trim()
  .min(1)
  .max(WATCH_LIMITS.url)
  .refine((url) => watchFeedUrlProblem(url) === null, "feed_url");

const time = z.iso.datetime({ offset: true });

/** A name in the app's languages (a catalogue entry's, or a feed's own title in each). */
const NameSchema = z.object({
  sv: z.string().optional(),
  en: z.string().optional(),
  nb: z.string().optional(),
});

export const WatchSourceSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(WATCH_SOURCE_KINDS),
    name: NameSchema,
    /** The feed's URL, or the page a plugin source reads. */
    url: z.string(),
    /** ISO 3166-1 alpha-2; null: any country. */
    country: z.string().nullable(),
    catalogue: z.boolean(),
    status: z.enum(WATCH_SOURCE_STATUSES),
    /** Null until it has been fetched once (a feed just added: pending). */
    lastFetchedAt: time.nullable(),
    lastSuccessAt: time.nullable(),
    /** The club's watch of the source, if it follows it. */
    watchId: z.uuid().nullable(),
  })
  .openapi("WatchSource");
export type WatchSource = z.infer<typeof WatchSourceSchema>;

export const WatchSourceListSchema = z
  .object({ items: z.array(WatchSourceSchema) })
  .openapi("WatchSourceList");
export type WatchSourceList = z.infer<typeof WatchSourceListSchema>;

export const WatchSchema = z
  .object({
    id: z.uuid(),
    source: WatchSourceSchema,
    keywords: z.array(z.string()),
    createdAt: time,
    updatedAt: time,
  })
  .openapi("Watch");
export type Watch = z.infer<typeof WatchSchema>;

export const WatchListSchema = z.object({ items: z.array(WatchSchema) }).openapi("WatchList");
export type WatchList = z.infer<typeof WatchListSchema>;

/** Follow a catalogue source (`sourceId`) or a feed by its URL (`url`). */
export const CreateWatchSchema = z
  .object({
    sourceId: z.uuid().optional(),
    url: FeedUrl.optional(),
    keywords: Keywords.default([]),
  })
  .strict()
  .refine((input) => (input.sourceId === undefined) !== (input.url === undefined), {
    message: "source_or_url",
  })
  .openapi("CreateWatch");
export type CreateWatchInput = z.infer<typeof CreateWatchSchema>;

export const UpdateWatchSchema = z.object({ keywords: Keywords }).strict().openapi("UpdateWatch");
export type UpdateWatchInput = z.infer<typeof UpdateWatchSchema>;

export const WATCH_ITEM_STATES = ["all", "unread", "handled"] as const;
export type WatchItemState = (typeof WATCH_ITEM_STATES)[number];

/** The inbox: keyset by the item (newest first), one source or all, unread, handled or all. */
export const WatchItemsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  source: z.uuid().optional(),
  state: z.enum(WATCH_ITEM_STATES).default("all"),
});
export type WatchItemsQuery = z.infer<typeof WatchItemsQuerySchema>;

export const WatchItemSchema = z
  .object({
    id: z.uuid(),
    source: z.object({ id: z.uuid(), name: NameSchema }),
    title: z.string(),
    /** The item on the source's site (forwarding links there, never copies it). */
    link: z.string().nullable(),
    publishedAt: time.nullable(),
    fetchedAt: time,
    /** Plain text, at most 500 characters. */
    summary: z.string().nullable(),
    categories: z.array(z.string()),
    readAt: time.nullable(),
    handledAt: time.nullable(),
    /** The announcement draft it was forwarded as. */
    forwardedAnnouncementId: z.uuid().nullable(),
  })
  .openapi("WatchItem");
export type WatchItem = z.infer<typeof WatchItemSchema>;

export const WatchItemPageSchema = z
  .object({ items: z.array(WatchItemSchema), nextCursor: z.uuid().nullable() })
  .openapi("WatchItemPage");
export type WatchItemPage = z.infer<typeof WatchItemPageSchema>;

export const WatchUnreadCountSchema = z
  .object({
    /** At most WATCH_LIMITS.unreadCount. */
    count: z.number().int(),
  })
  .openapi("WatchUnreadCount");
export type WatchUnreadCount = z.infer<typeof WatchUnreadCountSchema>;

/** Forward an item as the club's announcement draft; without an audience it goes to the club. */
export const ForwardWatchItemSchema = z
  .object({ audience: AnnouncementAudienceSchema.optional() })
  .strict()
  .openapi("ForwardWatchItem");
export type ForwardWatchItemInput = z.infer<typeof ForwardWatchItemSchema>;

export const ForwardedWatchItemSchema = z
  .object({ announcementId: z.uuid() })
  .openapi("ForwardedWatchItem");
export type ForwardedWatchItem = z.infer<typeof ForwardedWatchItemSchema>;

// --- Operators ---------------------------------------------------------------

export const OpsWatchSourceSchema = WatchSourceSchema.omit({ watchId: true })
  .extend({
    /** Added by a club (not in the catalogue); which club is not shown. */
    addedByClub: z.boolean(),
    failures: z.number().int(),
    /** The last failure's code (timeout, bad_status, parse, private_address, ...). */
    lastError: z.string().nullable(),
    nextFetchAt: time,
    /** How many clubs follow it (a count, never which). */
    followers: z.number().int(),
  })
  .openapi("OpsWatchSource");
export type OpsWatchSource = z.infer<typeof OpsWatchSourceSchema>;

export const OpsWatchSourcesQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(WATCH_SOURCE_STATUSES).optional(),
});
export type OpsWatchSourcesQuery = z.infer<typeof OpsWatchSourcesQuerySchema>;

export const OpsWatchSourcePageSchema = z
  .object({ items: z.array(OpsWatchSourceSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsWatchSourcePage");
export type OpsWatchSourcePage = z.infer<typeof OpsWatchSourcePageSchema>;

/** A feed added to the catalogue by an operator (a club's source with the URL joins it). */
export const CreateCatalogueWatchSourceSchema = z
  .object({
    url: FeedUrl,
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    name: z
      .object({
        sv: z.string().trim().min(1).max(200),
        en: z.string().trim().min(1).max(200),
        nb: z.string().trim().min(1).max(200),
      })
      .strict(),
  })
  .strict()
  .openapi("CreateCatalogueWatchSource");
export type CreateCatalogueWatchSourceInput = z.infer<typeof CreateCatalogueWatchSourceSchema>;

export const UpdateOpsWatchSourceSchema = z
  .object({ enabled: z.boolean() })
  .strict()
  .openapi("UpdateOpsWatchSource");
export type UpdateOpsWatchSourceInput = z.infer<typeof UpdateOpsWatchSourceSchema>;

export const OpsWatchSourceCreatedSchema = z
  .object({ id: z.uuid() })
  .openapi("OpsWatchSourceCreated");

// --- Routes ------------------------------------------------------------------

export const WatchParamsSchema = z.object({ clubId: z.uuid(), watchId: z.uuid() });
export const WatchItemParamsSchema = z.object({ clubId: z.uuid(), itemId: z.uuid() });
export const OpsWatchSourceParamsSchema = z.object({ sourceId: z.uuid() });
