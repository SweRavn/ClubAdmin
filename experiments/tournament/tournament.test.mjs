// SPDX-License-Identifier: AGPL-3.0-only
// node --test experiments/tournament/tournament.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import "./tournament.js";

const T = globalThis.Tournament;
const names = (n) => Array.from({ length: n }, (_, i) => `P${i + 1}`);

test("players: one per line, numbering removed", () => {
  assert.deepEqual(T.parsePlayers("1. Anna\n\n2) Bo\n  Cia  \n10 - Dan"), [
    "Anna",
    "Bo",
    "Cia",
    "Dan",
  ]);
});

test("16 players make four perfectly even teams of four", () => {
  const teams = T.makeTeams(names(16), 4);
  assert.equal(teams.length, 4);
  for (const t of teams) assert.equal(t.players.length, 4);
  const sums = teams.map((t) => t.players.reduce((s, p) => s + p.strength, 0));
  assert.equal(new Set(sums).size, 1, `sums ${sums}`);
});

test("the draw is a snake: a b c c b a a b c …", () => {
  const teams = T.makeTeams(names(9), 3);
  assert.deepEqual(
    teams.map((t) => t.players.map((p) => p.rank)),
    [
      [1, 6, 7],
      [2, 5, 8],
      [3, 4, 9],
    ],
  );
  const odd = T.makeTeams(names(18), 4);
  assert.deepEqual(
    odd.map((t) => t.players.map((p) => p.rank)),
    [
      [1, 8, 9, 16, 17],
      [2, 7, 10, 15, 18],
      [3, 6, 11, 14],
      [4, 5, 12, 13],
    ],
  );
});

test("a reshuffle gives other teams that are just as even", () => {
  const a = T.makeTeams(names(16), 4, 1);
  const b = T.makeTeams(names(16), 4, 2);
  const spread = (ts) =>
    Math.max(...ts.map((t) => t.strength)) - Math.min(...ts.map((t) => t.strength));
  assert.equal(spread(a), 0);
  assert.equal(spread(b), 0);
});

test("round robin: everyone meets everyone once", () => {
  for (const n of [2, 3, 4, 5, 6, 7]) {
    const ids = names(n);
    const rounds = T.roundRobin(ids);
    const seen = new Set();
    for (const round of rounds) {
      const inRound = new Set();
      for (const [a, b] of round) {
        assert.ok(!inRound.has(a) && !inRound.has(b), "one match per round");
        inRound.add(a);
        inRound.add(b);
        seen.add([a, b].sort().join("-"));
      }
    }
    assert.equal(seen.size, (n * (n - 1)) / 2);
  }
});

test("schedule: no more matches at once than courts", () => {
  let i = 0;
  const pools = [
    { id: "A", phase: "group", teamIds: names(4) },
    { id: "B", phase: "group", teamIds: names(4).map((x) => x + "b") },
  ];
  const ms = T.schedule(pools, 3, 1, () => "m" + ++i);
  assert.equal(ms.length, 12);
  const perSlot = new Map();
  for (const m of ms) perSlot.set(m.slot, (perSlot.get(m.slot) ?? 0) + 1);
  for (const c of perSlot.values()) assert.ok(c <= 3);
});

test("schedule: every court busy while matches allow it (11 teams, 2 groups, 4 courts)", () => {
  let i = 0;
  const teams = Array.from({ length: 11 }, (_, k) => ({ id: "t" + k, strength: 11 - k }));
  const groups = T.makeGroups(teams, 2).map((g) => ({ ...g, phase: "group" }));
  const ms = T.schedule(groups, 4, 1, () => "m" + ++i);
  assert.equal(ms.length, 15 + 10);
  const perSlot = [];
  for (const m of ms) perSlot[m.slot - 1] = [...(perSlot[m.slot - 1] ?? []), m];
  // 25 matches on 4 courts need 7 slots; all but the last are full.
  assert.equal(perSlot.length, 7);
  perSlot.slice(0, -1).forEach((s) => assert.equal(s.length, 4));
  for (const s of perSlot) {
    const ids = s.flatMap((m) => [m.home, m.away]);
    assert.equal(new Set(ids).size, ids.length, "no team twice in a slot");
  }
});

test("standings: points, then difference, then head to head", () => {
  const teams = new Map(["a", "b", "c"].map((id, i) => [id, { id, strength: 3 - i }]));
  const m = (home, away, scoreHome, scoreAway) => ({ home, away, sets: [[scoreHome, scoreAway]] });
  const rows = T.standings(
    ["a", "b", "c"],
    [m("a", "b", 21, 15), m("b", "c", 21, 10), m("c", "a", 21, 19)],
    teams,
  );
  // All on 2 points; differences a +4, b +5, c -9.
  assert.deepEqual(
    rows.map((r) => r.teamId),
    ["b", "a", "c"],
  );
});

test("groups get the strongest teams spread out", () => {
  const teams = T.makeTeams(names(32), T.defaultTeamCount(32, 4));
  const groups = T.makeGroups(teams, 2);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].teamIds.length, 4);
  assert.ok(groups[0].teamIds.includes("t1") && groups[1].teamIds.includes("t2"));
});

test("A/B split and the bracket", () => {
  assert.deepEqual(T.splitAB(["1", "2", "3", "4", "5"]), { A: ["1", "2", "3"], B: ["4", "5"] });
  assert.deepEqual(T.bracketPairs(["1", "2", "3", "4"]), [
    ["1", "4"],
    ["2", "3"],
  ]);
});

test("two sets: a set won 1 point, a level set 1/2, ties broken by points", () => {
  const teams = new Map(["a", "b"].map((id, i) => [id, { id, strength: 2 - i }]));
  const m = {
    home: "a",
    away: "b",
    sets: [
      [21, 15],
      [18, 21],
    ],
  };
  assert.deepEqual(T.result(m), { home: 1, away: 1, pointsHome: 39, pointsAway: 36 });
  const rows = T.standings(["a", "b"], [m], teams);
  assert.equal(rows[0].teamId, "a");
  assert.equal(rows[0].points, 1);
  assert.equal(rows[0].drawn, 1);
  assert.equal(T.winner(m), "a");
  const level = {
    home: "a",
    away: "b",
    sets: [
      [10, 10],
      [12, 12],
    ],
  };
  assert.deepEqual(T.result(level), { home: 1, away: 1, pointsHome: 22, pointsAway: 22 });
  assert.equal(T.winner(level), null);
  assert.equal(
    T.played({
      home: "a",
      away: "b",
      sets: [
        [1, 2],
        [null, null],
      ],
    }),
    false,
  );
});
