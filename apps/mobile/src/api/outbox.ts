// SPDX-License-Identifier: AGPL-3.0-only
// The offline outbox (P1.5, ADR 0035): answers, attendance marks and chat
// messages (P2.1) taken without coverage are TanStack Query mutations that
// pause while offline and run when the phone is online again, one after
// another in the order they were made (one mutation scope). Each is written
// to the account's encrypted store at once, by itself, and is there until
// the API has answered; the paused mutations also follow the query cache.
// Attendance marks are collected per activity first (attendance-outbox.ts).
// Each write carries an Idempotency-Key and the time it was made (a mark its
// own): the API's writes are idempotent by content, marks are ordered by
// that time (a newer mark wins), answers by when they arrive. A
// write the API refuses (a closed deadline, a locked list) is kept as a
// failure with its reason until the user dismisses it. A team cash desk's
// deposit or cost (P3.8) is recorded first and its receipt photos, kept on
// the phone until then, are uploaded and attached afterwards; a claim for
// something bought (P3.9) is sent once its receipt photos are uploaded.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { type QueryClient, useMutation, useMutationState, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";

import { dropWrite, keepWrite, keptWrites } from "../cache/account-cache.ts";
import {
  applyAttendance,
  type AttendanceWrite,
  isStopped,
  noteSentWith,
  OUTBOX_KEY,
  registerAttendance,
  restoreAttendance,
  settleAttendance,
  staysOnPhone,
  useWaitingAttendance,
} from "./attendance-outbox.ts";
import { type CashDeskEntryWrite, sendCashDeskEntry } from "./cash-desk-receipts.ts";
import { type PurchaseClaimWrite, sendPurchaseClaim } from "./purchase-claims.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { toServerTime } from "./server-clock.ts";

export { OUTBOX_KEY };
const FAILURES_KEY = ["outbox", "failures"] as const;

export type OutboxWrite =
  | {
      kind: "response";
      activityId: string;
      personId: string;
      /** null withdraws the answer. */
      status: "attending" | "not_attending" | null;
      note?: string | null;
      key: string;
      madeAt: string;
    }
  | {
      /** A chat message (P2.1): its UUIDv7 is chosen here, so a resend never doubles it. */
      kind: "chatMessage";
      clubId: string;
      chatId: string;
      messageId: string;
      body: string;
      replyToId?: string | null;
      key: string;
      madeAt: string;
    }
  | AttendanceWrite
  | (CashDeskEntryWrite & { key: string; madeAt: string })
  | (PurchaseClaimWrite & { key: string; madeAt: string });

export interface OutboxFailure {
  key: string;
  kind: OutboxWrite["kind"];
  /** The activity, for answers and marks. */
  activityId?: string;
  /** The problem's detail code (translated with joinErrors), or "failed". */
  code: string;
}

/** Writes without key and time, as the screens make them. */
export type NewOutboxWrite =
  | Omit<Extract<OutboxWrite, { kind: "response" }>, "key" | "madeAt">
  | Omit<Extract<OutboxWrite, { kind: "chatMessage" }>, "key" | "madeAt">
  | Omit<Extract<OutboxWrite, { kind: "attendance" }>, "key" | "madeAt">
  | CashDeskEntryWrite
  | PurchaseClaimWrite;

/** Sends one write (also when the outbox replays it after a restart). */
export async function sendWrite(api: ApiClient, write: OutboxWrite): Promise<unknown> {
  const headers = { "idempotency-key": write.key };
  if (write.kind === "cashDeskEntry") return sendCashDeskEntry(api, write);
  if (write.kind === "purchaseClaim") return sendPurchaseClaim(api, write);
  if (write.kind === "chatMessage") {
    const result = await api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/messages", {
      params: { path: { clubId: write.clubId, chatId: write.chatId } },
      body: {
        id: write.messageId,
        body: write.body,
        ...(write.replyToId ? { replyToId: write.replyToId } : {}),
      },
    });
    return result.data;
  }
  if (write.kind === "attendance") {
    const offset = noteSentWith(write);
    const result = await api.PUT("/api/v1/activities/{activityId}/attendance", {
      params: { path: { activityId: write.activityId } },
      // Corrected times are another body.
      headers: offset ? { "idempotency-key": `${write.key}.${offset}` } : headers,
      body: {
        marks: write.marks.map(({ madeAt, ...m }) => ({
          ...m,
          recordedAt: toServerTime(madeAt ?? write.madeAt),
        })),
        ...(write.correctedReason ? { correctedReason: write.correctedReason } : {}),
      },
    });
    return result.data;
  }
  const path = { activityId: write.activityId, personId: write.personId };
  if (write.status === null) {
    const result = await api.DELETE("/api/v1/activities/{activityId}/responses/{personId}", {
      params: { path },
      headers,
    });
    return result.data;
  }
  const result = await api.PUT("/api/v1/activities/{activityId}/responses/{personId}", {
    params: { path },
    headers,
    // A note given (even empty: null clears it) is sent; left out, the current note stays.
    body: { status: write.status, ...(write.note !== undefined ? { note: write.note } : {}) },
  });
  return result.data;
}

/**
 * Registers how outbox writes run, before the persisted cache is restored
 * (paused writes from an earlier run resume with these defaults).
 */
export function registerOutbox(client: QueryClient, api: ApiClient): void {
  registerAttendance(client);
  client.setMutationDefaults(OUTBOX_KEY, {
    mutationFn: (write: OutboxWrite) => {
      // Never with the login of whoever signed in afterwards.
      if (isStopped(client)) throw new Error("signed out");
      return sendWrite(api, write);
    },
    scope: { id: "outbox" },
    // Network failures and 5xx are retried; a refusal (4xx) is final. While
    // offline the writes pause instead (and keep their place in the queue).
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
    onSuccess: (result, write) =>
      write.kind === "attendance"
        ? applyAttendance(client, write, result as Parameters<typeof applyAttendance>[2])
        : undefined,
    onError: (error, write) => {
      if (staysOnPhone(write, error)) return;
      const code =
        error instanceof ApiError && typeof error.problem?.detail === "string"
          ? error.problem.detail
          : "failed";
      client.setQueryData<OutboxFailure[]>(FAILURES_KEY, (list = []) => [
        ...list,
        {
          key: write.key,
          kind: write.kind,
          ...(write.kind === "response" || write.kind === "attendance"
            ? { activityId: write.activityId }
            : {}),
          code,
        },
      ]);
    },
    onSettled: (_data, error, write) => {
      if (write.kind === "attendance") settleAttendance(client, write, error);
      else dropWrite(write.key);
      if (write.kind === "chatMessage") {
        void client.invalidateQueries({ queryKey: ["chat"] });
        void client.invalidateQueries({ queryKey: ["chats"] });
        return;
      }
      if (write.kind === "cashDeskEntry") {
        void client.invalidateQueries({ queryKey: ["cashDesk"] });
        return;
      }
      if (write.kind === "purchaseClaim") {
        void client.invalidateQueries({ queryKey: ["expenses"] });
        return;
      }
      void client.invalidateQueries({ queryKey: ["schedule"] });
      void client.invalidateQueries({ queryKey: ["activity", write.activityId] });
      void client.invalidateQueries({ queryKey: ["responses", write.activityId] });
      void client.invalidateQueries({ queryKey: ["attendance", write.activityId] });
    },
  });
}

/** Adds a write to the outbox (sent at once when online). */
export function useOutbox() {
  const mutation = useMutation<unknown, Error, OutboxWrite>({ mutationKey: OUTBOX_KEY });
  return (write: NewOutboxWrite) => {
    const made = { ...write, key: randomUUID(), madeAt: new Date().toISOString() };
    keepWrite(made);
    mutation.mutate(made);
  };
}

/**
 * After the persisted mutations are restored and resumed: what they lack is
 * put last in the queue. That is what was made just before the app died, was
 * on its way then, or was made in an earlier version of the app.
 */
export function restoreWrites(client: QueryClient): void {
  const mutations = client.getMutationCache();
  const queued = new Set(
    mutations
      .findAll({ mutationKey: OUTBOX_KEY })
      .map((m) => (m.state.variables as OutboxWrite | undefined)?.key),
  );
  const missing = (keptWrites() as OutboxWrite[])
    .filter((write) => !queued.has(write.key))
    .sort((a, b) => a.madeAt.localeCompare(b.madeAt));
  const isMarks = (write: OutboxWrite): write is AttendanceWrite =>
    write.kind === "attendance" && !write.correctedReason;
  restoreAttendance(client, missing.filter(isMarks));
  for (const write of missing.filter((w) => !isMarks(w))) {
    mutations
      .build<unknown, Error, OutboxWrite, unknown>(
        client,
        client.defaultMutationOptions({ mutationKey: OUTBOX_KEY }),
      )
      .execute(write)
      .catch(() => undefined);
  }
}

/** Writes not yet sent (waiting for coverage or in flight). */
export function usePendingWrites(): OutboxWrite[] {
  const waiting = useWaitingAttendance();
  const queued = useMutationState({
    filters: { mutationKey: OUTBOX_KEY, status: "pending" },
    select: (m) => m.state.variables as OutboxWrite,
  });
  return waiting.length > 0 ? [...queued, ...waiting] : queued;
}

/** Refused writes, until dismissed. */
export function useOutboxFailures() {
  return useQuery<OutboxFailure[]>({
    queryKey: FAILURES_KEY,
    // Nothing to fetch: a refetch of everything (changed permissions, which
    // is also why a write is refused) must not empty the list, nor the start
    // of the app hide what the last run left.
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
    initialData: [],
    initialDataUpdatedAt: 0,
  });
}

/** Whether marks of the activity were refused, and the leader has not dismissed it. */
export const refusedMarks = (client: QueryClient, activityId: string): boolean =>
  (client.getQueryData<OutboxFailure[]>(FAILURES_KEY) ?? []).some(
    (f) => f.kind === "attendance" && f.activityId === activityId,
  );

/** All of them, or those that `seen` picks. */
export function dismissOutboxFailures(
  client: QueryClient,
  seen: (failure: OutboxFailure) => boolean = () => true,
): void {
  client.setQueryData<OutboxFailure[]>(FAILURES_KEY, (old = []) => old.filter((f) => !seen(f)));
}
