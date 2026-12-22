// SPDX-License-Identifier: AGPL-3.0-only
// The score (P3.22 part C): the second match tool, computed from its events
// and the match clock as playing time is. It names no one: which team
// scored, never who.

import type { MatchClock } from "./clock.ts";
import { type MatchEvent, toolLog } from "./events.ts";
import type { MatchFormatCopy } from "./formats.ts";

export const MATCH_SIDES = ["own", "opponent"] as const;
export type MatchSide = (typeof MATCH_SIDES)[number];
export type SideScore = Record<MatchSide, number>;

export interface MatchScore {
  /** Goals or points in the whole match. */
  total: SideScore;
  /** Per period or set played so far; before the first one counts to it. */
  periods: (SideScore & { period: number })[];
  /** Sets won; a set counts once it has ended. */
  sets: SideScore;
  keeper: string | null;
  conflicts: MatchEvent[];
}

/** What one score can be worth: a basket gives one, two or three points. */
export const scorePoints = (format: Pick<MatchFormatCopy, "pitch">): readonly number[] =>
  format.pitch === "basketball" ? [1, 2, 3] : [1];

export function matchScore(
  all: readonly MatchEvent[],
  clock: Pick<MatchClock, "runs" | "status" | "period">,
): MatchScore {
  const { events, conflicts, keeper } = toolLog(all, "score");
  const periods = new Map<number, SideScore>();
  for (const { period } of clock.runs) {
    if (!periods.has(period)) periods.set(period, { own: 0, opponent: 0 });
  }
  const total = { own: 0, opponent: 0 };
  for (const event of events) {
    if (event.tool !== "score" || event.type !== "scored") continue;
    const { side, points } = event.payload;
    total[side] += points;
    // Recorded in a break: it belongs to the period that just ended.
    const period = clock.runs.findLast((r) => r.from <= event.at)?.period ?? 1;
    const score = periods.get(period) ?? { own: 0, opponent: 0 };
    score[side] += points;
    periods.set(period, score);
  }
  const sets = { own: 0, opponent: 0 };
  for (const [period, score] of periods) {
    const ended = period < clock.period || clock.status === "break" || clock.status === "finished";
    if (!ended || score.own === score.opponent) continue;
    sets[score.own > score.opponent ? "own" : "opponent"] += 1;
  }
  return {
    total,
    periods: [...periods]
      .map(([period, score]) => ({ period, ...score }))
      .sort((a, b) => a.period - b.period),
    sets,
    keeper,
    conflicts,
  };
}
