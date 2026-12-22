// SPDX-License-Identifier: AGPL-3.0-only
// The match's timeline (P3.22 part B): what counts, in order, with the match
// minute, and the moment a corrected match time stands for. Corrections are
// events too (events.ts), made the same way in the app and on the web.

import { type MatchClock, matchMinute, playedMs } from "./clock.ts";
import { MATCH_TOOL_KEYS, type MatchEvent, toolLog } from "./events.ts";

export interface TimelineEntry {
  event: MatchEvent;
  /** 0 before the match. */
  period: number;
  /** Played in the period when it happened. */
  periodMs: number;
  /** As people say it ("45+2"); null before the match and in sets. */
  minute: { minute: number; added: number } | null;
}

export function matchTimeline(
  all: readonly MatchEvent[],
  clock: Pick<MatchClock, "runs">,
  periodSeconds: number | null,
): TimelineEntry[] {
  return MATCH_TOOL_KEYS.flatMap((tool) => toolLog(all, tool).events)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    .map((event) => {
      const run = clock.runs.findLast((r) => r.from <= event.at);
      const minute = matchMinute(clock, periodSeconds, event.at);
      return {
        event,
        period: run?.period ?? 0,
        periodMs: run ? playedMs(clock, event.at, run.period) : 0,
        minute: minute && { minute: minute.minute, added: minute.added },
      };
    });
}

/**
 * When the clock showed `ms` in the period; its end when it never got that
 * far, null when the period was never played.
 */
export function momentAt(
  clock: Pick<MatchClock, "runs">,
  period: number,
  ms: number,
): number | null {
  let left = Math.max(0, ms);
  let end: number | null = null;
  for (const run of clock.runs) {
    if (run.period !== period) continue;
    if (run.to === null || left <= run.to - run.from) return run.from + left;
    left -= run.to - run.from;
    end = run.to;
  }
  return end;
}

/** "12:05" or "12" (minutes) as milliseconds; null when it is neither. */
export function parseClock(text: string): number | null {
  const match = /^\s*(\d{1,3})(?:[:.](\d{1,2}))?\s*$/.exec(text);
  if (!match) return null;
  const seconds = Number(match[2] ?? 0);
  return seconds > 59 ? null : (Number(match[1]) * 60 + seconds) * 1000;
}

/**
 * The nearest moments a clock event may be moved between: the clock events
 * around it, so that a period never ends before it began.
 */
export function clockLimits(
  entries: readonly TimelineEntry[],
  eventId: string,
): { after: number | null; before: number | null } {
  const clock = entries.filter((e) => e.event.tool === "clock").map((e) => e.event);
  const at = clock.findIndex((e) => e.id === eventId);
  return {
    after: at > 0 ? clock[at - 1]!.at + 1000 : null,
    before: at >= 0 && at < clock.length - 1 ? clock[at + 1]!.at - 1000 : null,
  };
}

/** The entry moved by `delta` ms: on the match clock, the clock's own events by the time of day. */
export function movedMoment(
  entries: readonly TimelineEntry[],
  clock: Pick<MatchClock, "runs">,
  entry: TimelineEntry,
  at: number,
  delta: number,
  now: number,
): number {
  if (entry.event.tool === "clock") {
    const { after, before } = clockLimits(entries, entry.event.id);
    return Math.max(after ?? -Infinity, Math.min(before ?? now, now, at + delta));
  }
  const shown = playedMs(clock, at, entry.period);
  return momentAt(clock, entry.period, shown + delta) ?? at;
}

/**
 * The moment nearest `at` with another time of day ("15:42" or "15:42:10"),
 * where `shown` is the time of day at `at`; null when it is not a time.
 */
export function atTimeOfDay(at: number, shown: string, typed: string): number | null {
  const seconds = (text: string) => {
    const match = /^\s*(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*$/.exec(text);
    if (!match) return null;
    const [h, m, s] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
    return h > 23 || m > 59 || s > 59 ? null : h * 3600 + m * 60 + s;
  };
  const [from, to] = [seconds(shown), seconds(typed)];
  if (from === null || to === null) return null;
  const day = 86_400;
  const delta = (((to - from) % day) + day + day / 2) % day;
  return Math.floor(at / 1000) * 1000 + (delta - day / 2) * 1000;
}
