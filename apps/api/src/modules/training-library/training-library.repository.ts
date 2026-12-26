// SPDX-License-Identifier: AGPL-3.0-only
// The training library's tables (P3.13 part A, migration 0114). Every query
// starts from the club's, an item's or a version's index.
import { type SQL, sql, type Tx } from "@laganda/db";
import {
  markdownToPlain,
  type SharedTrainingSource,
  type TrainingContent,
  type TrainingCredit,
  type TrainingItemKind,
  type TrainingItemsQuery,
  type TrainingItemStatus,
  type TrainingPicture,
  type TrainingPublication,
} from "@laganda/shared";

export const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** What was shown to the club, and the caller's own (ADR 0078: a draft is its author's). */
const readable = (me: string): SQL =>
  sql`(i.shown_at IS NOT NULL OR i.created_by_person_id = ${me}::uuid)`;

export interface ItemRow {
  id: string;
  kind: TrainingItemKind;
  status: TrainingItemStatus;
  shown: boolean;
  versionId: string;
  title: string;
  language: string;
  profileKey: string | null;
  ageFrom: number | null;
  ageTo: number | null;
  playersFrom: number | null;
  playersTo: number | null;
  minutes: number | null;
  tags: string[];
  authorId: string | null;
  updatedAt: Date;
  /** Read for the item's page only. */
  publication?: TrainingPublication | null;
}

const ITEM_COLUMNS = sql`i.id, i.kind, i.status, i.shown_at IS NOT NULL AS shown,
  i.current_version_id AS "versionId", i.title, i.language, i.profile_key AS "profileKey",
  i.age_from AS "ageFrom", i.age_to AS "ageTo", i.players_from AS "playersFrom",
  i.players_to AS "playersTo", i.minutes, i.tags, i.created_by_person_id AS "authorId",
  i.updated_at AS "updatedAt"`;

const toItem = (row: ItemRow & Record<string, unknown>): ItemRow => ({
  ...row,
  updatedAt: new Date(row.updatedAt),
});

/** The filters of a list of items `i`, the club's or shared ones: the columns are the same. */
export const trainingFilters = (query: Omit<TrainingItemsQuery, "status" | "cursor">): SQL[] => [
  ...(query.kind ? [sql`i.kind = ${query.kind}`] : []),
  ...(query.language ? [sql`i.language = ${query.language}`] : []),
  ...(query.profileKey ? [sql`i.profile_key = ${query.profileKey}`] : []),
  ...(query.tag ? [sql`${query.tag} = ANY (i.tags)`] : []),
  ...(query.ageFrom !== undefined ? [sql`(i.age_to IS NULL OR i.age_to >= ${query.ageFrom})`] : []),
  ...(query.ageTo !== undefined ? [sql`(i.age_from IS NULL OR i.age_from <= ${query.ageTo})`] : []),
  ...(query.players !== undefined
    ? [
        sql`(i.players_from IS NULL OR i.players_from <= ${query.players})
          AND (i.players_to IS NULL OR i.players_to >= ${query.players})`,
      ]
    : []),
  ...(query.maxMinutes !== undefined ? [sql`i.minutes <= ${query.maxMinutes}`] : []),
  ...(query.q ? [sql`i.search LIKE ${`%${escapeLike(query.q.toLowerCase())}%`}`] : []),
];

/** One page, the newest first; without a status the club's items and the caller's drafts. */
export async function listItems(
  tx: Tx,
  clubId: string,
  me: string,
  query: TrainingItemsQuery,
  limit: number,
): Promise<ItemRow[]> {
  const conditions = [
    sql`i.club_id = ${clubId}`,
    ...(query.cursor ? [sql`i.id < ${query.cursor}::uuid`] : []),
    ...trainingFilters(query),
  ];
  const where = sql.join(conditions, sql` AND `);
  // Each status in the order of its index, so that a page never sorts the library.
  const page = (status: TrainingItemStatus) => sql`(
    SELECT ${ITEM_COLUMNS} FROM public.training_items i
    WHERE ${where} AND i.status = ${status} AND ${readable(me)}
    ORDER BY i.id DESC LIMIT ${limit})`;
  const pages = query.status ? [page(query.status)] : [page("club"), page("draft")];
  const { rows } = await tx.execute<ItemRow & Record<string, unknown>>(sql`
    SELECT * FROM (${sql.join(pages, sql` UNION ALL `)}) p ORDER BY id DESC LIMIT ${limit}`);
  return rows.map(toItem);
}

/** Why the shared item `s` is hidden; null when it is not. */
export const hiddenOf = (s: SQL): SQL => sql`CASE WHEN ${s}.status = 'hidden' THEN
  jsonb_build_object('ground', ${s}.hidden_ground, 'reason', ${s}.hidden_reason, 'at', ${s}.hidden_at) END`;
/** What is shared of the item `i` outside the club. */
const PUBLICATION = sql`(
  SELECT jsonb_build_object('sharedItemId', s.id, 'status', s.status, 'reach', s.reach,
    'licence', s.licence, 'versionId', p.version_id, 'sharedAt', p.created_at,
    'slug', CASE WHEN s.status = 'listed' AND s.reach = 'public' THEN s.slug END,
    'hidden', ${hiddenOf(sql`s`)})
  FROM public.training_publications p
  JOIN public.shared_training_items s
    ON s.id = p.shared_item_id AND s.current_version_id = p.shared_version_id
  WHERE p.item_id = i.id LIMIT 1)`;

/** An item the caller may read; `lock` holds it until the transaction ends. */
export async function findItem(
  tx: Tx,
  clubId: string,
  me: string,
  itemId: string,
  options: { lock?: boolean; publication?: boolean } = {},
): Promise<ItemRow | undefined> {
  const { rows } = await tx.execute<ItemRow & Record<string, unknown>>(sql`
    SELECT ${ITEM_COLUMNS}${options.publication ? sql`, ${PUBLICATION} AS publication` : sql``}
    FROM public.training_items i
    WHERE i.club_id = ${clubId} AND i.id = ${itemId} AND ${readable(me)}
    ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] && toItem(rows[0]);
}

export interface PictureRow {
  id: string;
  alt: string | null;
  status: TrainingPicture["status"];
  width: number | null;
  height: number | null;
}
/** The pictures of version `v`, in order, with its row: a plan is read in few statements. */
const PICTURES = sql`(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'alt', vp.alt, 'status', p.status,
    'width', p.width, 'height', p.height) ORDER BY vp.sort_order), '[]')
  FROM public.training_version_pictures vp JOIN public.training_pictures p ON p.id = vp.picture_id
  WHERE vp.version_id = v.id)`;
/** The same for a shared version `sv`, whose pictures have keys of their own. */
export const SHARED_PICTURES = sql`(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'alt', p.alt, 'status', p.status,
    'width', p.width, 'height', p.height) ORDER BY p.sort_order), '[]')
  FROM public.shared_training_pictures p WHERE p.version_id = sv.id)`;
/** Where the shared version `sv` of `si` comes from. */
export const SHARED_SOURCE = sql`jsonb_build_object('itemId', si.id, 'publisher', si.publisher_name,
  'licence', sv.licence)`;

export interface VersionRow {
  id: string;
  itemId: string;
  kind: TrainingItemKind;
  number: number;
  createdAt: Date;
  content: TrainingContent;
  credits: TrainingCredit[];
  pictures: PictureRow[];
}

export async function versions(tx: Tx, ids: readonly string[]): Promise<VersionRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<VersionRow & Record<string, unknown>>(sql`
    SELECT v.id, v.item_id AS "itemId", i.kind, v.number, v.created_at AS "createdAt", v.content, v.credits,
      ${PICTURES} AS pictures
    FROM public.training_item_versions v JOIN public.training_items i ON i.id = v.item_id
    WHERE v.id = ANY (${uuidArray(ids)}::uuid[])`);
  return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) }));
}

/** The item's latest version, when it is another one and still offered: of `v`/`i` or `sv`/`si`. */
export const NEWER = sql`CASE
  WHEN i.status <> 'archived' AND i.current_version_id <> v.id THEN i.current_version_id
  WHEN si.status = 'listed' AND si.current_version_id <> sv.id THEN si.current_version_id
  END AS "newerVersionId"`;

export interface BlockRow {
  versionId: string;
  minutes: number;
  text: string | null;
  exerciseVersionId: string | null;
  exerciseItemId: string | null;
  exerciseContent: TrainingContent | null;
  exerciseCredits: TrainingCredit[] | null;
  exercisePictures: PictureRow[];
  /** The exercise's latest version, when it is another one and still offered. */
  newerVersionId: string | null;
  /** The exercise is one that a club has shared. */
  shared: SharedTrainingSource | null;
}

/**
 * The blocks of the versions, in order, each with its exercise: the club's
 * own or a shared one. A shared one that cannot be read any more has no content.
 */
export async function blocks(tx: Tx, versionIds: readonly string[]): Promise<BlockRow[]> {
  if (versionIds.length === 0) return [];
  const { rows } = await tx.execute<BlockRow & Record<string, unknown>>(sql`
    SELECT b.version_id AS "versionId", b.minutes, b.text,
      coalesce(b.exercise_version_id, b.shared_version_id) AS "exerciseVersionId",
      v.item_id AS "exerciseItemId", coalesce(v.content, sv.content) AS "exerciseContent",
      coalesce(v.credits, sv.credits) AS "exerciseCredits",
      CASE WHEN sv.id IS NULL THEN ${PICTURES} ELSE ${SHARED_PICTURES} END AS "exercisePictures",
      ${NEWER}, CASE WHEN sv.id IS NOT NULL THEN ${SHARED_SOURCE} END AS shared
    FROM public.training_session_blocks b
    LEFT JOIN public.training_item_versions v ON v.id = b.exercise_version_id
    LEFT JOIN public.training_items i ON i.id = v.item_id
    LEFT JOIN public.shared_training_versions sv ON sv.id = b.shared_version_id
    LEFT JOIN public.shared_training_items si ON si.id = sv.item_id
    WHERE b.version_id = ANY (${uuidArray(versionIds)}::uuid[])
    ORDER BY b.version_id, b.sort_order`);
  return rows;
}

/** The session plans that have the exercise as they are now, those the caller may read. */
export async function usedIn(
  tx: Tx,
  me: string,
  itemId: string,
  limit: number,
): Promise<{ id: string; title: string }[]> {
  const { rows } = await tx.execute<{ id: string; title: string }>(sql`
    SELECT DISTINCT i.id, i.title
    FROM public.training_item_versions v
    JOIN public.training_session_blocks b ON b.exercise_version_id = v.id
    JOIN public.training_item_versions s ON s.id = b.version_id
    JOIN public.training_items i ON i.id = s.item_id AND i.current_version_id = s.id
    WHERE v.item_id = ${itemId} AND i.status <> 'archived' AND ${readable(me)}
    ORDER BY i.title, i.id LIMIT ${limit}`);
  return rows;
}

/** Whether a version of another item, an activity or a series has one of this item's. */
export async function isUsed(tx: Tx, itemId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.training_item_versions v
    WHERE v.item_id = ${itemId} AND (
      EXISTS (SELECT FROM public.training_session_blocks b WHERE b.exercise_version_id = v.id)
      OR EXISTS (SELECT FROM public.activity_training_plans p WHERE p.version_id = v.id)
      OR EXISTS (SELECT FROM public.series_training_plans p WHERE p.version_id = v.id))
    LIMIT 1`);
  return rows.length > 0;
}

/** Of these versions, those of exercises that the caller may put in a session. */
export async function usableExercises(
  tx: Tx,
  clubId: string,
  me: string,
  versionIds: readonly string[],
): Promise<Set<string>> {
  if (versionIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT v.id FROM public.training_item_versions v JOIN public.training_items i ON i.id = v.item_id
    WHERE v.id = ANY (${uuidArray(versionIds)}::uuid[]) AND i.club_id = ${clubId}
      AND i.kind = 'exercise' AND i.status <> 'archived' AND ${readable(me)}`);
  return new Set(rows.map((r) => r.id));
}

/**
 * Of these versions, those of items that the caller may choose for an
 * activity, with their state; held, so that a draft is not deleted meanwhile.
 */
export async function lockUsableInPlan(
  tx: Tx,
  clubId: string,
  me: string,
  versionIds: readonly string[],
): Promise<{ versionId: string; itemId: string; status: TrainingItemStatus }[]> {
  const { rows } = await tx.execute<{
    versionId: string;
    itemId: string;
    status: TrainingItemStatus;
  }>(sql`
    SELECT v.id AS "versionId", i.id AS "itemId", i.status
    FROM public.training_item_versions v JOIN public.training_items i ON i.id = v.item_id
    WHERE v.id = ANY (${uuidArray(versionIds)}::uuid[]) AND i.club_id = ${clubId}
      AND i.status <> 'archived' AND ${readable(me)}
    ORDER BY i.id FOR UPDATE OF i`);
  return rows;
}

/** Of these pictures, those the caller uploaded for this club; held, so that they are not cleaned up. */
export async function ownPictures(
  tx: Tx,
  clubId: string,
  me: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.training_pictures
    WHERE id = ANY (${uuidArray(ids)}::uuid[]) AND club_id = ${clubId}
      AND uploaded_by_person_id = ${me} AND status IN ('processing', 'ready') FOR UPDATE`);
  return new Set(rows.map((r) => r.id));
}

export interface NewVersion {
  id: string;
  clubId: string;
  itemId: string;
  number: number;
  content: TrainingContent;
  credits: readonly TrainingCredit[];
  pictures: readonly { id: string; alt: string | null }[];
  blocks: readonly { minutes: number; text: string | null; exerciseVersionId: string | null }[];
  createdBy: string;
}

const numbered = (rows: readonly object[]) => JSON.stringify(rows.map((r, ord) => ({ ...r, ord })));

export async function insertVersion(tx: Tx, v: NewVersion): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.training_item_versions
      (id, club_id, item_id, number, content, credits, created_by_person_id)
    VALUES (${v.id}, ${v.clubId}, ${v.itemId}, ${v.number}, ${JSON.stringify(v.content)}::jsonb,
      ${JSON.stringify(v.credits)}::jsonb, ${v.createdBy})`);
  if (v.blocks.length > 0) {
    await tx.execute(sql`
      INSERT INTO public.training_session_blocks
        (club_id, version_id, sort_order, minutes, text, exercise_version_id, shared_version_id)
      SELECT ${v.clubId}, ${v.id}, b.ord, b.minutes, b.text, o.id,
        CASE WHEN o.id IS NULL THEN b."exerciseVersionId" END
      FROM jsonb_to_recordset(${numbered(v.blocks)}::jsonb)
        AS b(ord smallint, minutes smallint, text text, "exerciseVersionId" uuid)
      -- The club's own version, otherwise one that a club has shared.
      LEFT JOIN public.training_item_versions o ON o.id = b."exerciseVersionId"`);
  }
  if (v.pictures.length > 0) {
    await tx.execute(sql`
      INSERT INTO public.training_version_pictures (club_id, version_id, picture_id, sort_order, alt)
      SELECT ${v.clubId}, ${v.id}, p.id, p.ord, p.alt
      FROM jsonb_to_recordset(${numbered(v.pictures)}::jsonb) AS p(id uuid, ord smallint, alt text)`);
    await tx.execute(sql`
      UPDATE public.training_pictures SET unused_since = NULL
      WHERE id = ANY (${uuidArray(v.pictures.map((p) => p.id))}::uuid[]) AND unused_since IS NOT NULL`);
  }
}

/** The columns that repeat the current version's. */
/** Only searched: the words of a purpose, not the signs around them. */
export const purposeWords = ({ purpose }: TrainingContent): string | null =>
  purpose && (markdownToPlain(purpose, { pictures: true }).slice(0, 2000) || null);

const filterValues = (c: TrainingContent) => ({
  title: c.title,
  language: c.language,
  profile_key: c.profileKey,
  purpose: purposeWords(c),
  age_from: c.ageFrom,
  age_to: c.ageTo,
  players_from: c.playersFrom,
  players_to: c.playersTo,
  minutes: c.minutes,
});
const tagArray = (c: TrainingContent) => `{${c.tags.join(",")}}`;

export async function insertItem(
  tx: Tx,
  item: {
    id: string;
    clubId: string;
    kind: TrainingItemKind;
    versionId: string;
    createdBy: string;
  },
  content: TrainingContent,
): Promise<void> {
  const values = filterValues(content);
  await tx.execute(sql`
    INSERT INTO public.training_items (id, club_id, kind, current_version_id, created_by_person_id, tags,
      ${sql.join(
        Object.keys(values).map((c) => sql.identifier(c)),
        sql`, `,
      )})
    VALUES (${item.id}, ${item.clubId}, ${item.kind}, ${item.versionId}, ${item.createdBy},
      ${tagArray(content)}::text[], ${sql.join(
        Object.values(values).map((value) => sql`${value}`),
        sql`, `,
      )})`);
}

export async function setCurrent(
  tx: Tx,
  itemId: string,
  versionId: string,
  content: TrainingContent,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.training_items SET current_version_id = ${versionId}, tags = ${tagArray(content)}::text[],
      ${sql.join(
        Object.entries(filterValues(content)).map(
          ([column, value]) => sql`${sql.identifier(column)} = ${value}`,
        ),
        sql`, `,
      )}
    WHERE id = ${itemId}`);
}

/** Shows the item to the club's leaders. */
export async function show(tx: Tx, itemId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.training_items SET status = 'club', shown_at = coalesce(shown_at, now())
    WHERE id = ${itemId}`);
}

/** Shows the drafts in a version's blocks too; returns their IDs. */
export async function showDraftsIn(tx: Tx, versionId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.training_items i SET status = 'club', shown_at = now()
    WHERE i.status = 'draft' AND i.id IN (
      SELECT v.item_id FROM public.training_session_blocks b
      JOIN public.training_item_versions v ON v.id = b.exercise_version_id
      WHERE b.version_id = ${versionId})
    RETURNING i.id`);
  return rows.map((r) => r.id);
}

export async function archive(tx: Tx, itemId: string): Promise<void> {
  await tx.execute(sql`UPDATE public.training_items SET status = 'archived' WHERE id = ${itemId}`);
}

/** Deletes a draft with its versions; the worker deletes the pictures nothing else has. */
export async function deleteItem(tx: Tx, itemId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.training_pictures SET unused_since = now()
    WHERE id IN (
      SELECT vp.picture_id FROM public.training_item_versions v
      JOIN public.training_version_pictures vp ON vp.version_id = v.id
      WHERE v.item_id = ${itemId})`);
  await tx.execute(sql`DELETE FROM public.training_items WHERE id = ${itemId}`);
}

/** The caller's uploads since then, in any club. */
export async function uploadsSince(tx: Tx, me: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.training_pictures
    WHERE uploaded_by_person_id = ${me} AND created_at >= ${since.toISOString()}::timestamptz`);
  return rows[0]?.n ?? 0;
}

export async function insertPicture(
  tx: Tx,
  p: { id: string; clubId: string; contentType: string; size: number; uploadedBy: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.training_pictures (id, club_id, content_type, size, uploaded_by_person_id)
    VALUES (${p.id}, ${p.clubId}, ${p.contentType}, ${p.size}, ${p.uploadedBy})`);
}

/** The state of the caller's own upload, held until the transaction ends. */
export async function lockUpload(
  tx: Tx,
  clubId: string,
  me: string,
  pictureId: string,
): Promise<TrainingPicture["status"] | undefined> {
  const { rows } = await tx.execute<{ status: TrainingPicture["status"] }>(sql`
    SELECT status FROM public.training_pictures
    WHERE id = ${pictureId} AND club_id = ${clubId} AND uploaded_by_person_id = ${me} FOR UPDATE`);
  return rows[0]?.status;
}

export async function markProcessing(tx: Tx, pictureId: string): Promise<void> {
  await tx.execute(
    sql`UPDATE public.training_pictures SET status = 'processing' WHERE id = ${pictureId}`,
  );
}
