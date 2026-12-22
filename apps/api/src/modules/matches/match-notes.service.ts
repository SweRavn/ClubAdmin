// SPDX-License-Identifier: AGPL-3.0-only
// Notes at a match (P3.22 part B, ADR 0072 decision 8): spoken or written on
// the phone, their author's own unless shared with the team's coaches.
// - The app sends the note as it should be, as often as it likes: the first
//   time creates it, later ones change its text and whether it is shared.
// - A recording is a pre-signed upload of exactly its declared size. It can
//   be heard once the worker has scanned it, by whoever may read the note,
//   through a link that lasts minutes.
// - Deleting a note leaves nothing: no record history, and a trigger queues
//   the recording's deletion. IDs only in logs, audit and realtime.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  deviceClockOffset,
  MATCH_NOTE_AUDIO_TYPE,
  MATCH_NOTES_MAX,
  MATCH_TOOLS,
  matchNoteObjectKey,
  matchNoteUploadKey,
  type PutMatchNoteInput,
  PutMatchNoteSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ClubRolesService } from "../roles/index.ts";
import * as repo from "./match-notes.repository.ts";
import type { MatchesService, ToolsByGroup } from "./matches.service.ts";

const UPLOAD_SECONDS = 15 * 60;
const LISTEN_SECONDS = 5 * 60;

export type NoteView = repo.NoteRow & { mine: boolean };

export class MatchNotesService {
  private readonly db: Database;
  private readonly deps: {
    matches: MatchesService;
    roles: ClubRolesService;
    storage: ObjectStorage | null;
    now?: () => Date;
  };

  constructor(db: Database, deps: MatchNotesService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  /** The teams whose shared notes the caller reads; throws unless there is one. */
  private async open(
    tx: Tx,
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
  ): Promise<{ groupId: string; groupIds: string[] }> {
    const { groupId, tools } = await this.deps.matches.openInTx(tx, context, activityId, byGroup);
    if (!tools.includes("notes")) throw new DomainError("not_allowed");
    return {
      groupId,
      groupIds: [...byGroup].filter(([, own]) => own.includes("notes")).map(([id]) => id),
    };
  }

  notes(context: TenantContext, activityId: string, byGroup: ToolsByGroup): Promise<NoteView[]> {
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const { groupIds } = await this.open(tx, context, activityId, byGroup);
      const rows = await repo.visibleNotes(tx, activityId, { personId: me, groupIds });
      return rows.map((n) => ({ ...n, mine: n.authorPersonId === me }));
    });
  }

  async put(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    noteId: string,
    input: PutMatchNoteInput,
  ): Promise<{
    note: NoteView;
    upload: { url: string; headers: Record<string, string> } | null;
  }> {
    const me = actorPersonId(context);
    const data = parseInput(PutMatchNoteSchema, input);
    const { storage } = this.deps;
    if (data.audio && !storage) throw new DomainError("match_notes_storage_unavailable");
    const { note, notify } = await this.db.withTenant(context, async (tx) => {
      const { groupId } = await this.open(tx, context, activityId, byGroup);
      const old = await repo.findNote(tx, noteId, { lock: true });
      if (old && (old.authorPersonId !== me || old.activityId !== activityId)) {
        throw new DomainError("not_found");
      }
      if (!old && (await repo.countNotes(tx, activityId, me)) >= MATCH_NOTES_MAX) {
        throw new DomainError("match_notes_full");
      }
      // A recording that arrived stays; one that did not may be sent again.
      const arrived = old?.audio?.status === "processing" || old?.audio?.status === "ready";
      const audio =
        data.audio && !arrived
          ? { status: "uploading" as const, ...data.audio }
          : (old?.audio ?? null);
      if (data.text === null && audio === null) throw new DomainError("match_note_empty");
      const now = (this.deps.now?.() ?? new Date()).getTime();
      const offset = deviceClockOffset(now, Date.parse(data.sentAt));
      const next: repo.NoteRow = {
        id: noteId,
        activityId,
        groupId: old?.groupId ?? groupId,
        authorPersonId: me,
        shared: data.shared,
        text: data.text,
        occurredAt: old?.occurredAt ?? new Date(Date.parse(data.occurredAt) + offset),
        audio,
      };
      if (!(await repo.saveNote(tx, context.clubId, next))) throw new DomainError("not_found");
      if (next.shared && !old?.shared) {
        await audit.record(tx, {
          action: "match.note_shared",
          resourceType: "match",
          resourceId: activityId,
        });
      }
      return {
        note: next,
        notify: await this.readers(tx, next, next.shared || (old?.shared ?? false)),
      };
    });
    await this.deps.matches.tell(context, activityId, notify);
    return {
      note: { ...note, mine: true },
      upload:
        storage && note.audio?.status === "uploading"
          ? {
              url: storage.presignUpload(matchNoteUploadKey(noteId), {
                expiresSeconds: UPLOAD_SECONDS,
                size: note.audio.size,
                contentType: MATCH_NOTE_AUDIO_TYPE,
              }),
              headers: { "content-type": MATCH_NOTE_AUDIO_TYPE },
            }
          : null,
    };
  }

  /** The author's own devices, and the team's coaches when it is (or was) shared. */
  private async readers(tx: Tx, note: repo.NoteRow, shared: boolean): Promise<string[]> {
    if (!shared) return [note.authorPersonId];
    const holders = await this.deps.roles.groupHoldersInTx(tx, note.groupId, [
      MATCH_TOOLS.notes.permission,
    ]);
    return [note.authorPersonId, ...holders];
  }

  /** The recording is uploaded: the worker scans it. Said again: nothing happens. */
  uploaded(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    noteId: string,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.open(tx, context, activityId, byGroup);
      const note = await this.own(tx, context, activityId, noteId);
      if (!note?.audio) throw new DomainError("not_found");
      if (await repo.markUploaded(tx, noteId)) {
        await outbox.publish(tx, "match.note.uploaded", { clubId: context.clubId, noteId });
      } else if (note.audio.status === "failed") {
        throw new DomainError("match_note_no_audio");
      }
    });
  }

  private async own(tx: Tx, context: TenantContext, activityId: string, noteId: string) {
    const note = await repo.findNote(tx, noteId, { lock: true });
    return note?.authorPersonId === actorPersonId(context) && note.activityId === activityId
      ? note
      : null;
  }

  /** A link to listen by, for whoever may read the note. */
  listen(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    noteId: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const { storage } = this.deps;
    if (!storage) throw new DomainError("match_notes_storage_unavailable");
    return this.db.withTenant(context, async (tx) => {
      const { groupIds } = await this.open(tx, context, activityId, byGroup);
      const note = await repo.findNote(tx, noteId);
      const readable =
        note?.activityId === activityId &&
        (note.authorPersonId === actorPersonId(context) ||
          (note.shared && groupIds.includes(note.groupId)));
      if (!readable) throw new DomainError("not_found");
      if (note.audio?.status !== "ready") throw new DomainError("match_note_no_audio");
      return {
        url: storage.presignDownload(matchNoteObjectKey(noteId), {
          expiresSeconds: LISTEN_SECONDS,
          filename: "note.m4a",
        }),
        expiresAt: new Date(Date.now() + LISTEN_SECONDS * 1000),
      };
    });
  }

  /** The author takes the note away, everywhere. One already gone is no error. */
  async remove(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    noteId: string,
  ): Promise<void> {
    const notify = await this.db.withTenant(context, async (tx) => {
      await this.open(tx, context, activityId, byGroup);
      const note = await this.own(tx, context, activityId, noteId);
      if (!note) return [];
      await repo.deleteNote(tx, noteId);
      return this.readers(tx, note, note.shared);
    });
    await this.deps.matches.tell(context, activityId, notify);
  }
}
