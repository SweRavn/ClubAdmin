// SPDX-License-Identifier: AGPL-3.0-only
// Shared training content (P3.13 part C, migration 0121). The snapshots are
// global tables: row-level security decides what is read, and every query
// here starts from an ID or from the index of what is listed. The club's own
// library is only reached through its `training_publications`.
import { sql, type Tx } from "@laganda/db";
import type {
  SharedTrainingItemsQuery,
  SharedTrainingItemSummary,
  TrainingContent,
  TrainingCredit,
  TrainingItemKind,
  TrainingLicence,
  TrainingReach,
} from "@laganda/shared";

import {
  type BlockRow,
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
type ItemRow = Omit<SharedTrainingItemSummary, "updatedAt"> & { updatedAt: Date };
const toSummary = (row: ItemRow): SharedTrainingItemSummary => ({
  ...row,
  updatedAt: new Date(row.updatedAt).toISOString(),
});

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
  const listed = sql`i.status = 'listed'${
    query.cursor ? sql` AND i.id < ${query.cursor}::uuid` : sql``
  }`;
  const filters = trainingFilters(query);
  if (filters.length === 0) {
    const { rows } = await tx.execute<ItemRow & Record<string, unknown>>(sql`
      SELECT ${ITEM_COLUMNS} FROM public.shared_training_items i
      WHERE ${listed} ORDER BY i.id DESC LIMIT ${limit}`);
    return { items: rows.map(toSummary), lookedTo: null };
  }
  const { rows } = await tx.execute<
    { lookedTo: string | null; item: ItemRow | null } & Record<string, unknown>
  >(sql`
    WITH looked AS MATERIALIZED (
      SELECT * FROM public.shared_training_items i
      WHERE ${listed} ORDER BY i.id DESC LIMIT ${SHARED_SEARCH_WINDOW})
    SELECT (SELECT CASE WHEN count(*) = ${SHARED_SEARCH_WINDOW} THEN min(id::text) END FROM looked)
        AS "lookedTo", to_jsonb(m) AS item
    FROM (SELECT 1) one LEFT JOIN LATERAL (
      SELECT ${ITEM_COLUMNS} FROM looked i WHERE ${sql.join(filters, sql` AND `)}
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
      current_version_id, licence, ${FILTER_COLUMNS})
    SELECT x."sharedItemId", ${publisher.clubId}, ${publisher.name}, x.kind, ${publisher.reach},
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

/** Offers the items, under the club's name as it is now. */
export async function list(
  tx: Tx,
  sharedItemIds: readonly string[],
  publisher: { name: string; reach: TrainingReach },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.shared_training_items SET status = 'listed', publisher_name = ${publisher.name},
      reach = ${publisher.reach}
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
