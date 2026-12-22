// SPDX-License-Identifier: AGPL-3.0-only
import { sql, type Tx } from "@laganda/db";
import type { MatchNote } from "@laganda/shared";

type AudioStatus = NonNullable<MatchNote["audio"]>["status"];

export interface NoteRow {
  id: string;
  activityId: string;
  groupId: string;
  authorPersonId: string;
  shared: boolean;
  text: string | null;
  occurredAt: Date;
  audio: { status: AudioStatus; seconds: number; size: number } | null;
}
interface NoteDbRow extends Record<string, unknown> {
  id: string;
  activity_id: string;
  group_id: string;
  author_person_id: string;
  shared: boolean;
  text: string | null;
  occurred_at: string | Date;
  audio_status: AudioStatus | null;
  audio_seconds: number | null;
  audio_size: number | null;
}
const NOTE = sql`id, activity_id, group_id, author_person_id, shared, text, occurred_at,
  audio_status, audio_seconds, audio_size`;
const toNote = (r: NoteDbRow): NoteRow => ({
  id: r.id,
  activityId: r.activity_id,
  groupId: r.group_id,
  authorPersonId: r.author_person_id,
  shared: r.shared,
  text: r.text,
  occurredAt: new Date(r.occurred_at),
  audio:
    r.audio_status === null
      ? null
      : { status: r.audio_status, seconds: r.audio_seconds!, size: r.audio_size! },
});

/** One's own notes at the match, and those shared with these teams' coaches. */
export async function visibleNotes(
  tx: Tx,
  activityId: string,
  viewer: { personId: string; groupIds: readonly string[] },
): Promise<NoteRow[]> {
  const { rows } = await tx.execute<NoteDbRow>(sql`
    SELECT ${NOTE} FROM public.match_notes
    WHERE activity_id = ${activityId} AND (author_person_id = ${viewer.personId}
      OR (shared AND group_id = ANY(${`{${viewer.groupIds.join(",")}}`}::uuid[])))
    ORDER BY occurred_at, id`);
  return rows.map(toNote);
}

export async function findNote(
  tx: Tx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<NoteRow | null> {
  const { rows } = await tx.execute<NoteDbRow>(sql`
    SELECT ${NOTE} FROM public.match_notes WHERE id = ${id}
    ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toNote(rows[0]) : null;
}

export async function countNotes(tx: Tx, activityId: string, personId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.match_notes
    WHERE activity_id = ${activityId} AND author_person_id = ${personId}`);
  return rows[0]!.n;
}

/** Creates or changes the note; false when another match or person has the ID. */
export async function saveNote(tx: Tx, clubId: string, n: NoteRow): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.match_notes AS n (id, club_id, activity_id, group_id, author_person_id,
      shared, text, occurred_at, audio_status, audio_seconds, audio_size)
    VALUES (${n.id}, ${clubId}, ${n.activityId}, ${n.groupId}, ${n.authorPersonId}, ${n.shared},
      ${n.text}, ${n.occurredAt}, ${n.audio?.status ?? null}, ${n.audio?.seconds ?? null},
      ${n.audio?.size ?? null})
    ON CONFLICT (id) DO UPDATE SET shared = EXCLUDED.shared, text = EXCLUDED.text,
      audio_status = EXCLUDED.audio_status, audio_seconds = EXCLUDED.audio_seconds,
      audio_size = EXCLUDED.audio_size
    WHERE n.activity_id = EXCLUDED.activity_id AND n.author_person_id = EXCLUDED.author_person_id`);
  return (rowCount ?? 0) > 0;
}

export async function markUploaded(tx: Tx, id: string): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.match_notes SET audio_status = 'processing'
    WHERE id = ${id} AND audio_status = 'uploading'`);
  return (rowCount ?? 0) > 0;
}

/** Its recording goes with it (the trigger match_notes_deleted). */
export async function deleteNote(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.match_notes WHERE id = ${id}`);
}
