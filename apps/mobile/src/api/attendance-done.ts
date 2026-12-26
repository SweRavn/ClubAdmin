// SPDX-License-Identifier: AGPL-3.0-only
// "Klar" with an activity's attendance (P3.33 A5, ADR 0035): parents are told
// that their child did not come. The marks that wait on the phone are sent
// first; nobody is told anything while one of them is unsent or refused. It
// needs a connection and is never queued: a notice sent hours later, by
// itself, would be wrong. Asking twice while it runs is asking once.

import { type ApiClient, ApiError } from "@laganda/api-client";
import type { Attendance, AttendanceDone } from "@laganda/shared";
import { onlineManager, type QueryClient } from "@tanstack/react-query";

import { activityMarks, flushAttendance, isStopped, OUTBOX_KEY } from "./attendance-outbox.ts";
import { refusedMarks } from "./outbox.ts";
import { data } from "./response.ts";

/** How long the marks may take before the leader is asked to try again. */
export const SEND_LIMIT_MS = 20_000;

/** Why nobody was told. */
export class MarksNotSentError extends Error {
  readonly reason: "waiting" | "refused";
  constructor(reason: "waiting" | "refused") {
    super(`marks ${reason}`);
    this.reason = reason;
  }
}

/**
 * Sends an activity's marks now and waits for the server's answers. Rejects
 * when one goes back to waiting, is refused, or takes too long.
 */
export function sendMarks(client: QueryClient, activityId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let over = false;
    const end = (reason?: "waiting" | "refused") => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      mutations();
      online();
      if (reason) reject(new MarksNotSentError(reason));
      else resolve();
    };
    const look = () => {
      if (over) return;
      if (refusedMarks(client, activityId)) return end("refused");
      const { waiting, sending } = activityMarks(client, activityId);
      if (!waiting && !sending) return end();
      if (isStopped(client) || !onlineManager.isOnline()) return end("waiting");
      if (sending) return;
      flushAttendance(client, activityId);
      if (!activityMarks(client, activityId).sending) end("waiting");
    };
    const timer = setTimeout(() => end("waiting"), SEND_LIMIT_MS);
    const online = onlineManager.subscribe(look);
    const mutations = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.mutation.options.mutationKey?.[0] !== OUTBOX_KEY[0])
        return;
      const write = event.mutation.state.variables as { kind?: string; activityId?: string };
      if (write.kind !== "attendance" || write.activityId !== activityId) return;
      if (event.action.type === "success") look();
      // Not a refusal: the marks wait on the phone again.
      if (event.action.type === "error")
        end(refusedMarks(client, activityId) ? "refused" : "waiting");
    });
    look();
  });
}

const running = new WeakMap<QueryClient, Map<string, Promise<AttendanceDone>>>();

/** Sends the marks, then tells the parents. */
export function finishAttendance(
  client: QueryClient,
  api: ApiClient,
  activityId: string,
): Promise<AttendanceDone> {
  const all = running.get(client) ?? new Map<string, Promise<AttendanceDone>>();
  running.set(client, all);
  const before = all.get(activityId);
  if (before) return before;
  const run = (async () => {
    if (!onlineManager.isOnline()) throw new MarksNotSentError("waiting");
    await sendMarks(client, activityId);
    // Signed out meanwhile: never with somebody else's login.
    if (isStopped(client)) throw new MarksNotSentError("waiting");
    try {
      const done = data(
        await api.POST("/api/v1/activities/{activityId}/attendance/done", {
          params: { path: { activityId } },
        }),
      ) as AttendanceDone;
      await client.cancelQueries({ queryKey: ["attendance", activityId] });
      const { absenceNotices } = done.attendance;
      client.setQueriesData<Attendance>({ queryKey: ["attendance", activityId] }, (old) =>
        old && absenceNotices ? { ...old, absenceNotices } : old,
      );
      return done;
    } catch (error) {
      // Turned off, closed or cancelled meanwhile: the sheet says what is so now.
      if (error instanceof ApiError)
        void client.invalidateQueries({ queryKey: ["attendance", activityId] });
      throw error;
    }
  })().finally(() => all.delete(activityId));
  all.set(activityId, run);
  return run;
}
