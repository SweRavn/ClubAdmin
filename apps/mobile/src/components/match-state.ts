// SPDX-License-Identifier: AGPL-3.0-only
// The match's state from its events (P3.22), for the match screen and the
// timeline: computed when something happened; what shows time adds what has
// passed since.

import { type PlayingTime, playingTime } from "@laganda/shared";
import { useMemo } from "react";

import type { Match, MatchPlayer } from "../api/matches.ts";

export function usePlayers(match: Match): ReadonlyMap<string, MatchPlayer> {
  const list = match.doc?.players;
  return useMemo(() => new Map((list ?? []).map((p) => [p.personId, p])), [list]);
}

/** Only for a match whose format is chosen. */
export function useMatchState(match: Match): { state: PlayingTime; computedAt: number } {
  const { chosen, events, offset } = match;
  const list = match.doc?.players;
  return useMemo(() => {
    const now = events.reduce((last, e) => Math.max(last, e.at), Date.now() + offset);
    const squad = (list ?? []).filter((p) => p.expected).map((p) => p.personId);
    return {
      computedAt: now,
      state: playingTime(events, { formation: chosen!.formation, squad }, now),
    };
  }, [events, offset, list, chosen]);
}
