// SPDX-License-Identifier: AGPL-3.0-only
// What the match screen shows, without React (P3.22): the bench in the
// order to substitute from, several substitutions prepared together, a new
// formation with the same players, and texts for the clock and formats.

import { enumKey } from "@laganda/i18n";
import {
  type ClockStep,
  type MatchClock,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchPosition,
  personLabel,
  playedMs,
  type PlayerTime,
  type PlayingTime,
  rotatesPeople,
  ruleCard,
  type TimelineEntry,
} from "@laganda/shared";

import type { Match, MatchPlayer, NewMatchEvent } from "../api/matches.ts";
import type { AppTranslator } from "../i18n/types.ts";

/** A shipped format's or position's texts are translated by key; a club's own are as written. */
export function formatName(t: AppTranslator, format: Pick<MatchFormatCopy, "key" | "name">) {
  const key = format.key ? enumKey("matches.formats", format.key) : "common.other";
  return key === "common.other" ? format.name : t(key);
}

/** The rule card of the form the match is played in, when there is one. */
export function rulesLink(match: Pick<Match, "chosen" | "doc">): string | null {
  const key = match.chosen?.format.key;
  return key && ruleCard(key) && match.doc
    ? `/match-rules/${match.doc.groupId}?format=${key}`
    : null;
}

export function positionTexts(
  t: AppTranslator,
  formation: Pick<MatchFormationCopy, "key">,
  position: MatchPosition,
): { label: string; name: string } {
  if (!formation.key) return position;
  const label = enumKey("matches.positionLabels", position.id);
  const name = enumKey("matches.positionNames", position.id);
  return {
    label: label === "common.other" ? position.label : t(label),
    name: name === "common.other" ? position.name : t(name),
  };
}

/** A player as the viewer may see them: a hidden one by number only (ADR 0022). */
export function playerName(t: AppTranslator, player: MatchPlayer | undefined): string {
  if (!player) return t("matches.formerPlayer");
  if (player.person) return personLabel(player.person);
  return player.jerseyNumber === null
    ? t("matches.protectedPlayer")
    : t("matches.protectedPlayerNumber", { number: player.jerseyNumber });
}

/** "7:05"; minutes go on past an hour, as on a scoreboard. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A player's time at `now`, from a state computed at `computedAt` (no recomputing each second). */
export function msAt(
  player: Pick<PlayerTime, "ms" | "positionId">,
  clock: Pick<MatchClock, "status">,
  computedAt: number,
  now: number,
): number {
  const running = clock.status === "running" && player.positionId !== null;
  return player.ms + (running ? Math.max(0, now - computedAt) : 0);
}

/** The time in this period; in sets the same, counted from the set's start. */
export const periodMs = (clock: MatchClock, now: number): number =>
  clock.period === 0 ? 0 : playedMs(clock, now, clock.period);

/** On the bench, least playing time first, then by number; those sent off last. */
export function bench(
  state: Pick<PlayingTime, "players">,
  lineup: ReadonlyMap<string, string | null>,
  numbers: ReadonlyMap<string, number | null>,
): string[] {
  const number = (id: string) => numbers.get(id) ?? Number.POSITIVE_INFINITY;
  const onPitch = new Set(lineup.values());
  return [...state.players]
    .filter(([id]) => !onPitch.has(id))
    .sort(
      ([a, x], [b, y]) =>
        Number(x.sentOff) - Number(y.sentOff) ||
        x.ms - y.ms ||
        x.periods - y.periods ||
        (number(a) === number(b) ? (a < b ? -1 : 1) : number(a) - number(b)),
    )
    .map(([id]) => id);
}

/** Who gets which position when these changes are made; null empties it. */
export type LineupChanges = ReadonlyMap<string, string | null>;

/**
 * One more substitution prepared in "several substitutions": the person
 * leaves any place they had or were given, and a swap gives them each other's.
 */
export function prepare(
  lineup: ReadonlyMap<string, string | null>,
  changes: LineupChanges,
  positionId: string,
  personId: string | null,
): Map<string, string | null> {
  const next = new Map(changes);
  const now = lineupWith(lineup, changes);
  if (personId !== null) {
    for (const [other, holder] of now) {
      if (holder === personId && other !== positionId) next.set(other, null);
    }
  }
  next.set(positionId, personId);
  return pruned(lineup, next);
}

/** Two players change places. */
export function swap(
  lineup: ReadonlyMap<string, string | null>,
  changes: LineupChanges,
  a: string,
  b: string,
): Map<string, string | null> {
  const now = lineupWith(lineup, changes);
  const next = new Map(changes);
  next.set(a, now.get(b) ?? null);
  next.set(b, now.get(a) ?? null);
  return pruned(lineup, next);
}

/** The line-up once the prepared changes are made. */
export function lineupWith(
  lineup: ReadonlyMap<string, string | null>,
  changes: LineupChanges,
): Map<string, string | null> {
  return new Map(
    [...lineup].map(([id, holder]) => [id, changes.has(id) ? changes.get(id)! : holder]),
  );
}

const pruned = (
  lineup: ReadonlyMap<string, string | null>,
  changes: ReadonlyMap<string, string | null>,
) => new Map([...changes].filter(([id, person]) => (lineup.get(id) ?? null) !== person));

export function lineupEvent(changes: LineupChanges): NewMatchEvent | null {
  if (changes.size === 0) return null;
  return {
    tool: "playing_time",
    type: "lineup_changed",
    payload: {
      changes: [...changes].map(([positionId, personId]) => ({ positionId, personId })),
    },
  };
}

/** The same players in a new formation: their own position where it has it, the rest in order. */
export function changeFormation(
  lineup: ReadonlyMap<string, string | null>,
  from: MatchFormationCopy,
  to: MatchFormationCopy,
): NewMatchEvent {
  const placed = new Map<string, string>();
  const rest: string[] = [];
  // From one's own goal outwards, so that defenders stay defenders.
  const inOrder = (f: MatchFormationCopy) =>
    [...f.positions].sort(
      (a, b) => Number(b.goalkeeper) - Number(a.goalkeeper) || b.y - a.y || a.x - b.x,
    );
  const has = new Set(to.positions.map((p) => p.id));
  for (const p of inOrder(from)) {
    const personId = lineup.get(p.id);
    if (!personId) continue;
    if (has.has(p.id)) placed.set(p.id, personId);
    else rest.push(personId);
  }
  for (const p of inOrder(to)) {
    if (placed.has(p.id)) continue;
    const next = rest.shift();
    if (next) placed.set(p.id, next);
  }
  return {
    tool: "playing_time",
    type: "formation_changed",
    payload: {
      formation: to,
      lineup: [...placed].map(([positionId, personId]) => ({ positionId, personId })),
    },
  };
}

/**
 * The serving order to begin from: the one that holds, last set's, or from
 * the court (whoever has position 1 serves, those on the bench come next).
 * Only people who can play; a position is always there.
 */
export function suggestedOrder(
  state: Pick<PlayingTime, "rotation" | "formation" | "lineup">,
  format: MatchFormatCopy,
  squad: readonly string[],
): string[] {
  const { now, previous } = state.rotation;
  const positions = state.formation.positions.map((p) => p.id);
  const people = rotatesPeople(format);
  const given = now?.order ?? previous?.order;
  if (given) {
    const known = given.filter((x) => (people ? squad : positions).includes(x));
    if (known.length > 0) return known;
  }
  if (!people) return positions;
  const [first, ...others] = positions
    .map((id) => state.lineup.get(id) ?? null)
    .map((id) => (id !== null && squad.includes(id) ? id : null));
  const onCourt = [first ?? null, ...others];
  const rest = squad.filter((id) => !onCourt.includes(id));
  return [first ?? null, ...rest, ...others].filter((id) => id !== null);
}

/** The same order, from another one who serves first. */
export const servesFirst = (order: readonly string[], index: number): string[] => [
  ...order.slice(index),
  ...order.slice(0, index),
];

/** One step earlier in the order. */
export function stepEarlier(order: readonly string[], index: number): string[] {
  const next = [...order];
  if (index > 0) next.splice(index - 1, 2, order[index]!, order[index - 1]!);
  return next;
}

/** The event a clock step records. */
export function clockEvent(step: ClockStep, period: number): NewMatchEvent {
  switch (step) {
    case "start":
    case "next_period":
      return { tool: "clock", type: "period_started", payload: { period: period + 1 } };
    case "stop":
      return { tool: "clock", type: "clock_stopped", payload: {} };
    case "resume":
      return { tool: "clock", type: "clock_resumed", payload: {} };
    case "end_period":
      return { tool: "clock", type: "period_ended", payload: {} };
    case "finish":
      return { tool: "clock", type: "match_finished", payload: {} };
  }
}

/** "Halvlek", "Starta andra halvlek", "Avsluta set 2"… by the format's periods. */
export function stepText(
  t: AppTranslator,
  step: ClockStep,
  clock: Pick<MatchClock, "period">,
  format: Pick<MatchFormatCopy, "periodCount" | "periodKind">,
): string {
  if (step === "start") return t("matches.steps.start");
  if (step === "stop") return t("matches.steps.stop");
  if (step === "resume") return t("matches.steps.resume");
  if (step === "finish") return t("matches.steps.finish");
  const kind = format.periodKind === "set" ? "set" : format.periodCount === 2 ? "half" : "period";
  const period = step === "next_period" ? clock.period + 1 : clock.period;
  return step === "next_period"
    ? t("matches.steps.startPeriod", { kind, period })
    : t("matches.steps.endPeriod", { kind, period });
}

/** The tools that write to the match's log. */
export type LogTool = NewMatchEvent["tool"];

/** This phone keeps the tool from now on. */
export const claim = (tool: LogTool, takeover: boolean): NewMatchEvent => ({
  tool,
  type: "keeper_claimed",
  payload: { takeover },
});

/** "34′", "45+2′"; in sets the time in the set, and words outside the match. */
export function momentText(
  t: AppTranslator,
  entry: Pick<TimelineEntry, "period" | "periodMs" | "minute">,
): string {
  if (entry.period === 0) return t("matches.timeline.before");
  if (!entry.minute) return clockText(entry.periodMs);
  return entry.minute.added > 0
    ? t("matches.timeline.added", { minute: entry.minute.minute, added: entry.minute.added })
    : t("matches.timeline.minute", { minute: entry.minute.minute });
}
