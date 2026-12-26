// SPDX-License-Identifier: AGPL-3.0-only
// The tournament logic of the experiment (no DOM): balanced teams from a
// ranking list, groups, round robin with courts, tables, A/B play-offs and
// a knockout bracket. A classic script that sets globalThis.Tournament, so
// index.html works from file:// and Node can test it (tournament.test.mjs).

(function () {
  "use strict";

  /** A small seeded random generator (mulberry32), so a reshuffle can be repeated. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** One player per line, best first; "1. Anna" or "1) Anna" lose their number. */
  function parsePlayers(text) {
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\d+\s*[.):-]?\s+/, "").trim())
      .filter((line) => line.length > 0);
  }

  /** How many players each team gets: as even as possible, extras spread out. */
  function teamSizes(playerCount, teamCount) {
    const base = Math.floor(playerCount / teamCount);
    const extra = playerCount % teamCount;
    return Array.from({ length: teamCount }, (_, i) => base + (i < extra ? 1 : 0));
  }

  /** The default number of teams: full teams of teamSize, extras join them. */
  function defaultTeamCount(playerCount, teamSize) {
    return Math.max(2, Math.floor(playerCount / teamSize));
  }

  const mean = (team) => team.reduce((s, p) => s + p.strength, 0) / team.length;

  /** Smaller is better: the gap between the strongest and weakest team, then the spread. */
  function cost(teams) {
    const means = teams.map(mean);
    const avg = means.reduce((s, m) => s + m, 0) / means.length;
    const gap = Math.max(...means) - Math.min(...means);
    const spread = means.reduce((s, m) => s + (m - avg) ** 2, 0);
    return gap * 1000 + spread;
  }

  /** Swaps players between teams while that makes the teams more even. */
  function improve(teams) {
    let best = cost(teams);
    let changed = true;
    while (changed) {
      changed = false;
      for (let a = 0; a < teams.length; a++) {
        for (let b = a + 1; b < teams.length; b++) {
          for (let i = 0; i < teams[a].length; i++) {
            for (let j = 0; j < teams[b].length; j++) {
              const x = teams[a][i];
              const y = teams[b][j];
              if (x.strength === y.strength) continue;
              teams[a][i] = y;
              teams[b][j] = x;
              const c = cost(teams);
              if (c < best - 1e-9) {
                best = c;
                changed = true;
              } else {
                teams[a][i] = x;
                teams[b][j] = y;
              }
            }
          }
        }
      }
    }
    return best;
  }

  /**
   * Teams from a ranking list (index 0 = best). Without a seed a plain snake
   * draft: with teams a, b, c the list goes a b c c b a a b c …, and team a
   * (Lag 1) gets the best player. With a seed (a reshuffle) a random draw
   * evened out by swaps. A player's strength is the number of players below
   * them plus one, so the best of 16 has 16 and the last 1; a team's
   * strength is its mean.
   */
  function makeTeams(players, teamCount, seed) {
    if (players.length < 2) throw new Error("at least two players");
    const count = Math.min(Math.max(2, teamCount), players.length);
    const ranked = players.map((name, i) => ({
      name,
      rank: i + 1,
      strength: players.length - i,
    }));
    const sizes = teamSizes(ranked.length, count);
    if (seed === undefined) return numbered(snake(ranked, sizes));
    const random = rng(seed ?? 1);
    let best = null;
    let bestCost = Infinity;
    for (let attempt = 0; attempt < 25; attempt++) {
      const teams = snake(shuffle(ranked.slice(), random), sizes);
      const c = improve(teams);
      if (c < bestCost - 1e-9 || (Math.abs(c - bestCost) < 1e-9 && random() < 0.5)) {
        best = teams.map((team) => team.slice());
        bestCost = c;
      }
    }
    return numbered(best.sort((x, y) => mean(y) - mean(x)));
  }

  /** Deal `order` out a b c c b a a b c …, skipping teams that are full. */
  function snake(order, sizes) {
    const count = sizes.length;
    const teams = sizes.map(() => []);
    let t = 0;
    let dir = 1;
    const step = () => {
      t += dir;
      if (t === count || t < 0) {
        dir = -dir;
        t += dir;
      }
    };
    for (const p of order) {
      let guard = 0;
      while (teams[t].length >= sizes[t] && guard++ < count * 2) step();
      teams[t].push(p);
      step();
    }
    return teams;
  }

  function numbered(teams) {
    return teams.map((team, i) => {
      const players = team.slice().sort((x, y) => x.rank - y.rank);
      return {
        id: "t" + (i + 1),
        name: "Lag " + (i + 1),
        players,
        strength: Math.round(mean(players) * 10) / 10,
      };
    });
  }

  function shuffle(list, random) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  /** Teams into groups, strongest spread out (snake by strength). */
  function makeGroups(teams, groupCount) {
    const count = Math.min(Math.max(1, groupCount), Math.floor(teams.length / 2) || 1);
    const groups = Array.from({ length: count }, (_, i) => ({
      id: String.fromCharCode(65 + i),
      teamIds: [],
    }));
    const sorted = teams.slice().sort((a, b) => b.strength - a.strength);
    sorted.forEach((team, i) => {
      const lap = Math.floor(i / count);
      const g = lap % 2 === 0 ? i % count : count - 1 - (i % count);
      groups[g].teamIds.push(team.id);
    });
    return groups;
  }

  /** Every team meets every other once (the circle method), as rounds of pairs. */
  function roundRobin(ids) {
    const list = ids.slice();
    if (list.length % 2 === 1) list.push(null);
    const n = list.length;
    const rounds = [];
    for (let r = 0; r < n - 1; r++) {
      const pairs = [];
      for (let i = 0; i < n / 2; i++) {
        const a = list[i];
        const b = list[n - 1 - i];
        if (a !== null && b !== null) pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
      }
      rounds.push(pairs);
      list.splice(1, 0, list.pop());
    }
    return rounds;
  }

  /**
   * Matches for several round robins played side by side, as many at once
   * as there are courts. Each slot (a time when every court plays) is filled
   * with as many matches as possible in which no team plays twice. Matches
   * of teams with the most matches left go first, so no team is left with a
   * tail of matches on its own at the end; then teams that rested longest,
   * then the round robin's own order. Slots continue from firstSlot.
   */
  function schedule(pools, courts, firstSlot, nextId, setsPerMatch) {
    const pending = [];
    pools.forEach((pool) => {
      roundRobin(pool.teamIds).forEach((pairs, r) => {
        for (const [home, away] of pairs)
          pending.push({ pool, home, away, round: r + 1, order: pending.length });
      });
    });
    const left = new Map();
    const lastSlot = new Map();
    for (const m of pending) {
      left.set(m.home, (left.get(m.home) ?? 0) + 1);
      left.set(m.away, (left.get(m.away) ?? 0) + 1);
    }
    const matches = [];
    let slot = firstSlot;
    while (pending.length) {
      const rest = (id) => slot - (lastSlot.get(id) ?? -Infinity);
      const ranked = pending
        .slice()
        .sort(
          (a, b) =>
            Math.max(left.get(b.home), left.get(b.away)) -
              Math.max(left.get(a.home), left.get(a.away)) ||
            left.get(b.home) + left.get(b.away) - (left.get(a.home) + left.get(a.away)) ||
            Math.min(rest(b.home), rest(b.away)) - Math.min(rest(a.home), rest(a.away)) ||
            a.order - b.order,
        );
      const chosen = pickSlot(ranked, courts);
      chosen.forEach((m, c) => {
        pending.splice(pending.indexOf(m), 1);
        for (const id of [m.home, m.away]) {
          left.set(id, left.get(id) - 1);
          lastSlot.set(id, slot);
        }
        matches.push({
          id: nextId(),
          phase: m.pool.phase,
          poolId: m.pool.id,
          round: m.round,
          slot,
          court: c + 1,
          home: m.home,
          away: m.away,
          sets: emptySets(setsPerMatch),
        });
      });
      slot++;
    }
    return matches;
  }

  /**
   * The largest set of matches (at most `courts`) without a team twice,
   * preferring matches early in `ranked`. A bounded search: the first
   * candidates in priority order, a greedy answer if the search runs long.
   */
  function pickSlot(ranked, courts) {
    let best = [];
    let steps = 0;
    const busy = new Set();
    const take = [];
    const dfs = (i) => {
      if (take.length > best.length) best = take.slice();
      if (best.length === courts || steps++ > 20000) return true;
      for (let j = i; j < ranked.length; j++) {
        if (take.length + (ranked.length - j) <= best.length) return false;
        const m = ranked[j];
        if (busy.has(m.home) || busy.has(m.away)) continue;
        busy.add(m.home);
        busy.add(m.away);
        take.push(m);
        const done = dfs(j + 1);
        take.pop();
        busy.delete(m.home);
        busy.delete(m.away);
        if (done) return true;
      }
      return false;
    };
    dfs(0);
    return best;
  }

  /** A match is one or more sets; each set is [home, away] (null until played). */
  function emptySets(count) {
    return Array.from({ length: Math.max(1, count ?? 1) }, () => [null, null]);
  }

  const played = (m) => m.sets.length > 0 && m.sets.every(([a, b]) => a !== null && b !== null);

  /**
   * A played match's score: set points (a set won 1, a level set ½ each)
   * and the points (or goals) of all sets together.
   */
  function result(m) {
    let home = 0;
    let away = 0;
    let pointsHome = 0;
    let pointsAway = 0;
    for (const [a, b] of m.sets) {
      if (a === null || b === null) continue;
      pointsHome += a;
      pointsAway += b;
      if (a > b) home += 1;
      else if (a < b) away += 1;
      else {
        home += 0.5;
        away += 0.5;
      }
    }
    return { home, away, pointsHome, pointsAway };
  }

  /**
   * The table of one pool. Points are set points: a set won 1, a level set
   * ½. Order: points, point difference, points scored, the match between
   * two tied teams, then the team's strength from the draw.
   */
  function standings(teamIds, matches, teamsById) {
    const rows = new Map(
      teamIds.map((id) => [
        id,
        { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, for: 0, against: 0, points: 0 },
      ]),
    );
    for (const m of matches) {
      if (!played(m) || !rows.has(m.home) || !rows.has(m.away)) continue;
      const h = rows.get(m.home);
      const a = rows.get(m.away);
      const r = result(m);
      h.played++;
      a.played++;
      h.for += r.pointsHome;
      h.against += r.pointsAway;
      a.for += r.pointsAway;
      a.against += r.pointsHome;
      h.points += r.home;
      a.points += r.away;
      if (r.home > r.away) {
        h.won++;
        a.lost++;
      } else if (r.home < r.away) {
        a.won++;
        h.lost++;
      } else {
        h.drawn++;
        a.drawn++;
      }
    }
    const headToHead = (x, y) => {
      const m = matches.find(
        (k) => played(k) && ((k.home === x && k.away === y) || (k.home === y && k.away === x)),
      );
      if (!m) return 0;
      const r = result(m);
      const [xs, ys] = m.home === x ? [r.home, r.away] : [r.away, r.home];
      const [xp, yp] = m.home === x ? [r.pointsHome, r.pointsAway] : [r.pointsAway, r.pointsHome];
      return ys - xs || yp - xp;
    };
    const list = [...rows.values()].map((r) => ({ ...r, diff: r.for - r.against }));
    list.sort(
      (x, y) =>
        y.points - x.points ||
        y.diff - x.diff ||
        y.for - x.for ||
        headToHead(x.teamId, y.teamId) ||
        (teamsById.get(y.teamId)?.strength ?? 0) - (teamsById.get(x.teamId)?.strength ?? 0),
    );
    return list.map((r, i) => ({ ...r, position: i + 1 }));
  }

  /**
   * All teams after the group stage, across groups: group position first,
   * then per match (groups may differ in size) points, difference, scored.
   */
  function overallRanking(groups, matches, teamsById) {
    const per = (v, r) => (r.played ? v / r.played : 0);
    const all = groups.flatMap((g) =>
      standings(
        g.teamIds,
        matches.filter((m) => m.phase === "group" && m.poolId === g.id),
        teamsById,
      ),
    );
    all.sort(
      (x, y) =>
        x.position - y.position ||
        per(y.points, y) - per(x.points, x) ||
        per(y.diff, y) - per(x.diff, x) ||
        per(y.for, y) - per(x.for, x) ||
        (teamsById.get(y.teamId)?.strength ?? 0) - (teamsById.get(x.teamId)?.strength ?? 0),
    );
    return all.map((r) => r.teamId);
  }

  /** A and B play-offs: the better half to A (one more if odd), the rest to B. */
  function splitAB(ranking) {
    const a = Math.ceil(ranking.length / 2);
    return { A: ranking.slice(0, a), B: ranking.slice(a) };
  }

  /** The first knockout round for 2, 4 or 8 seeds: 1 v 8, 4 v 5, 2 v 7, 3 v 6. */
  function bracketPairs(seeds) {
    const order = { 2: [1, 2], 4: [1, 4, 2, 3], 8: [1, 8, 4, 5, 2, 7, 3, 6] }[seeds.length];
    if (!order) throw new Error("2, 4 or 8 teams in a knockout");
    const pairs = [];
    for (let i = 0; i < order.length; i += 2) {
      pairs.push([seeds[order[i] - 1], seeds[order[i + 1] - 1]]);
    }
    return pairs;
  }

  function koRoundName(teamsLeft) {
    return { 2: "Final", 4: "Semifinal", 8: "Kvartsfinal" }[teamsLeft] ?? "Omgång";
  }

  /**
   * The winner of a played knockout match: more set points, else more
   * points over the sets; null when not played or still level.
   */
  function winner(m) {
    if (!played(m)) return null;
    const r = result(m);
    const d = r.home - r.away || r.pointsHome - r.pointsAway;
    if (d === 0) return null;
    return d > 0 ? m.home : m.away;
  }

  function loser(m) {
    const w = winner(m);
    return w === null ? null : w === m.home ? m.away : m.home;
  }

  /** How many slots (times when every court plays) the whole tournament takes. */
  const slotCounts = new Map();
  function slotCount(teamCount, { groups, courts, mode, koTeams, bronze }) {
    if (teamCount < 2) return 0;
    const key = [teamCount, groups, courts, mode, koTeams, bronze].join();
    if (slotCounts.has(key)) return slotCounts.get(key);
    const teams = Array.from({ length: teamCount }, (_, i) => ({ id: i, strength: -i }));
    // How many slots a schedule takes depends on the sizes only, not on who wins.
    const slots = (pools) =>
      Math.max(0, ...schedule(pools, courts, 1, () => 0, 1).map((m) => m.slot));
    let count = slots(makeGroups(teams, groups));
    if (mode === "ab") {
      const { A, B } = splitAB(teams.map((t) => t.id));
      count += slots([A, B].filter((ids) => ids.length >= 2).map((teamIds) => ({ teamIds })));
    } else if (mode === "ko") {
      for (let k = koTeams / 2; k >= 1; k = Math.floor(k / 2)) count += Math.ceil(k / courts);
      if (koTeams >= 4 && bronze && courts < 2) count++;
    }
    slotCounts.set(key, count);
    return count;
  }

  /**
   * The time plan of timed sets. All courts play at once with a pause after
   * every slot but the last. Either the minutes per set are chosen and the
   * total follows, or (`timeBy: "total"`) the total is chosen and the sets
   * get what fits, rounded down to half minutes, though never under a minute:
   * then `fits` is false and `total` is longer than what was chosen.
   */
  function timePlan(teamCount, settings) {
    const slots = slotCount(teamCount, settings);
    const pauses = Math.max(0, slots - 1) * settings.pause;
    const play = slots * settings.sets;
    let minutes = settings.minutes;
    let fits = true;
    if (settings.timeBy === "total" && play > 0) {
      const room = Math.floor(((settings.totalMinutes - pauses) / play) * 2) / 2;
      fits = room >= 1;
      minutes = Math.max(1, room);
    }
    return { slots, minutes, total: play * minutes + pauses, fits };
  }

  /** "45 min", "8,5 min", "2 h 5 min". */
  function duration(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = String(minutes - hours * 60).replace(".", ",");
    if (!hours) return `${rest} min`;
    return rest === "0" ? `${hours} h` : `${hours} h ${rest} min`;
  }

  globalThis.Tournament = {
    parsePlayers,
    teamSizes,
    defaultTeamCount,
    makeTeams,
    makeGroups,
    roundRobin,
    schedule,
    standings,
    overallRanking,
    splitAB,
    bracketPairs,
    koRoundName,
    emptySets,
    played,
    result,
    winner,
    loser,
    timePlan,
    duration,
  };
})();
