// SPDX-License-Identifier: AGPL-3.0-only
// Notes at a match and a team's playing time over the season (P3.22 part B).
// A note shows at once from the phone (match-notes-outbox.ts); the list is
// the server's and the phone's together.

import type { MatchNote } from "@laganda/shared";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { dropRecording, keepRecording, keptRecording } from "../cache/account-cache.ts";
import { useSession } from "../state/session.tsx";
import { messageId } from "./chat-ids.ts";
import {
  EMPTY_NOTES,
  flushNotes,
  type LocalNotes,
  localNotesKey,
  notesKey,
  type UnsentNote,
  updateNotes,
} from "./match-notes-outbox.ts";
import { data, useScope } from "./queries.ts";

export interface ShownNote extends Omit<MatchNote, "author" | "audio"> {
  author: MatchNote["author"];
  audio: { seconds: number; status: "kept" | NonNullable<MatchNote["audio"]>["status"] } | null;
  /** Epoch ms, in the server's time. */
  at: number;
  unsent: boolean;
  refused: boolean;
}

/** The server's notes with what this phone has changed, in the match's order. */
export function allNotes(
  stored: readonly MatchNote[],
  local: LocalNotes,
  offset: number,
): ShownNote[] {
  const waiting = new Map(local.unsent.map((n) => [n.id, n]));
  const gone = new Set(local.deleted);
  const shown = stored
    .filter((n) => !gone.has(n.id))
    .map((n): ShownNote => {
      const own = waiting.get(n.id);
      waiting.delete(n.id);
      return {
        ...n,
        ...(own ? { text: own.text, shared: own.shared } : {}),
        at: Date.parse(n.occurredAt),
        unsent: own !== undefined,
        refused: own?.refused ?? false,
      };
    });
  for (const n of waiting.values()) {
    const at = n.occurredAt + offset;
    shown.push({
      id: n.id,
      mine: true,
      author: null,
      shared: n.shared,
      text: n.text,
      occurredAt: new Date(at).toISOString(),
      at,
      audio: n.audio && { seconds: n.audio.seconds, status: "kept" },
      unsent: true,
      refused: n.refused,
    });
  }
  return shown.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export function useMatchNotes(activityId: string, offset: number, enabled = true) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const me = personId ?? "";
  const stored = useQuery({
    queryKey: notesKey(me, activityId),
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/match/notes", {
          params: { path: { activityId } },
        }),
      ),
    enabled,
    // Scanned within seconds of the upload.
    refetchInterval: (query) =>
      query.state.data?.items.some((n) => n.audio?.status === "processing") ? 5_000 : false,
  });
  const local =
    useQuery<LocalNotes>({
      queryKey: localNotesKey(me, activityId),
      queryFn: () => EMPTY_NOTES,
      enabled: false,
    }).data ?? EMPTY_NOTES;
  const vars = useMemo(() => ({ activityId, personId: me }), [activityId, me]);
  useEffect(() => flushNotes(client, vars), [client, vars]);
  const notes = useMemo(
    () => allNotes(stored.data?.items ?? [], local, offset),
    [stored.data, local, offset],
  );

  /** A new note, now (or when the recording began). */
  const add = (note: {
    text?: string;
    shared?: boolean;
    startedAt?: number;
    recording?: { bytes: ArrayBuffer; seconds: number };
  }): void => {
    const occurredAt = note.startedAt ?? Date.now();
    const id = messageId(occurredAt);
    const { recording } = note;
    if (recording && !keepRecording(id, recording.bytes)) return;
    const unsent: UnsentNote = {
      id,
      text: note.text ?? null,
      shared: note.shared ?? false,
      occurredAt,
      audio: recording ? { seconds: recording.seconds, size: recording.bytes.byteLength } : null,
      refused: false,
    };
    updateNotes(client, vars, (l) => ({ unsent: [...l.unsent, unsent] }));
    flushNotes(client, vars);
  };
  const change = (note: ShownNote, to: { text: string | null; shared: boolean }): void => {
    updateNotes(client, vars, (l) => {
      const old = l.unsent.find((n) => n.id === note.id);
      const next: UnsentNote = {
        ...(old ?? { id: note.id, occurredAt: note.at - offset, audio: null }),
        ...to,
        refused: false,
      };
      return { unsent: [...l.unsent.filter((n) => n.id !== note.id), next] };
    });
    flushNotes(client, vars);
  };
  const remove = (id: string): void => {
    dropRecording(id);
    updateNotes(client, vars, (l) => ({
      unsent: l.unsent.filter((n) => n.id !== id),
      deleted: [...l.deleted, id],
    }));
    flushNotes(client, vars);
  };
  /** What to play: the recording on this phone, or a link to the server's. */
  const listen = async (id: string): Promise<{ bytes: ArrayBuffer } | { url: string }> => {
    const bytes = keptRecording(id);
    if (bytes) return { bytes };
    const { url } = data(
      await api.GET("/api/v1/activities/{activityId}/match/notes/{noteId}/audio", {
        params: { path: { activityId, noteId: id } },
      }),
    );
    return { url };
  };
  return { stored, notes, add, change, remove, listen };
}
export type MatchNotes = ReturnType<typeof useMatchNotes>;

/** A team's playing time over its season, least played first. */
export function usePlayingTime(groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ["playingTime", groupId, ...scope] as const,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/groups/{groupId}/playing-time", {
          params: {
            path: { groupId },
            query: { limit: 100, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}
