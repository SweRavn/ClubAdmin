// SPDX-License-Identifier: AGPL-3.0-only
// The match clock (ADR 0072 decision 3): not a counter but time stamps. The
// time shown is computed from the events and the present, so a locked phone,
// a closed app or a flat battery loses nothing.

import { type MatchEvent, toolLog } from "./events.ts";

export type MatchClockStatus = "not_started" | "running" | "stopped" | "break" | "finished";

/** A stretch of time during which the clock ran (`to` null: it still does). */
export interface ClockRun {
  period: number;
  from: number;
  to: number | null;
}

export interface MatchClock {
  status: MatchClockStatus;
  /** The current period, or the last one played; 0 before the match. */
  period: number;
  runs: ClockRun[];
  startedAt: number | null;
  finishedAt: number | null;
  keeper: string | null;
  conflicts: MatchEvent[];
}

/** The clock after all events. An event that makes no sense where it stands changes nothing. */
export function matchClock(all: readonly MatchEvent[]): MatchClock {
  const { events, conflicts, keeper } = toolLog(all, "clock");
  const runs: ClockRun[] = [];
  let status: MatchClockStatus = "not_started";
  let period = 0;
  let finishedAt: number | null = null;
  const stop = (at: number) => {
    const last = runs.at(-1);
    if (last?.to === null) last.to = at;
  };
  for (const event of events) {
    if (event.tool !== "clock" || status === "finished") continue;
    switch (event.type) {
      case "period_started":
        // Also when the period before was never ended: it ends here.
        if (event.payload.period <= period) break;
        stop(event.at);
        period = event.payload.period;
        status = "running";
        runs.push({ period, from: event.at, to: null });
        break;
      case "clock_stopped":
        if (status !== "running") break;
        stop(event.at);
        status = "stopped";
        break;
      case "clock_resumed":
        if (status !== "stopped") break;
        status = "running";
        runs.push({ period, from: event.at, to: null });
        break;
      case "period_ended":
        if (status !== "running" && status !== "stopped") break;
        stop(event.at);
        status = "break";
        break;
      case "match_finished":
        if (status === "not_started") break;
        stop(event.at);
        status = "finished";
        finishedAt = event.at;
        break;
    }
  }
  return { status, period, runs, startedAt: runs[0]?.from ?? null, finishedAt, keeper, conflicts };
}

/** Milliseconds played of a period (of the whole match without one) at `now`. */
export function playedMs(clock: Pick<MatchClock, "runs">, now: number, period?: number): number {
  let sum = 0;
  for (const run of clock.runs) {
    if (period !== undefined && run.period !== period) continue;
    sum += Math.max(0, Math.min(run.to ?? now, now) - run.from);
  }
  return sum;
}

/**
 * The match minute of a moment as people say it: "34" is the 34th minute.
 * Each period begins at its nominal start, and time beyond a period's length
 * is `added` ("45+2"). Null before the match, and in sets.
 */
export function matchMinute(
  clock: Pick<MatchClock, "runs">,
  periodSeconds: number | null,
  at: number,
): { period: number; minute: number; added: number } | null {
  const run = clock.runs.findLast((r) => r.from <= at);
  if (!run || periodSeconds === null) return null;
  const length = Math.round(periodSeconds / 60);
  const inPeriod = Math.floor(playedMs(clock, at, run.period) / 60_000) + 1;
  return {
    period: run.period,
    minute: (run.period - 1) * length + Math.min(inPeriod, length),
    added: Math.max(0, inPeriod - length),
  };
}

export type ClockStep = "start" | "stop" | "resume" | "end_period" | "next_period" | "finish";

/** What the clock button does next, the most likely step first. */
export function clockSteps(
  clock: Pick<MatchClock, "status" | "period">,
  format: { periodCount: number; clockStops: boolean },
): ClockStep[] {
  const last = clock.period >= format.periodCount;
  switch (clock.status) {
    case "not_started":
      return ["start"];
    case "running":
      return format.clockStops ? ["stop", "end_period"] : ["end_period", "stop"];
    case "stopped":
      return ["resume", "end_period"];
    case "break":
      // Extra time, or a set more than planned, stays possible.
      return last ? ["finish", "next_period"] : ["next_period", "finish"];
    case "finished":
      return [];
  }
}

/** Below this a difference is the network's delay, not a wrong clock. */
const CLOCK_TOLERANCE_MS = 10_000;

/**
 * How much to add to a device's times (ADR 0072 decision 5): the server's
 * present minus the device's when it sent. The device's earlier correction
 * in the same match is kept while it still fits, so that its own events
 * stay in order whatever the network's delay.
 */
export function deviceClockOffset(
  serverNow: number,
  deviceNow: number,
  earlier: number | null = null,
): number {
  const offset = serverNow - deviceNow;
  if (earlier !== null && Math.abs(offset - earlier) <= CLOCK_TOLERANCE_MS) return earlier;
  return Math.abs(offset) <= CLOCK_TOLERANCE_MS ? 0 : offset;
}
