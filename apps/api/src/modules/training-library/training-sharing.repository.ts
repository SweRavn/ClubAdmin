// SPDX-License-Identifier: AGPL-3.0-only
// Shared training content (P3.13 part C, migration 0121). The snapshots are
// global tables: row-level security decides what is read, and every query
// here starts from an ID or from the index of what is listed. The club's own
// library is only reached through its `training_publications`.
import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  PublicTrainingItemSummary,
  SharedContentDecision,
  SharedContentReason,
  SharedTrainingItemsQuery,
  SharedTrainingItemSummary,
  TrainingContent,
  TrainingCredit,
  TrainingItemKind,
  TrainingLicence,
  TrainingPublication,
  TrainingReach,
} from "@laganda/shared";

import {
  type BlockRow,
  hiddenOf,
  type PictureRow,
  purposeWords,
  SHARED_PICTURES,
  SHARED_SOURCE,
  trainingFilters,
  uuidArray,
} from "./training-library.repository.ts";

/** A search looks through this many shared items at a time; the next page goes on from there. */
export const SHARED_SEARCH_WINDOW = 1000;

const ITEM_COLUMNS = sql`i.id, i.kind, i.current_version_id AS "versionId",
  i.publisher_name AS publisher, i.licence, i.title, i.language, i.profile_key AS "profileKey",
  i.age_from AS "ageFrom", i.age_to AS "ageTo", i.players_from AS "playersFrom",
  i.players_to AS "playersTo", i.minutes, i.tags, i.updated_at AS "updatedAt"`;
type Dated<T> = Omit<T, "updatedAt"> & { updatedAt: Date };
type ItemRow = Dated<SharedTrainingItemSummary>;
const toSummary = <T extends { updatedAt: Date }>(row: T) => ({
  ...row,
  updatedAt: new Date(row.updatedAt).toISOString(),
});
/** What the public pages show: what is listed for everyone, whoever asks. */
const PUBLIC = sql`i.status = 'listed' AND i.reach = 'public'`;

/**
 * One page of what is listed, the newest first. A filter cannot use an index
 * under row-level security (LIKE is not leakproof), so it looks through a
 * bounded number of items: `lookedTo` is where it stopped, null at the end.
 */
export async function listShared(
  tx: Tx,
  query: SharedTrainingItemsQuery,
  limit: number,
): Promise<{ items: SharedTrainingItemSummary[]; lookedTo: string | null }> {
  return page<ItemRow>(tx, query, limit, ITEM_COLUMNS, sql`i.status = 'listed'`);
}
/** The same of what is shared with everyone. */
export async function listPublic(
  tx: Tx,
  query: SharedTrainingItemsQuery,
  limit: number,
): Promise<{ items: PublicTrainingItemSummary[]; lookedTo: string | null }> {
  return page<Dated<PublicTrainingItemSummary>>(
    tx,
    query,
    limit,
    sql`${ITEM_COLUMNS}, i.slug`,
    PUBLIC,
  );
}

async function page<T extends { updatedAt: Date }>(
  tx: Tx,
  query: SharedTrainingItemsQuery,
  limit: number,
  columns: SQL,
  among: SQL,
) {
  const listed = sql`${among}${query.cursor ? sql` AND i.id < ${query.cursor}::uuid` : sql``}`;
  const filters = trainingFilters(query);
  if (filters.length === 0) {
    const { rows } = await tx.execute<T & Record<string, unknown>>(sql`
      SELECT ${columns} FROM public.shared_training_items i
      WHERE ${listed} ORDER BY i.id DESC LIMIT ${limit}`);
    return { items: rows.map(toSummary), lookedTo: null };
  }
  const { rows } = await tx.execute<
    { lookedTo: string | null; item: T | null } & Record<string, unknown>
  >(sql`
    WITH looked AS MATERIALIZED (
      SELECT * FROM public.shared_training_items i
      WHERE ${listed} ORDER BY i.id DESC LIMIT ${SHARED_SEARCH_WINDOW})
    SELECT (SELECT CASE WHEN count(*) = ${SHARED_SEARCH_WINDOW} THEN min(id::text) END FROM looked)
        AS "lookedTo", to_jsonb(m) AS item
    FROM (SELECT 1) one LEFT JOIN LATERAL (
      SELECT ${columns} FROM looked i WHERE ${sql.join(filters, sql` AND `)}
      ORDER BY i.id DESC LIMIT ${limit}) m ON true
    ORDER BY m.id DESC`);
  return {
    items: rows.flatMap((r) => (r.item ? [toSummary(r.item)] : [])),
    lookedTo: rows[0]?.lookedTo ?? null,
  };
}

/** A listed item; what was withdrawn or hidden is not found, also by the club that shared it. */
export async function findShared(
  tx: Tx,
  where: { itemId: string } | { versionId: string },
): Promise<SharedTrainingItemSummary | undefined> {
  const condition =
    "itemId" in where
      ? sql`i.id = ${where.itemId}`
      : sql`i.id = (SELECT v.item_id FROM public.shared_training_versions v WHERE v.id = ${where.versionId})`;
  const { rows } = await tx.execute<ItemRow & Record<string, unknown>>(sql`
    SELECT ${ITEM_COLUMNS} FROM public.shared_training_items i
    WHERE ${condition} AND i.status = 'listed'`);
  return rows[0] && toSummary(rows[0]);
}

/** An item shared with everyone, by its page's address. */
export async function findPublic(
  tx: Tx,
  slug: string,
): Promise<PublicTrainingItemSummary | undefined> {
  const { rows } = await tx.execute<Dated<PublicTrainingItemSummary> & Record<string, unknown>>(sql`
    SELECT ${ITEM_COLUMNS}, i.slug FROM public.shared_training_items i
    WHERE i.slug = ${slug} AND ${PUBLIC}`);
  return rows[0] && toSummary(rows[0]);
}

/** The addresses of those of these items that are shared with everyone. */
export async function publicSlugs(
  tx: Tx,
  itemIds: readonly string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; slug: string }>(sql`
    SELECT i.id, i.slug FROM public.shared_training_items i
    WHERE i.id = ANY (${uuidArray(itemIds)}::uuid[]) AND ${PUBLIC}`);
  return new Map(rows.map((r) => [r.id, r.slug]));
}

/** Whether the page shows the picture now: the item's own, or of an exercise in the session. */
export async function pictureIsPublic(tx: Tx, slug: string, pictureId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ shown: boolean }>(sql`
    SELECT p.version_id = sv.id OR sv.blocks @> jsonb_build_array(
        jsonb_build_object('sharedVersionId', p.version_id)) AS shown
    FROM public.shared_training_items i
    JOIN public.shared_training_versions sv ON sv.id = i.current_version_id
    JOIN public.shared_training_pictures p ON p.id = ${pictureId} AND p.status = 'ready'
    WHERE i.slug = ${slug} AND ${PUBLIC}`);
  return rows[0]?.shown === true;
}

export interface SharedVersionRow {
  id: string;
  itemId: string;
  kind: TrainingItemKind;
  number: number;
  createdAt: Date;
  content: TrainingContent;
  credits: TrainingCredit[];
  pictures: PictureRow[];
  shared: { itemId: string; publisher: string; licence: TrainingLicence };
  blocks: { minutes: number; text: string | null; sharedVersionId: string | null }[];
}

export async function sharedVersions(tx: Tx, ids: readonly string[]): Promise<SharedVersionRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<SharedVersionRow & Record<string, unknown>>(sql`
    SELECT sv.id, sv.item_id AS "itemId", si.kind, sv.number, sv.created_at AS "createdAt",
      sv.content, sv.credits, sv.blocks, ${SHARED_PICTURES} AS pictures, ${SHARED_SOURCE} AS shared
    FROM public.shared_training_versions sv JOIN public.shared_training_items si ON si.id = sv.item_id
    WHERE sv.id = ANY (${uuidArray(ids)}::uuid[])`);
  return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) }));
}

/**
 * The blocks of these shared sessions, in order, their exercises read together
 * by key (a join on the IDs inside `blocks` cannot use the index under
 * row-level security); an exercise that is gone has no content.
 */
export async function sharedBlocks(
  tx: Tx,
  sessions: readonly SharedVersionRow[],
): Promise<BlockRow[]> {
  const blocks = sessions.flatMap((s) => s.blocks.map((b) => ({ ...b, versionId: s.id })));
  const ids = new Set(blocks.flatMap((b) => b.sharedVersionId ?? []));
  const exercises = new Map((await sharedVersions(tx, [...ids])).map((v) => [v.id, v]));
  return blocks.map(({ versionId, minutes, text, sharedVersionId }) => {
    const exercise = sharedVersionId ? exercises.get(sharedVersionId) : undefined;
    return {
      versionId,
      minutes,
      text,
      exerciseVersionId: sharedVersionId,
      exerciseItemId: null,
      exerciseContent: exercise?.content ?? null,
      exerciseCredits: exercise?.credits ?? null,
      exercisePictures: exercise?.pictures ?? [],
      newerVersionId: null,
      shared: exercise?.shared ?? null,
    };
  });
}

/** Of these versions, those that are listed and can be put in a plan or (exercises) a session. */
export async function usableShared(
  tx: Tx,
  versionIds: readonly string[],
  kind?: TrainingItemKind,
): Promise<string[]> {
  if (versionIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT sv.id FROM public.shared_training_versions sv
    JOIN public.shared_training_items si ON si.id = sv.item_id
    WHERE sv.id = ANY (${uuidArray(versionIds)}::uuid[]) AND si.status = 'listed'
      ${kind ? sql`AND si.kind = ${kind}` : sql``}`);
  return rows.map((r) => r.id);
}

// --- Sharing --------------------------------------------------------------------

/** Holds the items so that two leaders do not share them at once. */
export async function lockItems(tx: Tx, itemIds: readonly string[]): Promise<void> {
  if (itemIds.length === 0) return;
  await tx.execute(sql`
    SELECT id FROM public.training_items WHERE id = ANY (${uuidArray(itemIds)}::uuid[])
    ORDER BY id FOR UPDATE`);
}

export interface PublishedRow {
  itemId: string;
  askedVersionId: string;
  sharedItemId: string;
  status: "listed" | "withdrawn" | "hidden";
  currentVersionId: string;
  /** Of the shared versions. */
  lastNumber: number;
  /** Which of the item's own versions others see now. */
  shownNumber: number;
  /** The latest shared version made from the item's version asked about, if any. */
  sameVersion: { id: string; licence: TrainingLicence } | null;
}
/** What the club has shared of these versions' items, by item. */
export async function published(tx: Tx, versionIds: readonly string[]): Promise<PublishedRow[]> {
  const { rows } = await tx.execute<PublishedRow & Record<string, unknown>>(sql`
    SELECT v.item_id AS "itemId", v.id AS "askedVersionId", s.id AS "sharedItemId", s.status,
      s.current_version_id AS "currentVersionId",
      (SELECT max(number) FROM public.shared_training_versions WHERE item_id = s.id) AS "lastNumber",
      (SELECT o.number FROM public.training_publications p
       JOIN public.training_item_versions o ON o.id = p.version_id
       WHERE p.shared_version_id = s.current_version_id) AS "shownNumber",
      (SELECT jsonb_build_object('id', sv.id, 'licence', sv.licence)
       FROM public.training_publications p
       JOIN public.shared_training_versions sv ON sv.id = p.shared_version_id
       WHERE p.version_id = v.id ORDER BY p.id DESC LIMIT 1) AS "sameVersion"
    FROM public.training_item_versions v
    JOIN public.shared_training_items s ON s.id = (
      SELECT p.shared_item_id FROM public.training_publications p WHERE p.item_id = v.item_id LIMIT 1)
    WHERE v.id = ANY (${uuidArray(versionIds)}::uuid[])`);
  return rows;
}

export async function sharedSince(tx: Tx, clubId: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.training_publications
    WHERE club_id = ${clubId} AND created_at >= ${since.toISOString()}::timestamptz`);
  return rows[0]?.n ?? 0;
}

export interface NewSnapshot {
  sharedItemId: string;
  /** The item is shared for the first time. */
  first: boolean;
  /** Others see this version from now on. */
  current: boolean;
  sharedVersionId: string;
  number: number;
  itemId: string;
  versionId: string;
  kind: TrainingItemKind;
  licence: TrainingLicence;
  content: TrainingContent;
  blocks: { minutes: number; text: string | null; sharedVersionId: string | null }[];
  credits: TrainingCredit[];
  checksum: string;
  pictures: { id: string; alt: string; width: number; height: number }[];
}

/** The columns that repeat the current version's, from a snapshot `x`. */
const FILTER_COLUMNS = sql`title, language, profile_key, purpose, age_from, age_to, players_from,
  players_to, minutes, tags`;
const FILTER_VALUES = sql`x.content ->> 'title', x.content ->> 'language', x.content ->> 'profileKey',
  x.purpose, (x.content ->> 'ageFrom')::smallint, (x.content ->> 'ageTo')::smallint,
  (x.content ->> 'playersFrom')::smallint, (x.content ->> 'playersTo')::smallint,
  (x.content ->> 'minutes')::smallint,
  ARRAY(SELECT jsonb_array_elements_text(x.content -> 'tags'))`;

/** The title in an address, and the random end of the ID so that no two are the same. */
const newSlug = (title: SQL, id: SQL): SQL =>
  sql`app.public_slug(${title}) || '-' || right(${id}::text, 8)`;

/** Writes the snapshots: a fixed number of statements however many they are. */
export async function insertSnapshots(
  tx: Tx,
  publisher: { clubId: string; name: string; reach: TrainingReach },
  snapshots: readonly NewSnapshot[],
): Promise<void> {
  if (snapshots.length === 0) return;
  const rows = sql`jsonb_to_recordset(${JSON.stringify(
    snapshots.map((s) => ({ ...s, purpose: purposeWords(s.content) })),
  )}::jsonb) AS x(
    "sharedItemId" uuid, first boolean, current boolean, "sharedVersionId" uuid, number int,
    "itemId" uuid, "versionId" uuid, kind text, licence text, content jsonb, purpose text, blocks jsonb,
    credits jsonb, checksum text, pictures jsonb)`;
  // The item first: the version's policy reads it.
  await tx.execute(sql`
    INSERT INTO public.shared_training_items (id, publisher_club_id, publisher_name, kind, reach,
      slug, current_version_id, licence, ${FILTER_COLUMNS})
    SELECT x."sharedItemId", ${publisher.clubId}, ${publisher.name}, x.kind, ${publisher.reach},
      CASE WHEN ${publisher.reach} = 'public'
        THEN ${newSlug(sql`x.content ->> 'title'`, sql`x."sharedItemId"`)} END,
      x."sharedVersionId", x.licence, ${FILTER_VALUES}
    FROM ${rows} WHERE x.first`);
  await tx.execute(sql`
    INSERT INTO public.shared_training_versions
      (id, item_id, number, licence, content, blocks, credits, checksum)
    SELECT x."sharedVersionId", x."sharedItemId", x.number, x.licence, x.content, x.blocks,
      x.credits, x.checksum FROM ${rows}`);
  await tx.execute(sql`
    INSERT INTO public.shared_training_pictures (id, version_id, sort_order, alt, width, height)
    SELECT (p.picture ->> 'id')::uuid, x."sharedVersionId", p.place - 1, p.picture ->> 'alt',
      (p.picture ->> 'width')::int, (p.picture ->> 'height')::int
    FROM ${rows}, jsonb_array_elements(x.pictures) WITH ORDINALITY AS p(picture, place)`);
  await tx.execute(sql`
    UPDATE public.shared_training_items i SET current_version_id = x."sharedVersionId",
      licence = x.licence, (${FILTER_COLUMNS}) = ROW(${FILTER_VALUES})
    FROM ${rows} WHERE i.id = x."sharedItemId" AND x.current AND NOT x.first`);
  await tx.execute(sql`
    INSERT INTO public.training_publications
      (club_id, item_id, version_id, shared_item_id, shared_version_id)
    SELECT ${publisher.clubId}, x."itemId", x."versionId", x."sharedItemId", x."sharedVersionId"
    FROM ${rows}`);
}

/**
 * Offers the items, under the club's name as it is now. The one that is
 * shared (`main`) gets the reach that was chosen; a session's exercises are
 * never taken from everyone because of the session.
 */
export async function list(
  tx: Tx,
  sharedItemIds: readonly string[],
  publisher: { name: string; reach: TrainingReach; main: string },
): Promise<void> {
  const { name, reach, main } = publisher;
  await tx.execute(sql`
    UPDATE public.shared_training_items SET status = 'listed', publisher_name = ${name},
      reach = CASE WHEN id = ${main}::uuid THEN ${reach} ELSE greatest(reach, ${reach}) END,
      slug = CASE WHEN ${reach} = 'public'
        THEN coalesce(slug, ${newSlug(sql`title`, sql`id`)}) ELSE slug END
    WHERE id = ANY (${uuidArray(sharedItemIds)}::uuid[])`);
}

/** No longer offered. Returns whether the item was shared. */
export async function withdraw(tx: Tx, itemId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.shared_training_items SET status = 'withdrawn'
    WHERE status = 'listed' AND id = (
      SELECT shared_item_id FROM public.training_publications WHERE item_id = ${itemId} LIMIT 1)
    RETURNING id`);
  return rows.length > 0;
}

/**
 * Rows for a copy's pictures, in the club that copies: they wait for the
 * worker, which copies the images. Nobody uploaded them.
 */
export async function insertCopiedPictures(
  tx: Tx,
  clubId: string,
  pictures: readonly { id: string }[],
): Promise<void> {
  if (pictures.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.training_pictures (id, club_id, content_type, size, status)
    SELECT id, ${clubId}, 'image/webp', 1, 'processing'
    FROM unnest(${uuidArray(pictures.map((p) => p.id))}::uuid[]) AS id`);
}

// --- Reports and what operators hide (part D) ---------------------------------------

/** How many reports of one item can wait at once; more say nothing new. */
export const OPEN_REPORTS_MAX = 20;

/** A report of an item that is listed; whether it could be reported. */
export async function insertReport(
  tx: Tx,
  item: { id: string } | { slug: string },
  report: {
    reason: SharedContentReason;
    text: string | null;
    email: string | null;
    locale: string;
  },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT i.id FROM public.shared_training_items i
    WHERE ${"id" in item ? sql`i.id = ${item.id} AND i.status = 'listed'` : sql`i.slug = ${item.slug} AND ${PUBLIC}`}`);
  const found = rows[0];
  if (!found) return false;
  await tx.execute(sql`
    INSERT INTO public.shared_content_reports (shared_item_id, reason, text, email, locale)
    SELECT ${found.id}, ${report.reason}, ${report.text}, ${report.email}, ${report.locale}
    WHERE (SELECT count(*) FROM public.shared_content_reports
      WHERE shared_item_id = ${found.id} AND status = 'open') < ${OPEN_REPORTS_MAX}`);
  return true;
}

export type ReportedItemRow = Dated<SharedTrainingItemSummary> & {
  status: TrainingPublication["status"];
  reach: TrainingReach;
  slug: string | null;
  hidden: TrainingPublication["hidden"];
};
export interface ReportRow {
  id: string;
  reason: SharedContentReason;
  text: string | null;
  wantsAnswer: boolean;
  status: "open" | "decided";
  decision: SharedContentDecision | null;
  decisionReason: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  item: ReportedItemRow;
}
const REPORTED_COLUMNS = sql`${ITEM_COLUMNS}, i.status, i.reach, i.slug, ${hiddenOf(sql`i`)} AS hidden`;
const REPORT_COLUMNS = sql`r.id, r.reason, r.text, r.email IS NOT NULL AS "wantsAnswer", r.status,
  r.decision, r.decision_reason AS "decisionReason", r.decided_at AS "decidedAt",
  r.created_at AS "createdAt", (SELECT to_jsonb(x) FROM (SELECT ${REPORTED_COLUMNS}
    FROM public.shared_training_items i WHERE i.id = r.shared_item_id) x) AS item`;

export async function countOpenReports(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ waiting: number }>(sql`
    SELECT count(*)::int AS waiting FROM public.shared_content_reports WHERE status = 'open'`);
  return rows[0]?.waiting ?? 0;
}

/** The operators' queue: open ones the oldest first, decided ones the newest first. */
export async function listReports(
  tx: Tx,
  query: { status: "open" | "decided"; cursor?: string | undefined },
  limit: number,
): Promise<ReportRow[]> {
  const open = query.status === "open";
  const { rows } = await tx.execute<ReportRow & Record<string, unknown>>(sql`
    SELECT ${REPORT_COLUMNS} FROM public.shared_content_reports r
    WHERE r.status = ${query.status}
      ${query.cursor ? sql`AND r.id ${open ? sql`>` : sql`<`} ${query.cursor}::uuid` : sql``}
    ORDER BY r.id ${open ? sql`ASC` : sql`DESC`} LIMIT ${limit}`);
  return rows;
}

export async function findReport(
  tx: Tx,
  reportId: string,
): Promise<(ReportRow & { openReports: number }) | undefined> {
  const { rows } = await tx.execute<ReportRow & { openReports: number } & Record<string, unknown>>(
    sql`
    SELECT ${REPORT_COLUMNS}, (SELECT count(*)::int FROM public.shared_content_reports o
      WHERE o.shared_item_id = r.shared_item_id AND o.status = 'open') AS "openReports"
    FROM public.shared_content_reports r WHERE r.id = ${reportId}`,
  );
  return rows[0];
}

export async function reportedItems(
  tx: Tx,
  itemIds: readonly string[],
): Promise<ReportedItemRow[]> {
  if (itemIds.length === 0) return [];
  const { rows } = await tx.execute<ReportedItemRow & Record<string, unknown>>(sql`
    SELECT ${REPORTED_COLUMNS} FROM public.shared_training_items i
    WHERE i.id = ANY (${uuidArray(itemIds)}::uuid[])`);
  return rows;
}

/** The report's item and state, held until the decision is made. */
export async function lockReport(
  tx: Tx,
  reportId: string,
): Promise<{ itemId: string; versionId: string; status: "open" | "decided" } | undefined> {
  const { rows } = await tx.execute<{
    itemId: string;
    versionId: string;
    status: "open" | "decided";
  }>(sql`
    SELECT r.shared_item_id AS "itemId", r.status, i.current_version_id AS "versionId"
    FROM public.shared_content_reports r
    JOIN public.shared_training_items i ON i.id = r.shared_item_id
    WHERE r.id = ${reportId} FOR UPDATE OF r, i`);
  return rows[0];
}

type Changed = { id: string; clubId: string };
/** Gone for everyone, wherever it is; the club that shared it is told why. */
export async function hide(
  tx: Tx,
  itemIds: readonly string[],
  why: { ground: SharedContentReason; reason: string },
): Promise<Changed[]> {
  const { rows } = await tx.execute<Changed & Record<string, unknown>>(sql`
    UPDATE public.shared_training_items SET status = 'hidden', hidden_from = status,
      hidden_at = now(), hidden_ground = ${why.ground}, hidden_reason = ${why.reason}
    WHERE id = ANY (${uuidArray(itemIds)}::uuid[]) AND status <> 'hidden'
    RETURNING id, publisher_club_id AS "clubId"`);
  return rows;
}
/** As it was before it was hidden: offered, or withdrawn by the club. */
export async function unhide(tx: Tx, itemIds: readonly string[]): Promise<Changed[]> {
  const { rows } = await tx.execute<Changed & Record<string, unknown>>(sql`
    UPDATE public.shared_training_items SET status = hidden_from, hidden_from = NULL,
      hidden_at = NULL, hidden_ground = NULL, hidden_reason = NULL
    WHERE id = ANY (${uuidArray(itemIds)}::uuid[]) AND status = 'hidden'
    RETURNING id, publisher_club_id AS "clubId"`);
  return rows;
}

/** Decides this report and the items' open ones; returns those whose reporter wants an answer. */
export async function decideReports(
  tx: Tx,
  reportId: string,
  itemIds: readonly string[],
  decision: { decision: SharedContentDecision; reason: string },
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string; answer: boolean }>(sql`
    UPDATE public.shared_content_reports SET status = 'decided', decision = ${decision.decision},
      decision_reason = ${decision.reason}, decided_at = now()
    WHERE id = ${reportId}
      OR (shared_item_id = ANY (${uuidArray(itemIds)}::uuid[]) AND status = 'open')
    RETURNING id, email IS NOT NULL AS answer`);
  return rows.flatMap((r) => (r.answer ? [r.id] : []));
}
