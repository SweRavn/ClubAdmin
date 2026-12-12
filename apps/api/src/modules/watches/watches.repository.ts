// SPDX-License-Identifier: AGPL-3.0-only
// Tables of watches (P3.19 part A): the global sources and items, a club's
// subscriptions and item states (tenant RLS). Club lookups start from the
// club's subscriptions (club_id, source_id) and reach items through
// watch_items_source_idx (source_id, sort_at, id); the fetch job starts from
// the due index; operators from the source's ID.

import { sql, type Tx } from "@clubadmin/db";
import type { WatchItemState, WatchSourceKind, WatchSourceStatus } from "@clubadmin/shared";

type Names = { sv?: string; en?: string; nb?: string };

const date = (value: string | null): Date | null => (value ? new Date(value) : null);
/** A text[] from a list of strings (as JSON: any character is safe). */
const textArray = (list: readonly string[]) => sql`
  (SELECT coalesce(array_agg(x ORDER BY n), '{}'::text[])
   FROM jsonb_array_elements_text(${JSON.stringify(list)}::jsonb) WITH ORDINALITY AS t (x, n))`;

// --- Sources -------------------------------------------------------------------

export interface SourceRow {
  id: string;
  kind: WatchSourceKind;
  url: string;
  pluginKey: string | null;
  pluginSource: string | null;
  catalogueKey: string | null;
  country: string | null;
  catalogue: boolean;
  addedByClub: boolean;
  name: Names | null;
  title: string | null;
  status: WatchSourceStatus;
  failures: number;
  lastError: string | null;
  followers: number;
  lastFetchedAt: Date | null;
  lastSuccessAt: Date | null;
  nextFetchAt: Date;
  etag: string | null;
  lastModified: string | null;
}

type SourceDb = {
  id: string;
  kind: WatchSourceKind;
  url: string;
  plugin_key: string | null;
  plugin_source: string | null;
  catalogue_key: string | null;
  country: string | null;
  catalogue: boolean;
  added_by_club: boolean;
  name: Names | null;
  title: string | null;
  status: WatchSourceStatus;
  failures: number;
  last_error: string | null;
  followers: number;
  last_fetched_at: string | null;
  last_success_at: string | null;
  next_fetch_at: string;
  etag: string | null;
  last_modified: string | null;
};

const SOURCE_COLUMNS = sql`
  w.id, w.kind, w.url, w.plugin_key, w.plugin_source, w.catalogue_key, w.country, w.catalogue,
  (w.added_by_club_id IS NOT NULL) AS added_by_club, w.name, w.title, w.status, w.failures,
  w.last_error, w.followers, w.last_fetched_at::text AS last_fetched_at,
  w.last_success_at::text AS last_success_at, w.next_fetch_at::text AS next_fetch_at, w.etag,
  w.last_modified`;

const sourceRow = (r: SourceDb): SourceRow => ({
  id: r.id,
  kind: r.kind,
  url: r.url,
  pluginKey: r.plugin_key,
  pluginSource: r.plugin_source,
  catalogueKey: r.catalogue_key,
  country: r.country,
  catalogue: r.catalogue,
  addedByClub: r.added_by_club,
  name: r.name,
  title: r.title,
  status: r.status,
  failures: r.failures,
  lastError: r.last_error,
  followers: r.followers,
  lastFetchedAt: date(r.last_fetched_at),
  lastSuccessAt: date(r.last_success_at),
  nextFetchAt: new Date(r.next_fetch_at),
  etag: r.etag,
  lastModified: r.last_modified,
});

export async function findSource(tx: Tx, id: string, forUpdate = false): Promise<SourceRow | null> {
  const { rows } = await tx.execute<SourceDb>(sql`
    SELECT ${SOURCE_COLUMNS} FROM public.watch_sources w WHERE w.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? sourceRow(rows[0]) : null;
}

/** A catalogue entry by its pack key, or the source with its URL or plugin source. */
export async function findCatalogueMatch(
  tx: Tx,
  input: { key: string; url: string | null; plugin: { key: string; source: string } | null },
): Promise<SourceRow | null> {
  const { rows } = await tx.execute<SourceDb>(sql`
    SELECT ${SOURCE_COLUMNS} FROM public.watch_sources w
    WHERE w.catalogue_key = ${input.key}
      OR (${input.url}::text IS NOT NULL AND w.kind = 'feed' AND w.url = ${input.url})
      OR (${input.plugin?.key ?? null}::text IS NOT NULL AND w.kind = 'plugin'
          AND w.plugin_key = ${input.plugin?.key ?? null} AND w.plugin_source = ${input.plugin?.source ?? null})
    ORDER BY (w.catalogue_key = ${input.key}) DESC NULLS LAST LIMIT 1`);
  return rows[0] ? sourceRow(rows[0]) : null;
}

export async function insertCatalogueSource(
  tx: Tx,
  input: {
    key: string | null;
    kind: WatchSourceKind;
    url: string;
    plugin: { key: string; source: string } | null;
    country: string | null;
    name: Names;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.watch_sources (kind, url, plugin_key, plugin_source, catalogue_key, country,
      catalogue, name)
    VALUES (${input.kind}, ${input.url}, ${input.plugin?.key ?? null}, ${input.plugin?.source ?? null},
      ${input.key}, ${input.country}, true, ${JSON.stringify(input.name)}::jsonb)
    RETURNING id`);
  return rows[0]!.id;
}

/** Makes a source a catalogue entry (a club's feed joining the catalogue keeps its followers). */
export async function updateCatalogueSource(
  tx: Tx,
  id: string,
  input: { key: string | null; url: string; country: string | null; name: Names },
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.watch_sources
    SET catalogue = true, added_by_club_id = NULL, catalogue_key = coalesce(${input.key}, catalogue_key),
      url = ${input.url}, country = ${input.country}, name = ${JSON.stringify(input.name)}::jsonb
    WHERE id = ${id}::uuid
      AND (NOT catalogue OR catalogue_key IS DISTINCT FROM coalesce(${input.key}, catalogue_key)
        OR url <> ${input.url} OR country IS DISTINCT FROM ${input.country}
        OR name IS DISTINCT FROM ${JSON.stringify(input.name)}::jsonb)`);
  return (rowCount ?? 0) > 0;
}

/** The source of a feed URL (an existing one, or a new one added by the club). */
export async function feedSource(tx: Tx, url: string): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`SELECT app.watch_feed_source(${url}) AS id`,
  );
  return rows[0]!.id;
}

export interface ClubSourceRow extends SourceRow {
  watchId: string | null;
}

/**
 * The catalogue of the club's country (and of no country) with the club's
 * watch of each, and the other sources the club follows
 * (watch_sources_catalogue_idx; the club's subscriptions by club).
 */
export async function clubSources(tx: Tx, clubId: string): Promise<ClubSourceRow[]> {
  const { rows } = await tx.execute<SourceDb & { watch_id: string | null }>(sql`
    WITH mine AS (
      SELECT id, source_id FROM public.club_watch_subscriptions WHERE club_id = ${clubId}::uuid),
    country AS (SELECT country FROM public.clubs WHERE id = ${clubId}::uuid)
    SELECT ${SOURCE_COLUMNS}, m.id AS watch_id
    FROM public.watch_sources w LEFT JOIN mine m ON m.source_id = w.id
    WHERE w.catalogue AND w.status <> 'disabled'
      AND (w.country IS NULL OR w.country = (SELECT country FROM country))
    UNION ALL
    SELECT ${SOURCE_COLUMNS}, m.id AS watch_id
    FROM mine m JOIN public.watch_sources w ON w.id = m.source_id
    WHERE NOT (w.catalogue AND w.status <> 'disabled'
      AND (w.country IS NULL OR w.country = (SELECT country FROM country)))
    ORDER BY catalogue DESC, id
    LIMIT 500`);
  return rows.map((r) => ({ ...sourceRow(r), watchId: r.watch_id }));
}

// --- Subscriptions -------------------------------------------------------------

export interface WatchRow {
  id: string;
  sourceId: string;
  keywords: string[];
  createdAt: Date;
  updatedAt: Date;
  source: SourceRow;
}

type WatchDb = SourceDb & {
  watch_id: string;
  keywords: string[];
  watch_created_at: string;
  watch_updated_at: string;
};

const watchRow = (r: WatchDb): WatchRow => ({
  id: r.watch_id,
  sourceId: r.id,
  keywords: r.keywords,
  createdAt: new Date(r.watch_created_at),
  updatedAt: new Date(r.watch_updated_at),
  source: sourceRow(r),
});

const WATCH_COLUMNS = sql`
  ${SOURCE_COLUMNS}, s.id AS watch_id, s.keywords, s.created_at::text AS watch_created_at,
  s.updated_at::text AS watch_updated_at`;

/** The club's watches, oldest first (club_watch_subscriptions_source_unique). */
export async function watches(tx: Tx, clubId: string): Promise<WatchRow[]> {
  const { rows } = await tx.execute<WatchDb>(sql`
    SELECT ${WATCH_COLUMNS}
    FROM public.club_watch_subscriptions s JOIN public.watch_sources w ON w.id = s.source_id
    WHERE s.club_id = ${clubId}::uuid ORDER BY s.id LIMIT 200`);
  return rows.map(watchRow);
}

export async function findWatch(
  tx: Tx,
  clubId: string,
  id: string,
  forUpdate = false,
): Promise<WatchRow | null> {
  const { rows } = await tx.execute<WatchDb>(sql`
    SELECT ${WATCH_COLUMNS}
    FROM public.club_watch_subscriptions s JOIN public.watch_sources w ON w.id = s.source_id
    WHERE s.club_id = ${clubId}::uuid AND s.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE OF s` : sql``}`);
  return rows[0] ? watchRow(rows[0]) : null;
}

export async function watchCount(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.club_watch_subscriptions WHERE club_id = ${clubId}::uuid`);
  return rows[0]?.n ?? 0;
}

/** A new watch; null when the club follows the source already. */
export async function insertWatch(
  tx: Tx,
  input: { clubId: string; sourceId: string; keywords: readonly string[]; by: string },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.club_watch_subscriptions (club_id, source_id, keywords, created_by_person_id)
    VALUES (${input.clubId}::uuid, ${input.sourceId}::uuid, ${textArray(input.keywords)},
      ${input.by}::uuid)
    ON CONFLICT (club_id, source_id) DO NOTHING
    RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function updateWatch(tx: Tx, id: string, keywords: readonly string[]): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_watch_subscriptions SET keywords = ${textArray(keywords)}
    WHERE id = ${id}::uuid`);
}

export async function deleteWatch(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.club_watch_subscriptions WHERE id = ${id}::uuid`);
}

// --- Items ---------------------------------------------------------------------

/**
 * Whether an item matches a watch's keywords: none, or one of them in its
 * title, summary or categories, ignoring case. `i` is the item, `k` the
 * keywords (SQL expressions).
 */
const matches = (keywords: ReturnType<typeof sql>) => sql`
  (cardinality(${keywords}) = 0 OR EXISTS (
    SELECT 1 FROM unnest(${keywords}) kw
    WHERE strpos(lower(i.title || ' ' || coalesce(i.summary, '') || ' '
      || array_to_string(i.categories, ' ')), lower(kw)) > 0))`;

// Correlated lookups by (club, item) (the states' unique index): the item
// index keeps its order and the page stops at its limit.
const stateFilter = (clubId: string, state: WatchItemState) =>
  state === "unread"
    ? sql`AND NOT EXISTS (SELECT 1 FROM public.club_watch_item_states r
        WHERE r.club_id = ${clubId}::uuid AND r.item_id = i.id AND r.read_at IS NOT NULL)`
    : state === "handled"
      ? sql`AND EXISTS (SELECT 1 FROM public.club_watch_item_states h
          WHERE h.club_id = ${clubId}::uuid AND h.item_id = i.id AND h.handled_at IS NOT NULL)`
      : sql``;

export interface ItemRow {
  id: string;
  sourceId: string;
  sourceName: Names | null;
  sourceTitle: string | null;
  sourceUrl: string;
  title: string;
  link: string | null;
  publishedAt: Date | null;
  fetchedAt: Date;
  summary: string | null;
  categories: string[];
  readAt: Date | null;
  handledAt: Date | null;
  forwardedAnnouncementId: string | null;
}

type ItemDb = {
  id: string;
  source_id: string;
  source_name: Names | null;
  source_title: string | null;
  source_url: string;
  title: string;
  link: string | null;
  published_at: string | null;
  fetched_at: string;
  summary: string | null;
  categories: string[];
  read_at: string | null;
  handled_at: string | null;
  forwarded_announcement_id: string | null;
};

const itemRow = (r: ItemDb): ItemRow => ({
  id: r.id,
  sourceId: r.source_id,
  sourceName: r.source_name,
  sourceTitle: r.source_title,
  sourceUrl: r.source_url,
  title: r.title,
  link: r.link,
  publishedAt: date(r.published_at),
  fetchedAt: new Date(r.fetched_at),
  summary: r.summary,
  categories: r.categories,
  readAt: date(r.read_at),
  handledAt: date(r.handled_at),
  forwardedAnnouncementId: r.forwarded_announcement_id,
});

/** The keyset position of an item (its sort time), or null when unknown. */
export async function itemPosition(tx: Tx, id: string): Promise<string | null> {
  const { rows } = await tx.execute<{ sort_at: string }>(sql`
    SELECT sort_at::text AS sort_at FROM public.watch_items WHERE id = ${id}::uuid`);
  return rows[0]?.sort_at ?? null;
}

/**
 * The club's inbox, newest first: for each followed source (or the one
 * asked for) its next matching items from the item index, then merged. The
 * cost follows the club's subscriptions and the page, never all items.
 */
export async function inbox(
  tx: Tx,
  input: {
    clubId: string;
    sourceId: string | null;
    state: WatchItemState;
    after: { sortAt: string; id: string } | null;
    limit: number;
  },
): Promise<ItemRow[]> {
  const after = input.after;
  const { rows } = await tx.execute<ItemDb>(sql`
    WITH subs AS (
      SELECT s.source_id, s.keywords FROM public.club_watch_subscriptions s
      WHERE s.club_id = ${input.clubId}::uuid
        AND (${input.sourceId}::uuid IS NULL OR s.source_id = ${input.sourceId}::uuid))
    SELECT x.id, x.source_id, w.name AS source_name, w.title AS source_title, w.url AS source_url,
      x.title, x.link, x.published_at::text AS published_at, x.fetched_at::text AS fetched_at,
      x.summary, x.categories, st.read_at::text AS read_at, st.handled_at::text AS handled_at,
      st.forwarded_announcement_id
    FROM subs
    CROSS JOIN LATERAL (
      SELECT i.id, i.source_id, i.title, i.link, i.published_at, i.fetched_at, i.summary,
        i.categories, i.sort_at
      FROM public.watch_items i
      WHERE i.source_id = subs.source_id
        ${after ? sql`AND (i.sort_at, i.id) < (${after.sortAt}::timestamptz, ${after.id}::uuid)` : sql``}
        AND ${matches(sql`subs.keywords`)}
        ${stateFilter(input.clubId, input.state)}
      ORDER BY i.sort_at DESC, i.id DESC
      LIMIT ${input.limit}
    ) x
    LEFT JOIN public.club_watch_item_states st
      ON st.club_id = ${input.clubId}::uuid AND st.item_id = x.id
    JOIN public.watch_sources w ON w.id = x.source_id
    ORDER BY x.sort_at DESC, x.id DESC
    LIMIT ${input.limit}`);
  return rows.map(itemRow);
}

/** Unread matching items of the club's followed sources, counted up to `max`. */
export async function unreadCount(tx: Tx, clubId: string, max: number): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (
      SELECT 1 FROM public.club_watch_subscriptions s
      CROSS JOIN LATERAL (
        SELECT 1 FROM public.watch_items i
        WHERE i.source_id = s.source_id AND ${matches(sql`s.keywords`)}
          ${stateFilter(clubId, "unread")}
        ORDER BY i.sort_at DESC, i.id DESC
        LIMIT ${max}
      ) x
      WHERE s.club_id = ${clubId}::uuid
      LIMIT ${max}
    ) y`);
  return rows[0]?.n ?? 0;
}

/** An item of a source the club follows, with the club's state and language. */
export async function clubItem(
  tx: Tx,
  clubId: string,
  itemId: string,
): Promise<(ItemRow & { clubLocale: string }) | null> {
  const { rows } = await tx.execute<ItemDb & { club_locale: string }>(sql`
    SELECT i.id, i.source_id, w.name AS source_name, w.title AS source_title, w.url AS source_url,
      i.title, i.link, i.published_at::text AS published_at, i.fetched_at::text AS fetched_at,
      i.summary, i.categories, st.read_at::text AS read_at, st.handled_at::text AS handled_at,
      st.forwarded_announcement_id,
      (SELECT default_locale FROM public.clubs WHERE id = ${clubId}::uuid) AS club_locale
    FROM public.watch_items i
    JOIN public.club_watch_subscriptions s ON s.source_id = i.source_id AND s.club_id = ${clubId}::uuid
    JOIN public.watch_sources w ON w.id = i.source_id
    LEFT JOIN public.club_watch_item_states st ON st.club_id = ${clubId}::uuid AND st.item_id = i.id
    WHERE i.id = ${itemId}::uuid`);
  return rows[0] ? { ...itemRow(rows[0]), clubLocale: rows[0].club_locale } : null;
}

/** Marks an item read (and handled, forwarded): first times only, so a repeat changes nothing. */
export async function markItem(
  tx: Tx,
  input: {
    clubId: string;
    itemId: string;
    by: string;
    handled: boolean;
    announcementId?: string;
  },
): Promise<void> {
  const announcement = input.announcementId ?? null;
  await tx.execute(sql`
    INSERT INTO public.club_watch_item_states AS st (club_id, item_id, read_at, read_by_person_id,
      handled_at, handled_by_person_id, forwarded_announcement_id)
    VALUES (${input.clubId}::uuid, ${input.itemId}::uuid, now(), ${input.by}::uuid,
      ${input.handled ? sql`now()` : sql`NULL`}, ${input.handled ? input.by : null}::uuid,
      ${announcement}::uuid)
    ON CONFLICT (club_id, item_id) DO UPDATE SET
      read_at = coalesce(st.read_at, excluded.read_at),
      read_by_person_id = coalesce(st.read_by_person_id, excluded.read_by_person_id),
      handled_at = coalesce(st.handled_at, excluded.handled_at),
      handled_by_person_id = coalesce(st.handled_by_person_id, excluded.handled_by_person_id),
      forwarded_announcement_id = coalesce(excluded.forwarded_announcement_id, st.forwarded_announcement_id)
    WHERE st.read_at IS NULL
      OR (excluded.handled_at IS NOT NULL AND st.handled_at IS NULL)
      OR excluded.forwarded_announcement_id IS NOT NULL`);
}

// --- Operators -----------------------------------------------------------------

/** Every source, by ID (keyset), optionally with one status. */
export async function allSources(
  tx: Tx,
  input: { cursor: string | null; limit: number; status: WatchSourceStatus | null },
): Promise<SourceRow[]> {
  const { rows } = await tx.execute<SourceDb>(sql`
    SELECT ${SOURCE_COLUMNS} FROM public.watch_sources w
    WHERE (${input.cursor}::uuid IS NULL OR w.id > ${input.cursor}::uuid)
      AND (${input.status}::text IS NULL OR w.status = ${input.status})
    ORDER BY w.id LIMIT ${input.limit}`);
  return rows.map(sourceRow);
}

export async function setSourceEnabled(tx: Tx, id: string, enabled: boolean): Promise<void> {
  await tx.execute(
    enabled
      ? sql`
        UPDATE public.watch_sources
        SET status = 'active', failures = 0, last_error = NULL, next_fetch_at = now()
        WHERE id = ${id}::uuid`
      : sql`UPDATE public.watch_sources SET status = 'disabled' WHERE id = ${id}::uuid`,
  );
}

// --- The fetch job -------------------------------------------------------------

/**
 * Takes the sources due now that someone follows (watch_sources_due_idx),
 * pushing their next fetch past the pass (a lease: another instance's pass
 * skips them, and a crash retries later).
 */
export async function claimDue(
  tx: Tx,
  input: { now: Date; limit: number; leaseMs: number },
): Promise<SourceRow[]> {
  const { rows } = await tx.execute<SourceDb>(sql`
    WITH due AS (
      SELECT id FROM public.watch_sources
      WHERE status <> 'disabled' AND followers > 0 AND next_fetch_at <= ${input.now.toISOString()}::timestamptz
      ORDER BY next_fetch_at LIMIT ${input.limit}
      FOR UPDATE SKIP LOCKED)
    UPDATE public.watch_sources w
    SET next_fetch_at = ${new Date(input.now.getTime() + input.leaseMs).toISOString()}::timestamptz
    FROM due WHERE w.id = due.id
    RETURNING ${SOURCE_COLUMNS}`);
  return rows.map(sourceRow);
}

export interface NewItem {
  guid: string;
  title: string;
  link: string | null;
  publishedAt: Date | null;
  summary: string | null;
  categories: string[];
}

export interface InsertedItem {
  id: string;
  title: string;
  summary: string | null;
  categories: string[];
  publishedAt: Date | null;
}

/** Inserts the items not seen before (by guid); returns those added. */
export async function insertItems(
  tx: Tx,
  input: { sourceId: string; items: readonly NewItem[]; now: Date },
): Promise<InsertedItem[]> {
  if (input.items.length === 0) return [];
  const now = input.now.getTime();
  const payload = input.items.map((item) => ({
    guid: item.guid,
    title: item.title,
    link: item.link,
    published_at: item.publishedAt?.toISOString() ?? null,
    sort_at: new Date(Math.min(item.publishedAt?.getTime() ?? now, now)).toISOString(),
    summary: item.summary,
    categories: item.categories,
  }));
  const { rows } = await tx.execute<{
    id: string;
    title: string;
    summary: string | null;
    categories: string[];
    published_at: string | null;
  }>(sql`
    INSERT INTO public.watch_items (source_id, guid, title, link, published_at, sort_at, summary,
      categories, fetched_at)
    SELECT ${input.sourceId}::uuid, e.guid, e.title, e.link, e.published_at, e.sort_at, e.summary,
      ARRAY(SELECT jsonb_array_elements_text(e.categories)), ${input.now.toISOString()}::timestamptz
    FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb)
      AS e (guid text, title text, link text, published_at timestamptz, sort_at timestamptz,
            summary text, categories jsonb)
    ON CONFLICT (source_id, guid) DO NOTHING
    RETURNING id, title, summary, categories, published_at::text AS published_at`);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    categories: r.categories,
    publishedAt: date(r.published_at),
  }));
}

/** A fetch that worked (or had nothing new): healthy again, next in an hour. */
export async function recordSuccess(
  tx: Tx,
  input: {
    sourceId: string;
    now: Date;
    nextAt: Date;
    cache: { etag: string | null; lastModified: string | null } | null;
    title: string | null;
  },
): Promise<void> {
  const keep = input.cache === null;
  await tx.execute(sql`
    UPDATE public.watch_sources
    SET status = CASE WHEN status = 'disabled' THEN status ELSE 'active' END,
      failures = 0, last_error = NULL,
      last_fetched_at = ${input.now.toISOString()}::timestamptz,
      last_success_at = ${input.now.toISOString()}::timestamptz,
      next_fetch_at = ${input.nextAt.toISOString()}::timestamptz,
      etag = CASE WHEN ${keep}::boolean THEN etag ELSE ${input.cache?.etag ?? null}::text END,
      last_modified = CASE WHEN ${keep}::boolean THEN last_modified ELSE ${input.cache?.lastModified ?? null}::text END,
      title = CASE WHEN NOT catalogue AND ${input.title}::text IS NOT NULL THEN ${input.title}::text
                   ELSE title END
    WHERE id = ${input.sourceId}::uuid`);
}

/**
 * A failed fetch: one more failure, the next try after 1, 2, 4 … hours (at
 * most a day); `failing` from the third, `dead` after seven days without
 * success (a disabled source stays disabled).
 */
export async function recordFailure(
  tx: Tx,
  input: { sourceId: string; now: Date; code: string; failingAfter: number; deadAfterDays: number },
): Promise<void> {
  const now = input.now.toISOString();
  await tx.execute(sql`
    UPDATE public.watch_sources
    SET failures = failures + 1, last_error = ${input.code.slice(0, 40)},
      last_fetched_at = ${now}::timestamptz,
      status = CASE
        WHEN status = 'disabled' THEN status
        WHEN coalesce(last_success_at, created_at)
          < ${now}::timestamptz - make_interval(days => ${input.deadAfterDays}) THEN 'dead'
        WHEN failures + 1 >= ${input.failingAfter} THEN 'failing'
        ELSE 'active' END,
      next_fetch_at = ${now}::timestamptz + least(power(2, least(failures, 5))::int, 24) * interval '1 hour'
    WHERE id = ${input.sourceId}::uuid`);
}

/** The clubs following a source and their keywords (the system's read). */
export async function followersOf(
  tx: Tx,
  sourceId: string,
): Promise<{ clubId: string; keywords: string[] }[]> {
  const { rows } = await tx.execute<{ club_id: string; keywords: string[] }>(sql`
    SELECT club_id, keywords FROM public.club_watch_subscriptions
    WHERE source_id = ${sourceId}::uuid ORDER BY club_id`);
  return rows.map((r) => ({ clubId: r.club_id, keywords: r.keywords }));
}
