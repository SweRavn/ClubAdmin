// SPDX-License-Identifier: AGPL-3.0-only
// Playing time (P3.22, ADR 0072): who has which position, and how long each
// person has played, from the match's events. Coaches only (decision 7).

import { type MatchClock, matchClock } from "./clock.ts";
import { type MatchEvent, toolLog } from "./events.ts";
import type { MatchFormatCopy, MatchFormationCopy } from "./formats.ts";
import { matchRotation, type Rotation } from "./rotation.ts";

export interface PlayerTime {
  /** On the pitch while the clock ran. */
  ms: number;
  /** Periods (or sets) they took part in. */
  periods: number;
  /** On the pitch when the match began. */
  started: boolean;
  /** Their position now, or null on the bench. */
  positionId: string | null;
  sentOff: boolean;
}

export interface PlayingTime {
  clock: MatchClock;
  formation: MatchFormationCopy;
  /** Who has each of the formation's positions. */
  lineup: Map<string, string | null>;
  /** Everyone in the squad, and anyone who has played. */
  players: Map<string, PlayerTime>;
  /** Who serves, in forms with rotation. */
  rotation: Rotation;
  keeper: string | null;
  conflicts: MatchEvent[];
}

/**
 * The state at `now`. `squad` is who is expected (present, or answered yes);
 * the events add and remove people. Where resting players rotate in, the
 * score moves them on and off the court (rotation.ts).
 */
export function playingTime(
  all: readonly MatchEvent[],
  start: {
    format: Pick<MatchFormatCopy, "rotation" | "pitch">;
    formation: MatchFormationCopy;
    squad: readonly string[];
  },
  now: number,
): PlayingTime {
  const clock = matchClock(all);
  const { events, conflicts, keeper } = toolLog(all, "playing_time");
  const rotation = matchRotation(all, start, clock);
  let formation = start.formation;
  const holder = new Map<string, string>();
  const positionOf = new Map<string, string>();
  const since = new Map<string, number>();
  const played = new Map<string, { ms: number; periods: Set<number>; started: boolean }>();
  const squad = new Set(start.squad);
  const sentOff = new Set<string>();

  const close = (personId: string, at: number) => {
    const from = since.get(personId);
    if (from === undefined) return;
    since.delete(personId);
    const total = played.get(personId) ?? { ms: 0, periods: new Set<number>(), started: false };
    for (const run of clock.runs) {
      const overlap = Math.min(run.to ?? now, at) - Math.max(run.from, from);
      if (overlap <= 0) continue;
      total.ms += overlap;
      total.periods.add(run.period);
    }
    if (clock.startedAt !== null && from <= clock.startedAt && at > clock.startedAt) {
      total.started = true;
    }
    played.set(personId, total);
  };

  /** Everyone who changes place leaves first, so that two can swap. */
  const place = (
    changes: readonly { positionId: string; personId: string | null }[],
    at: number,
  ) => {
    const before = new Map(positionOf);
    for (const { positionId, personId } of changes) {
      const had = holder.get(positionId);
      if (had !== undefined) positionOf.delete(had);
      holder.delete(positionId);
      if (personId === null) continue;
      const from = positionOf.get(personId);
      if (from !== undefined) holder.delete(from);
      positionOf.delete(personId);
    }
    // A line-up made for another formation leaves the places this one lacks.
    const known = new Set(formation.positions.map((p) => p.id));
    for (const { positionId, personId } of changes) {
      if (personId === null || sentOff.has(personId)) continue;
      squad.add(personId);
      if (!known.has(positionId)) continue;
      holder.set(positionId, personId);
      positionOf.set(personId, positionId);
    }
    // Moving from one position to another is not leaving the pitch.
    for (const personId of before.keys()) if (!positionOf.has(personId)) close(personId, at);
    for (const personId of positionOf.keys()) if (!since.has(personId)) since.set(personId, at);
  };

  const rotated = [...rotation.placements];
  /** The rotation's places up to a moment; what a coach changed by hand then comes before them. */
  const rotateUntil = (at: number) => {
    while (rotated.length > 0 && rotated[0]!.at < at) {
      const next = rotated.shift()!;
      if (next.at <= now) place(next.places, next.at);
    }
  };
  for (const event of events) {
    if (event.tool !== "playing_time" || event.at > now) continue;
    rotateUntil(event.at);
    switch (event.type) {
      case "lineup_changed":
        place(event.payload.changes, event.at);
        break;
      case "person_off": {
        const { personId } = event.payload;
        const positionId = positionOf.get(personId);
        if (positionId !== undefined) place([{ positionId, personId: null }], event.at);
        if (event.payload.sentOff) sentOff.add(personId);
        break;
      }
      case "formation_changed": {
        formation = event.payload.formation;
        const next = new Map(event.payload.lineup.map((l) => [l.positionId, l.personId]));
        const all = new Set([...holder.keys(), ...formation.positions.map((p) => p.id)]);
        place(
          [...all].map((positionId) => ({ positionId, personId: next.get(positionId) ?? null })),
          event.at,
        );
        break;
      }
      case "squad_added":
        for (const id of event.payload.personIds) squad.add(id);
        break;
      case "squad_removed": {
        const { personId } = event.payload;
        const positionId = positionOf.get(personId);
        if (positionId !== undefined) place([{ positionId, personId: null }], event.at);
        squad.delete(personId);
        break;
      }
    }
  }
  rotateUntil(Infinity);
  for (const personId of [...since.keys()]) close(personId, now);

  const players = new Map<string, PlayerTime>();
  for (const personId of new Set([...squad, ...played.keys()])) {
    const total = played.get(personId);
    if (!squad.has(personId) && !total?.ms) continue;
    players.set(personId, {
      ms: total?.ms ?? 0,
      periods: total?.periods.size ?? 0,
      started: total?.started ?? false,
      positionId: positionOf.get(personId) ?? null,
      sentOff: sentOff.has(personId),
    });
  }
  return {
    clock,
    formation,
    lineup: new Map(formation.positions.map((p) => [p.id, holder.get(p.id) ?? null])),
    players,
    rotation,
    keeper,
    conflicts,
  };
}
