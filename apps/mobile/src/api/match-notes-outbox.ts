// SPDX-License-Identifier: AGPL-3.0-only
// Notes at a match before the server has them (P3.22 part B, ADR 0072
// decision 8). A note is kept on the phone the moment it is made: its text
// in the account's encrypted cache, its recording beside it in the same
// encrypted store (account-cache.ts), never as a file. One sender per match
// sends them in order when there is coverage; the recording is a file only
// while it is uploaded or played, and nothing of it is left once it is sent.
// Apart from match-notes.ts because the session starts it.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { MATCH_NOTE_AUDIO_TYPE, type MatchNote } from "@laganda/shared";
import type { QueryClient } from "@tanstack/react-query";
import { Directory, File, Paths, UploadType } from "expo-file-system";

import { dropRecording, keptRecording, keptRecordings } from "../cache/account-cache.ts";
import { named } from "../server.ts";
import { setUnsent } from "./match-unsent.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { data } from "./response.ts";

const NOTES_OUTBOX_KEY = ["matchNotesOutbox"] as const;

export interface UnsentNote {
  id: string;
  text: string | null;
  shared: boolean;
  /** Epoch ms by this phone's clock, once: the server keeps the first time. */
  occurredAt: number;
  /** A recording kept on this phone. */
  audio: { seconds: number; size: number } | null;
  /** The server would not have it; it stays here until the author deletes it. */
  refused: boolean;
}
export interface LocalNotes {
  unsent: UnsentNote[];
  /** Deleted here, not yet there. */
  deleted: string[];
}
export const EMPTY_NOTES: LocalNotes = { unsent: [], deleted: [] };

interface Vars {
  activityId: string;
  personId: string;
}
export const localNotesKey = (personId: string, activityId: string) =>
  ["matchNotesLocal", activityId, personId] as const;
/** The coach's own, never a ward's view. */
export const notesKey = (personId: string, activityId: string) =>
  ["matchNotes", activityId, personId, "self"] as const;

export const updateNotes = (
  client: QueryClient,
  vars: Vars,
  change: (local: LocalNotes) => Partial<LocalNotes>,
) =>
  setUnsent<LocalNotes>(
    client,
    vars.personId,
    localNotesKey(vars.personId, vars.activityId),
    (old = EMPTY_NOTES) => ({ ...old, ...change(old) }),
  );

const filesName = named("match-notes");
/** A recording as a file, for the player or the upload; the caller deletes it. */
export function recordingFile(id: string, bytes: ArrayBuffer): File {
  const directory = new Directory(Paths.cache, filesName);
  directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, `${id}.m4a`);
  file.create({ overwrite: true });
  file.write(new Uint8Array(bytes));
  return file;
}

/** What was left when the app was closed in the middle: ours, and the recorder's own. */
export function clearRecordingFiles(): void {
  for (const name of [filesName, "ExpoAudio", "Audio"]) {
    try {
      const directory = new Directory(Paths.cache, name);
      if (directory.exists) directory.delete();
    } catch {
      // Tried again at the next start.
    }
  }
}

/** A recording as a file, for as long as `send` takes. */
export async function withRecordingFile<T>(
  id: string,
  bytes: ArrayBuffer,
  send: (file: File) => Promise<T>,
): Promise<T> {
  const file = recordingFile(id, bytes);
  try {
    return await send(file);
  } finally {
    if (file.exists) file.delete();
  }
}

type Stored = { items: MatchNote[] };

async function sendNote(api: ApiClient, activityId: string, note: UnsentNote): Promise<MatchNote> {
  const path = { activityId, noteId: note.id };
  const { note: stored, upload } = data(
    await api.PUT("/api/v1/activities/{activityId}/match/notes/{noteId}", {
      params: { path },
      body: {
        text: note.text,
        shared: note.shared,
        occurredAt: new Date(note.occurredAt).toISOString(),
        sentAt: new Date().toISOString(),
        audio: note.audio,
      },
    }),
  );
  const bytes = note.audio ? keptRecording(note.id) : null;
  if (!upload || !bytes) return stored;
  const put = await withRecordingFile(note.id, bytes, (file) =>
    file
      .createUploadTask(upload.url, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": upload.headers["content-type"] ?? MATCH_NOTE_AUDIO_TYPE },
        sessionType: "foreground",
      })
      .uploadAsync(),
  );
  if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
  await api.POST("/api/v1/activities/{activityId}/match/notes/{noteId}/uploaded", {
    params: { path },
  });
  return { ...stored, audio: stored.audio && { ...stored.audio, status: "processing" } };
}

/** What the server would refuse again. */
const isFinal = (error: unknown): boolean =>
  error instanceof ApiError && [400, 403, 404, 409].includes(error.status);

/** Sends the match's deletions and notes until nothing waits. */
export async function sendNotes(client: QueryClient, api: ApiClient, vars: Vars): Promise<void> {
  const { activityId, personId } = vars;
  const local = () =>
    client.getQueryData<LocalNotes>(localNotesKey(personId, activityId)) ?? EMPTY_NOTES;
  const store = async (change: (items: MatchNote[]) => MatchNote[]) => {
    const key = notesKey(personId, activityId);
    // An answer already on its way would undo this.
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<Stored>(key, (old) => (old ? { items: change(old.items) } : old));
  };
  for (;;) {
    const [gone] = local().deleted;
    if (gone !== undefined) {
      try {
        await api.DELETE("/api/v1/activities/{activityId}/match/notes/{noteId}", {
          params: { path: { activityId, noteId: gone } },
        });
      } catch (error) {
        if (!isFinal(error)) throw error;
      }
      await store((items) => items.filter((n) => n.id !== gone));
      updateNotes(client, vars, (l) => ({ deleted: l.deleted.filter((id) => id !== gone) }));
      continue;
    }
    const note = local().unsent.find((n) => !n.refused);
    if (!note) return;
    try {
      const stored = await sendNote(api, activityId, note);
      dropRecording(note.id);
      await store((items) => [...items.filter((n) => n.id !== note.id), stored]);
      updateNotes(client, vars, (l) => ({
        unsent: l.unsent.flatMap((n) =>
          // Changed while it was sent: once more, without the recording.
          n === note ? [] : n.id === note.id ? [{ ...n, audio: null }] : [n],
        ),
      }));
    } catch (error) {
      if (!isFinal(error)) throw error;
      updateNotes(client, vars, (l) => ({
        unsent: l.unsent.map((n) => (n.id === note.id ? { ...n, refused: true } : n)),
      }));
    }
  }
}

/** Registered before the persisted cache is restored, as the outbox (outbox.ts). */
export function registerMatchNotes(client: QueryClient, api: ApiClient): void {
  client.setQueryDefaults(["matchNotesLocal"], {
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: Number.POSITIVE_INFINITY,
  });
  client.setMutationDefaults(NOTES_OUTBOX_KEY, {
    mutationFn: (vars: Vars) => sendNotes(client, api, vars),
    scope: { id: "matchNotes" },
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
  });
}

/** Starts a sender unless one runs, which also takes what is added meanwhile. */
export function flushNotes(client: QueryClient, vars: Vars): void {
  const local = client.getQueryData<LocalNotes>(localNotesKey(vars.personId, vars.activityId));
  if (!local || (local.deleted.length === 0 && local.unsent.every((n) => n.refused))) return;
  const mutations = client.getMutationCache();
  const sending = mutations.find<unknown, Error, Vars>({
    mutationKey: NOTES_OUTBOX_KEY,
    status: "pending",
    predicate: (m) => (m.state.variables as Vars | undefined)?.activityId === vars.activityId,
  });
  if (sending) return;
  mutations
    .build<unknown, Error, Vars, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: NOTES_OUTBOX_KEY }),
    )
    .execute(vars)
    .catch(() => undefined);
}

/** Every match with something unsent (after a restart, and when coming online). */
export function flushAllNotes(client: QueryClient, personId: string): void {
  const wanted = new Set<string>();
  for (const query of client.getQueryCache().findAll({ queryKey: ["matchNotesLocal"] })) {
    const [, activityId, owner] = query.queryKey as [string, string, string];
    for (const n of (query.state.data as LocalNotes | undefined)?.unsent ?? []) wanted.add(n.id);
    if (owner === personId) flushNotes(client, { activityId, personId });
  }
  // A recording whose note is gone (a cache of an earlier version) is of no use.
  for (const id of keptRecordings()) if (!wanted.has(id)) dropRecording(id);
}
