// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15) in the worker: who is told about a request, what
// the notice says (place and time, never a name), and how long requests and
// private rentals are kept.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { deleteOldBookings } from "./bookings.ts";

let t: TestDatabase;
const ids = {
  club: uuidv7(),
  group: uuidv7(),
  manager: uuidv7(),
  leader: uuidv7(),
  renter: uuidv7(),
  location: uuidv7(),
  place: uuidv7(),
  space: uuidv7(),
};
const admin = async <T extends Record<string, unknown>>(statement: string, params: unknown[]) =>
  (await t.query<T>("admin", statement, params)).rows;

beforeAll(async () => {
  t = await createTestDatabase();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO people (id, given_name, family_name, birth_date) VALUES
        ($1, 'Mats', 'Berg', '1980-01-01'), ($2, 'Erik', 'Ek', '1985-01-01'),
        ($3, 'Hemlig', 'Hyresgäst', '1990-01-01')`,
      [ids.manager, ids.leader, ids.renter],
    );
    for (const person of [ids.manager, ids.leader, ids.renter]) {
      await c.query(
        "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
        [person, `p-${person.slice(-12)}@example.test`],
      );
    }
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Hall IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [ids.club, `hall-${ids.club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [ids.club, ids.manager],
    );
    await c.query("INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'P12', 'team')", [
      ids.group,
      ids.club,
    ]);
    await c.query("INSERT INTO locations (id, club_id, name) VALUES ($1, $2, 'Hallen')", [
      ids.location,
      ids.club,
    ]);
    await c.query(
      "INSERT INTO booking_places (id, club_id, location_id, unit_count) VALUES ($1, $2, $3, 1)",
      [ids.place, ids.club, ids.location],
    );
    await c.query(
      `INSERT INTO booking_spaces (id, club_id, place_id, name, units)
       VALUES ($1, $2, $3, 'Plan A', '{1}')`,
      [ids.space, ids.club, ids.place],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await admin("DELETE FROM booking_requests", []);
  await admin("DELETE FROM notifications", []);
});

/** A request with one time, `months` from now. */
async function request(options: {
  renter: "group" | "person";
  by: string;
  status: string;
  months: number;
  decided?: boolean;
}): Promise<{ id: string; booking: string }> {
  const [id, booking] = [uuidv7(), uuidv7()];
  const { renter, status, months } = options;
  await admin(
    `INSERT INTO booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
       renter_person_id, purpose, note, status, requested_by_person_id, decided_at,
       first_starts_at, last_ends_at)
     SELECT $1, $2, $3, $4, $5, $6, $7, 'party', 'Ring Hemlig', $8, $9, $10, at,
       at + interval '1 hour' FROM (SELECT now() + make_interval(months => $11) AS at) x`,
    [
      id,
      ids.club,
      ids.place,
      ids.space,
      renter,
      renter === "group" ? ids.group : null,
      renter === "person" ? ids.renter : null,
      status,
      options.by,
      options.decided ? new Date() : null,
      months,
    ],
  );
  await admin(
    `INSERT INTO bookings (id, club_id, request_id, place_id, space_id, starts_at, ends_at, status)
     SELECT $1, club_id, id, place_id, space_id, first_starts_at, last_ends_at, $3
     FROM booking_requests WHERE id = $2`,
    [booking, id, status === "approved" ? "confirmed" : status === "expired" ? "declined" : status],
  );
  return { id, booking };
}

async function tell(type: Parameters<typeof outbox.publish>[1], payload: object) {
  const handler = notificationsHandler({
    channels: { email: true, push: true },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  const event = await t.db.withSystem("test", { clubId: ids.club }, (tx) =>
    outbox.publish(tx, type, { clubId: ids.club, ...payload }),
  );
  await outbox.dispatch(t.db, event, [handler]);
}
const notices = () =>
  admin<{ who: string; type: string; category: string; params: Record<string, unknown> }>(
    `SELECT recipient_person_id AS who, type, category, params FROM notifications ORDER BY type, id`,
    [],
  );

describe("notices", () => {
  it("tell those who decide of a request and a reminder, with place and time only", async () => {
    const { id } = await request({
      renter: "person",
      by: ids.renter,
      status: "requested",
      months: 1,
    });
    await tell("booking_request.created", { requestId: id });
    await tell("booking_request.waiting", { requestId: id, reminder: "waiting" });
    const told = await notices();
    expect(told.map((n) => [n.who, n.type, n.category])).toEqual([
      [ids.manager, "booking.requested", "club_admin"],
      [ids.manager, "booking.waiting", "club_admin"],
    ]);
    expect(told[0]!.params).toMatchObject({ place: "Hallen · Plan A", total: 1 });
    expect(JSON.stringify(told)).not.toContain("Hemlig");
  });

  it("do not tell someone who decides of their own request, nor of one that is answered", async () => {
    const own = await request({
      renter: "group",
      by: ids.manager,
      status: "requested",
      months: 1,
    });
    const answered = await request({
      renter: "group",
      by: ids.leader,
      status: "approved",
      months: 2,
    });
    await tell("booking_request.created", { requestId: own.id });
    await tell("booking_request.created", { requestId: answered.id });
    expect(await notices()).toEqual([]);
  });

  it("give the answer to whoever asked for the group, or to the person renting", async () => {
    const group = await request({
      renter: "group",
      by: ids.leader,
      status: "approved",
      months: 1,
    });
    const rental = await request({
      renter: "person",
      by: ids.renter,
      status: "approved",
      months: 2,
    });
    await tell("booking_request.answered", { requestId: group.id });
    await tell("booking_request.answered", { requestId: rental.id });
    await tell("booking.cancelled", { requestId: rental.id, bookingIds: [rental.booking] });
    const told = await notices();
    expect(told.map((n) => [n.who, n.type, n.category])).toEqual([
      [ids.leader, "booking.answered", "leader"],
      [ids.renter, "rental.answered", "account"],
      [ids.renter, "rental.cancelled", "account"],
    ]);
    expect(told[0]!.params).toMatchObject({ status: "approved", count: 1, total: 1 });
  });
});

describe("bookings:retention", () => {
  it("keeps groups' bookings, rentals for 24 months and what came to nothing for 12", async () => {
    const group = { renter: "group", by: ids.leader } as const;
    const person = { renter: "person", by: ids.renter } as const;
    const kept = [
      await request({ ...group, status: "approved", months: -40 }),
      await request({ ...group, status: "expired", months: -11 }),
      // Cancelled after it was booked: the hall's history.
      await request({ ...group, status: "cancelled", months: -13, decided: true }),
      await request({ ...person, status: "approved", months: -23 }),
    ];
    const gone = [
      await request({ ...group, status: "expired", months: -13 }),
      await request({ ...group, status: "declined", months: -13, decided: true }),
      await request({ ...group, status: "cancelled", months: -13 }),
      await request({ ...person, status: "declined", months: -13, decided: true }),
      await request({ ...person, status: "approved", months: -25 }),
    ];
    expect(await deleteOldBookings(t.db)).toEqual({ requests: 4, rentals: 1 });
    const left = await admin<{ id: string }>("SELECT id FROM booking_requests", []);
    expect(left.map((r) => r.id).sort()).toEqual(kept.map((r) => r.id).sort());
    const times = await admin<{ id: string }>(
      "SELECT id FROM bookings WHERE request_id = ANY ($1::uuid[])",
      [gone.map((r) => r.id)],
    );
    expect(times).toEqual([]);
  });
});
