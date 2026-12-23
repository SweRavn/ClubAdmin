// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire (P3.23 part B, migration 0090). Read from the groups' or the
// activity's index, never from the club's whole list.
import { type SQL, sql, type Tx } from "@laganda/db";

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export interface WorkRow {
  id: string;
  groupId: string;
  title: string;
  composer: string | null;
  arranger: string | null;
  minutes: number | null;
  notes: string | null;
  archived: boolean;
  documentIds: string[];
}
export type WorkValues = Pick<WorkRow, "title" | "composer" | "arranger" | "minutes" | "notes">;

async function select(tx: Tx, where: SQL, tail: SQL = sql``): Promise<WorkRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    title: string;
    composer: string | null;
    arranger: string | null;
    minutes: number | null;
    notes: string | null;
    archived: boolean;
    document_ids: string[];
  }>(sql`
    SELECT w.id, w.group_id, w.title, w.composer, w.arranger, w.minutes, w.notes,
      w.archived_at IS NOT NULL AS archived,
      coalesce((SELECT jsonb_agg(d.document_id ORDER BY d.id)
        FROM public.repertoire_work_documents d WHERE d.work_id = w.id), '[]') AS document_ids
    FROM public.repertoire_works w WHERE ${where} ${tail}`);
  return rows.map(({ group_id, document_ids, ...r }) => ({
    ...r,
    groupId: group_id,
    documentIds: document_ids,
  }));
}

/** The groups' works, the newest first. */
export const works = (
  tx: Tx,
  groupIds: readonly string[],
  page: { cursor?: string | undefined; limit: number },
): Promise<WorkRow[]> =>
  select(
    tx,
    sql`w.group_id = ANY (${uuidArray(groupIds)}::uuid[]) AND w.archived_at IS NULL
      ${page.cursor ? sql`AND w.id < ${page.cursor}::uuid` : sql``}`,
    sql`ORDER BY w.id DESC LIMIT ${page.limit}`,
  );

export const worksById = (tx: Tx, ids: readonly string[]): Promise<WorkRow[]> =>
  ids.length === 0 ? Promise.resolve([]) : select(tx, sql`w.id = ANY (${uuidArray(ids)}::uuid[])`);

/** A group's own work that is in use, held until the transaction ends. */
export async function lockWork(
  tx: Tx,
  groupId: string,
  workId: string,
): Promise<WorkRow | undefined> {
  const { rows } = await tx.execute(sql`
    SELECT id FROM public.repertoire_works
    WHERE id = ${workId} AND group_id = ${groupId} AND archived_at IS NULL FOR UPDATE`);
  return rows.length === 0 ? undefined : (await worksById(tx, [workId]))[0];
}

export async function insertWork(
  tx: Tx,
  row: WorkValues & { id: string; clubId: string; groupId: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.repertoire_works
      (id, club_id, group_id, title, composer, arranger, minutes, notes)
    VALUES (${row.id}, ${row.clubId}, ${row.groupId}, ${row.title}, ${row.composer},
      ${row.arranger}, ${row.minutes}, ${row.notes})`);
}

export async function updateWork(tx: Tx, id: string, v: WorkValues): Promise<void> {
  await tx.execute(sql`
    UPDATE public.repertoire_works SET title = ${v.title}, composer = ${v.composer},
      arranger = ${v.arranger}, minutes = ${v.minutes}, notes = ${v.notes}
    WHERE id = ${id}`);
}

export async function archiveWork(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`UPDATE public.repertoire_works SET archived_at = now() WHERE id = ${id}`);
}

export async function setDocuments(
  tx: Tx,
  clubId: string,
  workId: string,
  documentIds: readonly string[],
): Promise<void> {
  const ids = uuidArray(documentIds);
  await tx.execute(sql`
    DELETE FROM public.repertoire_work_documents
    WHERE work_id = ${workId} AND document_id <> ALL (${ids}::uuid[])`);
  await tx.execute(sql`
    INSERT INTO public.repertoire_work_documents (club_id, work_id, document_id)
    SELECT ${clubId}, ${workId}, v.id FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS v(id, ord)
    ORDER BY v.ord ON CONFLICT (work_id, document_id) DO NOTHING`);
}

export async function activityWorks(
  tx: Tx,
  activityId: string,
): Promise<{ workId: string; note: string | null }[]> {
  const { rows } = await tx.execute<{ work_id: string; note: string | null }>(sql`
    SELECT work_id, note FROM public.activity_works
    WHERE activity_id = ${activityId} ORDER BY sort_order, id`);
  return rows.map((r) => ({ workId: r.work_id, note: r.note }));
}

export async function setActivityWorks(
  tx: Tx,
  clubId: string,
  activityId: string,
  items: readonly { workId: string; note: string | null }[],
): Promise<void> {
  await tx.execute(sql`DELETE FROM public.activity_works WHERE activity_id = ${activityId}`);
  if (items.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.activity_works (club_id, activity_id, work_id, sort_order, note)
    SELECT ${clubId}, ${activityId}, v."workId", v.ord, v.note
    FROM jsonb_to_recordset(${JSON.stringify(items.map((i, ord) => ({ ...i, ord })))}::jsonb)
      AS v("workId" uuid, ord smallint, note text)`);
}
