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
export const scorePoints = (format: Pick<MatchFormatCopy, "pitch" | "scores">): readonly number[] =>
  format.scores ?? (format.pitch === "basketball" ? [1, 2, 3] : [1]);

type InSets = Pick<MatchFormatCopy, "way" | "periodCount">;
const isLastSet = (format: InSets, period: number): boolean =>
  (format.way?.setsToWin ?? null) !== null && period === format.periodCount;

/** The points that win this set, or null when the form does not say. */
export const setPoints = (format: InSets, period: number): number | null =>
  isLastSet(format, period)
    ? (format.way?.lastPoints ?? format.way?.points ?? null)
    : (format.way?.points ?? null);

/** Who has won the set by the form's rules; null while it goes on. */
export function setWinner(format: InSets, period: number, score: SideScore): MatchSide | null {
  const points = setPoints(format, period);
  if (points === null) return null;
  const leader: MatchSide = score.own > score.opponent ? "own" : "opponent";
  const lead = Math.abs(score.own - score.opponent);
  return score[leader] >= points && lead >= (format.way?.lead ?? 1) ? leader : null;
}

/** Who has the sets that win the match; null when it goes on, or when all sets are played. */
export function matchWinner(format: InSets, sets: SideScore): MatchSide | null {
  const wanted = format.way?.setsToWin ?? null;
  if (wanted === null) return null;
  return MATCH_SIDES.find((side) => sets[side] >= wanted) ?? null;
}

/** Whether the teams change sides now, at this score in the set. */
export function changesSides(
  format: InSets & Pick<MatchFormatCopy, "sideChange">,
  period: number,
  score: SideScore,
): boolean {
  if (!format.sideChange || setWinner(format, period, score) !== null) return false;
  const every = isLastSet(format, period) ? format.sideChange.lastPoints : format.sideChange.points;
  const played = score.own + score.opponent;
  return played > 0 && played % every === 0;
}

/** The period a score belongs to: in a break, the one that just ended. */
export const scoredIn = (clock: Pick<MatchClock, "runs">, at: number): number =>
  clock.runs.findLast((r) => r.from <= at)?.period ?? 1;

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
    const period = scoredIn(clock, event.at);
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

/** What the one who keeps the score should know now: the set or match is won, or change sides. */
export type ScoreNotice =
  { kind: "match_won"; side: MatchSide } | { kind: "set_won"; side: MatchSide } | { kind: "sides" };
export function scoreNotice(
  format: InSets & Pick<MatchFormatCopy, "periodKind" | "sideChange">,
  score: Pick<MatchScore, "periods" | "sets">,
  clock: Pick<MatchClock, "status" | "period">,
): ScoreNotice | null {
  if (format.periodKind !== "set" || !format.way) return null;
  const now = clock.status === "running" || clock.status === "stopped";
  const set = now ? score.periods.find((p) => p.period === clock.period) : undefined;
  if (!set) {
    const side = matchWinner(format, score.sets);
    return side && { kind: "match_won", side };
  }
  const side = setWinner(format, clock.period, set);
  if (side) {
    const won = matchWinner(format, { ...score.sets, [side]: score.sets[side] + 1 });
    return { kind: won ? "match_won" : "set_won", side };
  }
  return changesSides(format, clock.period, set) ? { kind: "sides" } : null;
}
