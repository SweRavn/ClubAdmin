// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of notes at matches (P3.22 part B, ADR 0072 decision 8):
// - matches:note_audio (outbox: a recording was uploaded): checks its size
//   and type, scans it with ClamAV and moves it to where it can be heard.
// - matches:delete_note_audio (outbox, written by a trigger when a note with
//   a recording is deleted, however that happened): deletes the objects.
// - matches:notes_retention (daily): deletes notes 180 days after the match,
//   and gives up on recordings that were never uploaded.
// IDs only in logs; never a note's text.

import { type Database, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  MATCH_NOTE_AUDIO_TYPE,
  MATCH_NOTE_RETENTION_DAYS,
  matchNoteObjectKey,
  matchNoteUploadKey,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { matchesType } from "./documents.ts";

export function matchNotesHandler(): OutboxHandler {
  return {
    name: "match-notes",
    types: ["match.note.uploaded", "match.note.deleted"],
    async handle(event, tx) {
      const uploaded = event.type === "match.note.uploaded";
      const { clubId, noteId } = DOMAIN_EVENTS["match.note.uploaded"].parse(event.payload);
      const task = uploaded ? "matches:note_audio" : "matches:delete_note_audio";
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${task}, ${JSON.stringify({ clubId, noteId })}::json,
          job_key := ${`${task}:${noteId}`}, max_attempts := 10)`);
    },
  };
}

const Payload = z.object({ clubId: z.uuid(), noteId: z.uuid() });
interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}

export type NoteAudioOutcome = "ready" | "infected" | "failed" | "gone";

export async function processNoteAudio(
  { db, storage, scanner }: Deps,
  clubId: string,
  noteId: string,
): Promise<NoteAudioOutcome> {
  const { rows } = await db.withSystem("matches:note_audio", { clubId }, (tx) =>
    tx.execute<{ audio_size: number }>(sql`
      SELECT audio_size FROM public.match_notes
      WHERE id = ${noteId}::uuid AND audio_status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "gone";
  if (!storage) throw new Error("matches:note_audio needs object storage (S3_*)");
  const uploadKey = matchNoteUploadKey(noteId);
  const data = await storage.getObject(uploadKey, { maxBytes: row.audio_size });
  let outcome: NoteAudioOutcome = "failed";
  if (data?.length === row.audio_size && matchesType(MATCH_NOTE_AUDIO_TYPE, data)) {
    const verdict = scanner ? (await scanner.scan(data)).result : "clean";
    outcome = verdict === "clean" ? "ready" : verdict === "infected" ? "infected" : "failed";
  }
  if (outcome === "ready" && data) {
    await storage.putObject(matchNoteObjectKey(noteId), data, MATCH_NOTE_AUDIO_TYPE);
  }
  const { rowCount } = await db.withSystem("matches:note_audio", { clubId }, (tx) =>
    tx.execute(sql`
      UPDATE public.match_notes SET audio_status = ${outcome === "ready" ? "ready" : "failed"}
      WHERE id = ${noteId}::uuid AND audio_status = 'processing'`),
  );
  await storage.deleteObject(uploadKey);
  if (!rowCount) {
    // Deleted meanwhile: its own job may have run before this one stored it.
    await storage.deleteObject(matchNoteObjectKey(noteId));
    return "gone";
  }
  return outcome;
}

export function noteAudioTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const { clubId, noteId } = Payload.parse(payload);
    const outcome = await processNoteAudio(deps, clubId, noteId);
    helpers.logger.info("match note's recording processed", { noteId, outcome });
  };
}

export function deleteNoteAudioTask(storage: ObjectStorage | null): Task {
  return async (payload) => {
    const { noteId } = Payload.parse(payload);
    if (!storage) return;
    await storage.deleteObject(matchNoteObjectKey(noteId));
    await storage.deleteObject(matchNoteUploadKey(noteId));
  };
}

/** A phone may have been offline for days; its app asks for a new link when it sends. */
const UPLOAD_GIVEN_UP = "14 days";

export async function purgeMatchNotes(db: Database): Promise<{ notes: number; uploads: number }> {
  const JOB = "matches:notes_retention";
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  const done = { notes: 0, uploads: 0 };
  for (const { id: clubId } of clubs) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      const old = await tx.execute(sql`
        DELETE FROM public.match_notes n USING public.activities a
        WHERE n.club_id = ${clubId}::uuid AND a.club_id = n.club_id AND a.id = n.activity_id
          AND a.ends_at < now() - make_interval(days => ${MATCH_NOTE_RETENTION_DAYS})`);
      done.notes += old.rowCount ?? 0;
      const never = await tx.execute(sql`
        UPDATE public.match_notes SET audio_status = 'failed'
        WHERE club_id = ${clubId}::uuid AND audio_status = 'uploading'
          AND created_at < now() - ${UPLOAD_GIVEN_UP}::interval`);
      done.uploads += never.rowCount ?? 0;
    });
  }
  return done;
}

export function matchNotesRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    helpers.logger.info("match notes retention", { ...(await purgeMatchNotes(db)) });
  };
}
