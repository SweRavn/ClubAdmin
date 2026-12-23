// SPDX-License-Identifier: AGPL-3.0-only
// What this phone has recorded of its matches and how it is sent (P3.22,
// ADR 0072). A tap adds events to the phone's log of the match, which is
// written to the account's encrypted store at once (match-unsent.ts). One mutation per match empties the
// log in batches; without coverage it pauses, and runs again when there is
// some, after a restart too. An event leaves the log only when the server
// has answered for it. Apart from matches.ts because the session starts it.

import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  deviceClockOffset,
  type MatchDocumentation as StoredDocumentation,
  type MatchEvent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  parseMatchEventBody,
  type SetMatchInput,
  uuidv7Time,
} from "@laganda/shared";
import type { QueryClient } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";

import { appSettings } from "../cache/settings.ts";
import { setUnsent } from "./match-unsent.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { data } from "./response.ts";

const MATCH_OUTBOX_KEY = ["matchOutbox"] as const;
/** At most this many events in one request (the API's limit). */
const BATCH = 200;

export type MatchDocumentation = StoredDocumentation & {
  /** What to add to this phone's clock to get the server's, when it was read. */
  clockOffsetMs: number;
};

/** An event as it is sent; its time is this phone's. */
export interface UnsentEvent {
  id: string;
  tool: string;
  type: string;
  payload: Record<string, unknown>;
  replacesEventId: string | null;
  /** Epoch ms by this phone's clock. */
  occurredAt: number;
}

/** What this phone knows about a match before the server does. */
export interface LocalMatch {
  setup: { input: SetMatchInput; format: MatchFormatCopy; formation: MatchFormationCopy } | null;
  unsent: UnsentEvent[];
  /** The correction the server gave this phone's times; null until it has. */
  offset: number | null;
  /** Events the server could not use. */
  refused: number;
}
export const EMPTY_LOCAL: LocalMatch = { setup: null, unsent: [], offset: null, refused: 0 };

export const withOffset = (doc: StoredDocumentation): MatchDocumentation => ({
  ...doc,
  clockOffsetMs: deviceClockOffset(Date.parse(doc.serverTime), Date.now()),
});

export const localKey = (personId: string, activityId: string) =>
  ["matchLocal", activityId, personId] as const;
/** The documentation is the coach's own, never a ward's view. */
const docKey = (personId: string, activityId: string) =>
  ["match", activityId, personId, "self"] as const;

export const updateLocal = (
  client: QueryClient,
  vars: Vars,
  change: (local: LocalMatch) => Partial<LocalMatch>,
) =>
  setUnsent<LocalMatch>(
    client,
    vars.personId,
    localKey(vars.personId, vars.activityId),
    (old = EMPTY_LOCAL) => ({ ...old, ...change(old) }),
  );

interface Vars {
  activityId: string;
  personId: string;
}

/** The server's events with the ones it has just taken from this phone. */
export function mergeStored(
  doc: MatchDocumentation,
  sent: readonly UnsentEvent[],
  offset: number,
  deviceId: string,
): MatchDocumentation {
  const known = new Set(doc.events.map((e) => e.id));
  const added = sent
    .filter((e) => !known.has(e.id))
    .map((e) => ({
      id: e.id,
      tool: e.tool,
      type: e.type,
      payload: e.payload,
      occurredAt: new Date(e.occurredAt + offset).toISOString(),
      madeAt: new Date(madeAt(e) + offset).toISOString(),
      deviceId,
      replacesEventId: e.replacesEventId,
    }));
  return added.length === 0 ? doc : { ...doc, events: [...doc.events, ...added] };
}

/** By this phone's clock: a correction was made when its ID says. */
const madeAt = (e: UnsentEvent) => (e.replacesEventId === null ? e.occurredAt : uuidv7Time(e.id));

/** Everything known about the match, in the server's time, whether it is sent or not. */
export function allEvents(
  doc: Pick<MatchDocumentation, "events"> | undefined,
  unsent: readonly UnsentEvent[],
  offset: number,
  deviceId: string,
): MatchEvent[] {
  const known = new Set(doc?.events.map((e) => e.id));
  const sent = (doc?.events ?? []).flatMap((e): MatchEvent[] => {
    const body = parseMatchEventBody(e.tool, e.type, e.payload);
    if (!body) return [];
    return [
      {
        ...body,
        id: e.id,
        at: Date.parse(e.occurredAt),
        madeAt: Date.parse(e.madeAt),
        deviceId: e.deviceId,
        replacesEventId: e.replacesEventId,
      },
    ];
  });
  const own = unsent.flatMap((e): MatchEvent[] => {
    const body = known.has(e.id) ? null : parseMatchEventBody(e.tool, e.type, e.payload);
    if (!body) return [];
    return [
      {
        ...body,
        id: e.id,
        at: e.occurredAt + offset,
        madeAt: madeAt(e) + offset,
        deviceId,
        replacesEventId: e.replacesEventId,
      },
    ];
  });
  return [...sent, ...own];
}

/** Sends the setup, then the events in batches, until this phone's log is empty. */
export async function sendMatch(
  client: QueryClient,
  api: ApiClient,
  vars: Vars,
  deviceId: string,
): Promise<void> {
  const { activityId, personId } = vars;
  const local = () => client.getQueryData<LocalMatch>(localKey(personId, activityId));
  const path = { activityId };
  const storeDoc = async (change: (doc: MatchDocumentation) => MatchDocumentation) => {
    // An answer already on its way would undo this.
    await client.cancelQueries({ queryKey: docKey(personId, activityId) });
    client.setQueryData<MatchDocumentation>(docKey(personId, activityId), (doc) =>
      doc ? change(doc) : doc,
    );
  };

  const setup = local()?.setup;
  if (setup) {
    let doc: MatchDocumentation;
    try {
      doc = withOffset(
        data(
          await api.PUT("/api/v1/activities/{activityId}/match", {
            params: { path },
            body: {
              format: setup.input.format,
              formation: setup.input.formation,
              ...(setup.input.way ? { way: setup.input.way } : {}),
              ...(setup.input.groupId ? { groupId: setup.input.groupId } : {}),
            },
          }),
        ),
      );
    } catch (error) {
      // Started from another phone, or no longer in the list: the server's stands.
      if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 400)) {
        throw error;
      }
      doc = withOffset(
        data(await api.GET("/api/v1/activities/{activityId}/match", { params: { path } })),
      );
      if (!doc.record) throw error;
    }
    await client.cancelQueries({ queryKey: docKey(personId, activityId) });
    client.setQueryData<MatchDocumentation>(docKey(personId, activityId), doc);
    updateLocal(client, vars, (l) => (l.setup === setup ? { setup: null } : {}));
  }

  for (;;) {
    const batch = (local()?.unsent ?? []).slice(0, BATCH);
    if (batch.length === 0) return;
    const answer = data(
      await api.POST("/api/v1/activities/{activityId}/match/events", {
        params: { path },
        body: {
          deviceId,
          sentAt: new Date().toISOString(),
          events: batch.map((e) => ({ ...e, occurredAt: new Date(e.occurredAt).toISOString() })),
        },
      }),
    );
    const refused = new Set(answer.results.filter((r) => r.status === "refused").map((r) => r.id));
    const answered = new Set(answer.results.map((r) => r.id));
    if (!batch.some((e) => answered.has(e.id))) throw new Error("no answer for the events");
    await storeDoc((doc) =>
      mergeStored(
        doc,
        batch.filter((e) => answered.has(e.id) && !refused.has(e.id)),
        answer.clockOffsetMs,
        deviceId,
      ),
    );
    updateLocal(client, vars, (l) => ({
      unsent: l.unsent.filter((e) => !answered.has(e.id)),
      offset: answer.clockOffsetMs,
      refused: l.refused + refused.size,
    }));
  }
}

/** This phone in the matches' logs: who keeps the clock. */
export function matchDeviceId(): string {
  const existing = appSettings.matchDevice();
  if (existing) return existing;
  const created = randomUUID();
  appSettings.setMatchDevice(created);
  return created;
}

/** Registered before the persisted cache is restored, as the outbox (outbox.ts). */
export function registerMatches(client: QueryClient, api: ApiClient): void {
  // This phone's own log: never dropped from memory, never fetched.
  for (const key of ["matchLocal", "matchRunning"]) {
    client.setQueryDefaults([key], {
      gcTime: Number.POSITIVE_INFINITY,
      staleTime: Number.POSITIVE_INFINITY,
    });
  }
  client.setMutationDefaults(MATCH_OUTBOX_KEY, {
    mutationFn: (vars: Vars) => sendMatch(client, api, vars, matchDeviceId()),
    scope: { id: "matches" },
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
  });
}

/**
 * Sends what is unsent: one sender per match, which also takes what is
 * added while it runs. After a refusal the events stay, and the next tap,
 * opening the screen or coming online tries again.
 */
export function flushMatch(client: QueryClient, vars: Vars): void {
  const local = client.getQueryData<LocalMatch>(localKey(vars.personId, vars.activityId));
  if (!local || (!local.setup && local.unsent.length === 0)) return;
  const mutations = client.getMutationCache();
  const sending = mutations.find<unknown, Error, Vars>({
    mutationKey: MATCH_OUTBOX_KEY,
    status: "pending",
    predicate: (m) => (m.state.variables as Vars | undefined)?.activityId === vars.activityId,
  });
  if (sending) return;
  mutations
    .build<unknown, Error, Vars, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: MATCH_OUTBOX_KEY }),
    )
    .execute(vars)
    .catch(() => undefined);
}

/** Every match with something unsent (after a restart, and when coming online). */
export function flushMatches(client: QueryClient, personId: string): void {
  for (const query of client.getQueryCache().findAll({ queryKey: ["matchLocal"] })) {
    const [, activityId, owner] = query.queryKey as [string, string, string];
    if (owner === personId) flushMatch(client, { activityId, personId });
  }
}
