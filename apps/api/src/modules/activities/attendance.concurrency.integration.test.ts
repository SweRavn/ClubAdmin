// SPDX-License-Identifier: AGPL-3.0-only
// Answers to one activity at the same time (P3.16 decision 9): a whole team
// answers at once, and each person changes their mind several times in
// parallel. One answer per person, counts that add up, no failed request.

import { describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { at, DAY, HOUR, statuses, useConcurrencyTest } from "../../testing/concurrency.ts";

const c = useConcurrencyTest();

describe("many answers to one activity", () => {
  it("keeps one answer per person and counts that add up", async () => {
    const club = await buildClub(c.s);
    const group = await c.s.groups.createGroup(club.ctx, { name: "P2012", kind: "team" });
    const coach = await buildPerson(c.s);
    await c.s.memberships.addMember(club.ctx, coach.id);
    await c.s.memberships.addToGroup(club.ctx, group.id, coach.id, "head_coach");
    const players: string[] = [];
    for (let i = 0; i < 24; i++) {
      const p = await buildPerson(c.s);
      await c.s.memberships.addMember(club.ctx, p.id);
      await c.s.memberships.addToGroup(club.ctx, group.id, p.id);
      players.push(p.id);
    }
    const created = await c.api(coach.id, "POST", `/groups/${group.id}/activities`, {
      body: {
        kind: "training",
        title: "Träning",
        startsAt: at(3 * DAY),
        endsAt: at(3 * DAY + 2 * HOUR),
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json<{ id: string }>().id;
    const url = (personId: string) => `/activities/${id}/responses/${personId}`;

    // Everyone at once, each with three changes of mind in flight, a note,
    // a withdrawal, and the coach answering for some of them as well.
    const requests = players.flatMap((p, i) => [
      c.api(p, "PUT", url(p), { body: { status: "attending" } }),
      c.api(p, "PUT", url(p), { body: { status: "not_attending", note: "Sjuk" } }),
      c.api(p, "PUT", url(p), { body: { status: i % 2 === 0 ? "attending" : "not_attending" } }),
      ...(i % 3 === 0 ? [c.api(p, "DELETE", url(p))] : []),
      ...(i % 4 === 0 ? [c.api(coach.id, "PUT", url(p), { body: { status: "attending" } })] : []),
    ]);
    const responses = await Promise.all(requests);
    expect(Object.keys(statuses(responses)).filter((code) => !code.startsWith("2"))).toEqual([]);

    const { rows } = await c.t.query<{ person_id: string; n: number }>(
      "admin",
      `SELECT person_id, count(*)::int AS n FROM activity_responses
        WHERE activity_id = $1 GROUP BY person_id`,
      [id],
    );
    expect(rows.every((r) => r.n === 1)).toBe(true);
    // Everyone who did not withdraw last has an answer; the counts add up.
    const summary = await c.api(coach.id, "GET", `/activities/${id}/responses/summary`);
    const counts = summary.json<{
      counts: { attending: number; notAttending: number; notAnswered: number; roster: number };
    }>().counts;
    expect(counts.roster).toBe(players.length);
    expect(counts.attending + counts.notAttending).toBe(rows.length);
    expect(counts.attending + counts.notAttending + counts.notAnswered).toBe(players.length);
    // Every answer that changed something was audited: never more answers than audit events.
    const { rows: audited } = await c.t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM audit.events
        WHERE club_id = $1 AND resource_type = 'activity_response'`,
      [club.id],
    );
    expect(audited[0]!.n).toBeGreaterThanOrEqual(rows.length);
  });
});
