// SPDX-License-Identifier: AGPL-3.0-only
// Sign-ups at the same time (P3.16 decision 9): the last place taken by two
// at once, one person signing up twice at once, an offer accepted twice and
// places freed while others sign up. Never more places than the capacity, a
// waiting list in order, one open registration per person.

import { describe, expect, it } from "vitest";

import { buildClub, buildPerson, type BuiltClub } from "../../testing/builders.ts";
import {
  at,
  DAY,
  detailOf,
  HOUR,
  statuses,
  useConcurrencyTest,
} from "../../testing/concurrency.ts";

const c = useConcurrencyTest();

interface Team {
  club: BuiltClub;
  groupId: string;
  coachId: string;
  players: string[];
}

async function team(n: number): Promise<Team> {
  const club = await buildClub(c.s);
  const group = await c.s.groups.createGroup(club.ctx, { name: "F2013", kind: "team" });
  const coach = await buildPerson(c.s);
  await c.s.memberships.addMember(club.ctx, coach.id);
  await c.s.memberships.addToGroup(club.ctx, group.id, coach.id, "head_coach");
  const players: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = await buildPerson(c.s);
    await c.s.memberships.addMember(club.ctx, p.id);
    await c.s.memberships.addToGroup(club.ctx, group.id, p.id);
    players.push(p.id);
  }
  return { club, groupId: group.id, coachId: coach.id, players };
}

async function createEvent(x: Team, body: Record<string, unknown>): Promise<string> {
  const res = await c.api(x.coachId, "POST", `/clubs/${x.club.id}/events`, {
    body: {
      title: "Cupen",
      audience: "groups",
      groupIds: [x.groupId],
      startsAt: at(10 * DAY),
      endsAt: at(10 * DAY + 8 * HOUR),
      registrationClosesAt: at(7 * DAY),
      publish: true,
      ...body,
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}

const register = (personId: string, eventId: string) =>
  c.api(personId, "PUT", `/events/${eventId}/registrations/${personId}`, {
    body: { answers: {} },
  });

/** The registrations' statuses by count, and the invariants that must always hold. */
async function check(eventId: string, capacity: number) {
  const { rows } = await c.t.query<{ person_id: string; status: string; queued_at: Date }>(
    "admin",
    `SELECT person_id, status, queued_at FROM event_registrations
      WHERE event_id = $1 ORDER BY queued_at, id`,
    [eventId],
  );
  const open = rows.filter((r) => ["confirmed", "offered", "waitlisted"].includes(r.status));
  // One open registration per person.
  expect(new Set(open.map((r) => r.person_id)).size).toBe(open.length);
  const taken = open.filter((r) => r.status !== "waitlisted").length;
  // Never overbooked.
  expect(taken).toBeLessThanOrEqual(capacity);
  // Nobody waits while a place is free.
  if (open.some((r) => r.status === "waitlisted")) expect(taken).toBe(capacity);
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  return {
    confirmed: count("confirmed"),
    offered: count("offered"),
    waitlisted: count("waitlisted"),
    rows,
  };
}

describe("the last place", () => {
  it("goes to one of two signing up at once, the other waits (twenty rounds)", async () => {
    const x = await team(40);
    for (let round = 0; round < 20; round++) {
      const eventId = await createEvent(x, { capacity: 1, waitlistMode: "auto" });
      const [a, b] = [x.players[2 * round]!, x.players[2 * round + 1]!];
      const results = await Promise.all([register(a, eventId), register(b, eventId)]);
      expect(statuses(results)).toEqual({ 200: 2 });
      expect(await check(eventId, 1)).toMatchObject({ confirmed: 1, waitlisted: 1 });
    }
  });

  it("is refused to one of them without a waiting list", async () => {
    const x = await team(2);
    const eventId = await createEvent(x, { capacity: 1, waitlistMode: "none" });
    const results = await Promise.all(x.players.map((p) => register(p, eventId)));
    expect(statuses(results)).toEqual({ 200: 1, 409: 1 });
    expect(detailOf(results.find((r) => r.statusCode === 409)!)).toBe("event_full");
    expect(await check(eventId, 1)).toMatchObject({ confirmed: 1, waitlisted: 0 });
  });

  it("registers a person signing up twice at once only once", async () => {
    const x = await team(1);
    const eventId = await createEvent(x, { capacity: 5, waitlistMode: "auto" });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => register(x.players[0]!, eventId)),
    );
    expect(statuses(results)).toEqual({ 200: 6 });
    const { rows } = await check(eventId, 5);
    expect(rows).toHaveLength(1);
  });
});

describe("offers and freed places", () => {
  it("accepts an offer accepted twice at once only once", async () => {
    const x = await team(2);
    const eventId = await createEvent(x, { capacity: 1, waitlistMode: "offer" });
    const [first, second] = x.players as [string, string];
    expect((await register(first, eventId)).statusCode).toBe(200);
    expect((await register(second, eventId)).statusCode).toBe(200);
    // The first cancels: the second is offered the place.
    expect(
      (await c.api(first, "DELETE", `/events/${eventId}/registrations/${first}`)).statusCode,
    ).toBe(200);
    expect(await check(eventId, 1)).toMatchObject({ offered: 1 });
    const accept = () =>
      c.api(second, "POST", `/events/${eventId}/registrations/${second}/accept`, { body: {} });
    const results = await Promise.all([accept(), accept(), accept()]);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode !== 200).map(detailOf)).toEqual([
      "no_offer",
      "no_offer",
    ]);
    expect(await check(eventId, 1)).toMatchObject({ confirmed: 1, offered: 0 });
    const { rows } = await c.t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM audit.events
        WHERE action = 'event.registration.accepted' AND club_id = $1`,
      [x.club.id],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("moves the queue up in order while places are freed and taken at once", async () => {
    const x = await team(30);
    const capacity = 10;
    const eventId = await createEvent(x, { capacity, waitlistMode: "auto" });
    const [early, late] = [x.players.slice(0, 20), x.players.slice(20)];
    for (const p of early) expect((await register(p, eventId)).statusCode).toBe(200);
    // Half of the confirmed cancel while ten more sign up.
    const results = await Promise.all([
      ...early.slice(0, 5).map((p) => c.api(p, "DELETE", `/events/${eventId}/registrations/${p}`)),
      ...late.map((p) => register(p, eventId)),
    ]);
    expect(statuses(results)).toEqual({ 200: 15 });
    const after = await check(eventId, capacity);
    expect(after).toMatchObject({ confirmed: capacity, waitlisted: 15 });
    // The ones who waited longest got the freed places: the first ten still
    // waiting before (early 10–14) are confirmed now.
    const confirmed = new Set(
      after.rows.filter((r) => r.status === "confirmed").map((r) => r.person_id),
    );
    for (const p of early.slice(5, 15)) expect(confirmed.has(p)).toBe(true);
  });
});
