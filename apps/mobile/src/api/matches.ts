// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation in the app (P3.22, ADR 0072). A tap never waits for
// the network: it adds events to this phone's log of the match
// (match-outbox.ts), and the screen is computed from the server's events
// and the unsent ones together.

import { type ApiClient } from "@laganda/api-client";
import {
  MATCH_TOOL_PERMISSIONS,
  MATCH_TOOLS,
  type MatchEventBody,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type SetMatchInput,
} from "@laganda/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { useSession } from "../state/session.tsx";
import { messageId } from "./chat-ids.ts";
import {
  allEvents,
  EMPTY_LOCAL,
  flushMatch,
  localKey,
  type LocalMatch,
  matchDeviceId,
  type MatchDocumentation,
  type UnsentEvent,
  updateLocal,
  withOffset,
} from "./match-outbox.ts";
import { data, type Schemas, type Scope, useScope } from "./queries.ts";

export type MatchFormatEntry = Schemas["MatchFormatList"]["items"][number];

export type { LocalMatch, MatchDocumentation };
export type MatchPlayer = MatchDocumentation["players"][number];

export const matchQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["match", activityId, ...scope] as const,
  queryFn: async (): Promise<MatchDocumentation> =>
    withOffset(
      data(
        await api.GET("/api/v1/activities/{activityId}/match", {
          params: { path: { activityId } },
        }),
      ),
    ),
});

export const matchFormatsQuery = (api: ApiClient, scope: Scope, clubId: string) => ({
  queryKey: ["matchFormats", clubId, ...scope] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/clubs/{clubId}/match-formats", { params: { path: { clubId } } })),
  staleTime: 10 * 60_000,
});

export type NewMatchEvent = MatchEventBody & {
  replacesEventId?: string;
  /** When it happened (the server's time); left out: now. */
  at?: number;
};

/** The match as this phone knows it, and how to add to it. */
export function useMatch(activityId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const scope = useScope();
  const documentation = useQuery(matchQuery(api, scope, activityId));
  const doc = documentation.data;
  const local =
    useQuery<LocalMatch>({
      queryKey: localKey(personId ?? "", activityId),
      queryFn: () => EMPTY_LOCAL,
      enabled: false,
    }).data ?? EMPTY_LOCAL;
  const deviceId = matchDeviceId();
  const offset = local.offset ?? doc?.clockOffsetMs ?? 0;
  const events = useMemo(
    () => allEvents(doc, local.unsent, offset, deviceId),
    [doc, local.unsent, offset, deviceId],
  );
  const vars = useMemo(() => ({ activityId, personId: personId ?? "" }), [activityId, personId]);

  useEffect(() => flushMatch(client, vars), [client, vars]);

  const record = (added: readonly NewMatchEvent[]): string[] => {
    const now = Date.now();
    const unsent = added.map((e): UnsentEvent => ({
      // In order, also within the same millisecond.
      id: messageId(now),
      tool: e.tool,
      type: e.type,
      payload: e.payload,
      replacesEventId: e.replacesEventId ?? null,
      occurredAt: e.at === undefined ? now : e.at - offset,
    }));
    updateLocal(client, vars, (l) => ({ unsent: [...l.unsent, ...unsent] }));
    flushMatch(client, vars);
    return unsent.map((e) => e.id);
  };
  const setUp = (
    input: SetMatchInput,
    format: MatchFormatCopy,
    formation: MatchFormationCopy,
  ): void => {
    updateLocal(client, vars, () => ({ setup: { input, format, formation } }));
    flushMatch(client, vars);
  };

  return {
    documentation,
    doc,
    /** The format and formation, as chosen here or stored. */
    chosen: local.setup ?? doc?.record ?? null,
    events,
    offset,
    deviceId,
    unsent: local.unsent.length + (local.setup ? 1 : 0),
    refused: local.refused,
    dismissRefused: () => updateLocal(client, vars, () => ({ refused: 0 })),
    record,
    setUp,
  };
}
export type Match = ReturnType<typeof useMatch>;

export function useMatchFormats(clubId: string | undefined) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    ...matchFormatsQuery(api, scope, clubId ?? ""),
    enabled: clubId !== undefined,
  });
}

/** Who has a match tool in the activity's group documents its match; the server decides, this hides the way there. */
export function documentsMatch(
  permissions: Schemas["MyPermissions"] | undefined,
  activity: {
    kind: string;
    status: string;
    groups: readonly { id: string }[];
    /** The tools in use there (P3.23), when that is known. */
    tools?: readonly string[] | undefined;
  },
): boolean {
  return (
    activity.kind === "match" &&
    activity.status !== "cancelled" &&
    (activity.tools?.some((tool) => tool in MATCH_TOOLS) ?? true) &&
    (permissions?.groups ?? []).some(
      (g) =>
        MATCH_TOOL_PERMISSIONS.some((p) => g.permissions.includes(p)) &&
        activity.groups.some((x) => x.id === g.groupId),
    )
  );
}

// --- The match that runs --------------------------------------------------------------

/** A match is forgotten here when nobody finished it. */
const RUNNING_MAX_MS = 12 * 3_600_000;
interface Running {
  activityId: string;
  since: number;
}
const runningKey = (personId: string) => ["matchRunning", personId] as const;

/** Keeps "the match that runs" for the start screen, also after a restart. */
export function useMarkRunning(activityId: string, startedAt: number | null, running: boolean) {
  const { personId } = useSession();
  const client = useQueryClient();
  useEffect(() => {
    if (!personId) return;
    client.setQueryData<Running | null>(runningKey(personId), (old = null) => {
      if (running && startedAt !== null) return { activityId, since: startedAt };
      return old?.activityId === activityId ? null : old;
    });
  }, [client, personId, activityId, startedAt, running]);
}

export function useRunningMatch(): string | null {
  const { personId } = useSession();
  const { data: running } = useQuery<Running | null>({
    queryKey: runningKey(personId ?? ""),
    queryFn: () => null,
    enabled: false,
  });
  return running && Date.now() - running.since < RUNNING_MAX_MS ? running.activityId : null;
}
