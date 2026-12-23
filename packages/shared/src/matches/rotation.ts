// SPDX-License-Identifier: AGPL-3.0-only
// Who serves (P3.24 part B, ADR 0073 decision 6): computed from the serving
// order, which is part of the line-up, and from who won each rally, which is
// the score. Where resting players rotate in, it also says who is on the
// court, and playing time follows from it.

import type { MatchClock } from "./clock.ts";
import { type MatchEvent, toolLog } from "./events.ts";
import type { MatchFormatCopy, MatchFormationCopy } from "./formats.ts";
import { type MatchSide, scoredIn } from "./score.ts";

type Format = Pick<MatchFormatCopy, "rotation" | "pitch">;
type Holders = Map<string, string | null>;

const onBeach = (format: Format) => format.pitch === "beach_volleyball";

/**
 * Whether the order is of people. Six a side it is of positions: who has
 * them is the line-up, and others come in by substitution.
 */
export const rotatesPeople = (format: Format): boolean =>
  format.rotation !== undefined && (format.rotation.restingRotateIn || onBeach(format));

/** The serving order now. Its members are people or positions (`rotatesPeople`). */
export interface ServingOrder {
  period: number;
  /** In the order they serve, from whoever serves now, or next when the opponents serve. */
  order: string[];
  serving: MatchSide;
  /** Serves now, or served last while the opponents serve (the back-row player). */
  server: string;
  /** Serves after them. */
  next: string;
  /** If we win this rally the team rotates though it keeps the serve. */
  lastServe: boolean;
  onCourt: string[];
  /** Who rests, the next to come in first. */
  resting: string[];
}

/** Who has the positions from a moment on. */
export interface Placement {
  at: number;
  places: { positionId: string; personId: string | null }[];
}

export interface Rotation {
  /** In the set being played, or about to be; null until its order is given. */
  now: ServingOrder | null;
  /** How the set before began, to suggest from. */
  previous: { order: string[]; serves: MatchSide } | null;
  placements: Placement[];
}

/** The set whose order is asked for: the one being played, or the next in a break. */
export const orderPeriod = (clock: Pick<MatchClock, "status" | "period">): number =>
  clock.status === "break" ? clock.period + 1 : Math.max(clock.period, 1);

const byTime = (a: MatchEvent, b: MatchEvent) =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Whoever leaves gives their turn to whoever comes in, in the order they did. */
function exchanged(order: readonly string[], out: readonly string[], into: readonly string[]) {
  const turn = new Map<string, string | null>();
  out.forEach((person, i) => turn.set(person, into[i] ?? null));
  // Somebody who rested and comes in leaves their turn to the one they replace.
  into.forEach((person, i) => turn.set(person, out[i] ?? null));
  return order
    .map((person) => (turn.has(person) ? turn.get(person)! : person))
    .filter((person): person is string => person !== null);
}

export function matchRotation(
  all: readonly MatchEvent[],
  start: { format: Format; formation: Pick<MatchFormationCopy, "positions"> },
  clock: Pick<MatchClock, "runs" | "status" | "period">,
): Rotation {
  const { format } = start;
  const placements: Placement[] = [];
  const nothing: Rotation = { now: null, previous: null, placements };
  if (!format.rotation) return nothing;
  const lineup = toolLog(all, "playing_time").events;
  if (!lineup.some((e) => e.type === "serving_order_set")) return nothing;

  const people = rotatesPeople(format);
  const beach = onBeach(format);
  const { maxServes } = format.rotation;
  let places = start.formation.positions.map((p) => p.id);
  let where: Holders = new Map();
  /** `order[0]` stands at position 1: serves, or served last. */
  let order: string[] = [];
  let period = 0;
  let serving: MatchSide = "own";
  /** Serves in a row by the one at position 1, all won. */
  let served = 0;
  let begun: Rotation["previous"] = null;
  let previous: Rotation["previous"] = null;

  // Those behind in the order are the last who served, so they are on the court.
  const court = () => {
    const behind = order.slice(1).slice(-(places.length - 1));
    return order.length === 0 ? [] : [order[0]!, ...(places.length > 1 ? behind : [])];
  };

  /**
   * Position 1 has the server, position 2 whoever has been on the longest,
   * and those who served last are in the highest ones.
   */
  const place = (at: number) => {
    if (!people) return;
    const on = court();
    const next: Holders = new Map(places.map((id) => [id, null]));
    if (beach) {
      // There are no positions: those who stay keep their side.
      const staying = new Set<string>();
      for (const [id, person] of where) {
        if (person === null || !next.has(id) || !on.includes(person)) continue;
        next.set(id, person);
        staying.add(person);
      }
      const coming = on.filter((person) => !staying.has(person));
      for (const id of places) if (next.get(id) === null) next.set(id, coming.shift() ?? null);
    } else {
      const [first, second, ...others] = on;
      if (first) next.set(places[0]!, first);
      if (second) next.set(places[1]!, second);
      others.reverse().forEach((person, i) => next.set(places[places.length - 1 - i]!, person));
    }
    if (places.every((id) => (where.get(id) ?? null) === next.get(id))) return;
    where = next;
    placements.push({
      at,
      places: [...next].map(([positionId, personId]) => ({ positionId, personId })),
    });
  };

  const rotate = (at: number) => {
    order = [...order.slice(1), ...order.slice(0, 1)];
    served = 0;
    place(at);
  };

  /** A substitution, or two who change places, by hand: the order follows. */
  const changed = (changes: readonly { positionId: string; personId: string | null }[]) => {
    const before = new Set([...where.values()].filter((p) => p !== null));
    const after: Holders = new Map(where);
    for (const { personId } of changes) {
      for (const [id, holder] of after) {
        if (personId !== null && holder === personId) after.set(id, null);
      }
    }
    for (const { positionId, personId } of changes) {
      if (after.has(positionId)) after.set(positionId, personId);
    }
    const on = places.map((id) => after.get(id) ?? null).filter((p) => p !== null);
    const out = [...before].filter((p) => !on.includes(p));
    const into = on.filter((p) => !before.has(p));
    const server = order[0];
    order = exchanged(order, out, into);
    for (const person of into) if (!order.includes(person)) order.push(person);
    if (!beach) {
      // Where they stand says when they serve; those who rest come before position 2.
      const [first, ...others] = places.map((id) => after.get(id) ?? null);
      const rest = order.filter((p) => !on.includes(p));
      order = [first ?? null, ...rest, ...others].filter((p) => p !== null);
    }
    if (order[0] !== server) served = 0;
    where = after;
  };

  for (const event of [...lineup, ...toolLog(all, "score").events].sort(byTime)) {
    if (event.tool === "score") {
      if (event.type !== "scored" || order.length === 0) continue;
      if (scoredIn(clock, event.at) !== period) continue;
      if (event.payload.side === "opponent") {
        serving = "opponent";
        served = 0;
      } else if (serving === "opponent") {
        serving = "own";
        rotate(event.at);
      } else {
        served += 1;
        if (maxServes !== null && served >= maxServes) rotate(event.at);
      }
      continue;
    }
    if (event.tool !== "playing_time") continue;
    switch (event.type) {
      case "serving_order_set": {
        const { serves, personIds, positionIds } = event.payload;
        const wanted = people ? personIds : positionIds.filter((id) => places.includes(id));
        if (wanted.length === 0) break;
        const again = event.payload.period === period;
        // The first in the order serves first. While the opponents serve, the
        // last one stands at position 1 and the first comes to it by rotating.
        const next = serves === "own" ? [...wanted] : [...wanted.slice(-1), ...wanted.slice(0, -1)];
        if (!again || serves !== "own" || serving !== "own" || next[0] !== order[0]) served = 0;
        order = next;
        serving = serves;
        period = event.payload.period;
        if (!again) {
          previous = begun;
          begun = { order: [...wanted], serves };
        }
        place(event.at);
        break;
      }
      case "lineup_changed":
        if (!people || order.length === 0) break;
        changed(event.payload.changes);
        place(event.at);
        break;
      case "person_off":
      case "squad_removed": {
        const { personId } = event.payload;
        if (!people || !order.includes(personId)) break;
        const [id] = [...where].find(([, holder]) => holder === personId) ?? [];
        if (id === undefined) order = order.filter((p) => p !== personId);
        else changed([{ positionId: id, personId: null }]);
        place(event.at);
        break;
      }
      case "formation_changed": {
        const next = event.payload.formation.positions.map((p) => p.id);
        if (people) {
          places = next;
          where = new Map();
          if (order.length > 0) place(event.at);
        } else {
          // The same turn in the new formation.
          order = order.map((id) => next[places.indexOf(id)]).filter((id) => id !== undefined);
          places = next;
        }
        break;
      }
    }
  }
  if (order.length === 0) return nothing;
  if (period < orderPeriod(clock)) return { now: null, previous: begun, placements };
  const on = court();
  return {
    now: {
      period,
      order: serving === "own" ? order : [...order.slice(1), ...order.slice(0, 1)],
      serving,
      server: order[0]!,
      next: order[1] ?? order[0]!,
      lastServe: serving === "own" && maxServes !== null && served === maxServes - 1,
      onCourt: on,
      resting: order.filter((p) => !on.includes(p)),
    },
    previous,
    placements,
  };
}
