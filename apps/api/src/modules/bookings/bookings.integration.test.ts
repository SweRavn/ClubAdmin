// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079) through the API: a place's
// setup, what collides, requests confirmed at once or decided, weekly series
// over a daylight-saving change, two approvals of the same time at the same
// moment (one wins, the other is told), who sees who rents, cancelling,
// expiry and reminders, and erasure.

import { isExclusionViolation, sql } from "@laganda/db";
import {
  addDays,
  type BookingCalendar,
  type BookingCheck,
  type BookingPlaceList,
  type BookingRequest,
  type BookingRequestPage,
  type BookingSetup,
  type BookingSetupResult,
  isoWeekday,
  localDate,
  localTime,
  type UpdateBookingSetupInput,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { type ApiResponse, type Method, useConcurrencyTest } from "../../testing/concurrency.ts";
import { auditActionsOf } from "../../testing/core.ts";

const h = useConcurrencyTest();
const ZONE = "Europe/Stockholm";

let club: BuiltClub;
let other: BuiltClub;
let locationId: string;
let teamId: string;
let seniorsId: string;
let coach: BuiltPerson;
let seniorCoach: BuiltPerson;
let renter: BuiltPerson;
let member: BuiltPerson;
let teenager: BuiltPerson;
let treasurer: BuiltPerson;
let setup: BookingSetup;

const api = (personId: string, method: Method, url: string, body?: unknown) =>
  h.api(personId, method, url, body === undefined ? {} : { body });
const outcome = (res: ApiResponse) => [
  res.statusCode,
  res.json<{ detail?: string }>().detail ?? null,
];
const spaceId = (name: string) => setup.spaces.find((s) => s.name === name)!.id;

const today = localDate(new Date(), ZONE);
/** The date of an ISO weekday, `weeks` weeks from this one. */
const weekday = (weeks: number, iso: number) => addDays(today, iso - isoWeekday(today) + weeks * 7);

const SETUP: UpdateBookingSetupInput = {
  active: true,
  unitCount: 6,
  slotMinutes: 30,
  maxDaysAhead: 500,
  minHoursBefore: 0,
  bufferMinutes: 0,
  freeCancelDays: 7,
  directFor: "groups",
  directWeekdays: [1, 2, 3, 4, 5, 6],
  membersMayRent: true,
  spaces: [
    { name: "Hela hallen", units: [1, 2, 3, 4, 5, 6] },
    { name: "Halva A", units: [1, 2, 3] },
    { name: "Halva B", units: [4, 5, 6] },
    { name: "Bana 1", units: [1, 2] },
    { name: "Bana 2", units: [3, 4] },
    { name: "Bana 3", units: [5, 6] },
  ],
  hours: {
    weekly: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, opens: "07:00", closes: "22:00" })),
    dates: [],
  },
};
const setupUrl = () => `/clubs/${club.id}/locations/${locationId}/booking-setup`;
/** The saved setup as input again. */
const again = (): UpdateBookingSetupInput => ({
  ...SETUP,
  spaces: setup.spaces.map(({ id, name, units }) => ({ id, name, units })),
});

interface Ask {
  space?: string;
  date: string;
  startTime?: string;
  endTime?: string;
  repeatUntil?: string;
  skipDates?: string[];
  note?: string;
  purpose?: string;
}
const askBody = ({ space = "Bana 1", ...ask }: Ask) => ({
  spaceId: spaceId(space),
  purpose: "training",
  startTime: "18:00",
  endTime: "19:00",
  ...ask,
});
const askGroup = (person: BuiltPerson, groupId: string, ask: Ask) =>
  api(person.id, "POST", `/groups/${groupId}/booking-requests`, askBody(ask));
const askClub = (person: BuiltPerson, renterKind: "me" | "none", ask: Ask) =>
  api(person.id, "POST", `/clubs/${club.id}/booking-requests`, {
    renter: renterKind,
    ...askBody(ask),
  });
const created = (res: ApiResponse): BookingRequest => {
  expect(res.statusCode, res.body).toBe(201);
  return res.json<BookingRequest>();
};
const decide = (person: BuiltPerson, id: string, decision: string, reason?: string) =>
  api(person.id, "POST", `/booking-requests/${id}/decision`, {
    decision,
    ...(reason ? { reason } : {}),
  });

beforeAll(async () => {
  const { s } = h;
  club = await buildClub(s);
  other = await buildClub(s);
  await subscribeToFeatures(h.t, [club.id, other.id], ["facility_booking"]);
  teamId = (await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" })).id;
  seniorsId = (await s.groups.createGroup(club.ctx, { name: "Herr senior", kind: "team" })).id;
  coach = await buildPerson(s);
  seniorCoach = await buildPerson(s);
  renter = await buildPerson(s, { birthDate: "1985-01-01", familyName: "Hyresgäst" });
  member = await buildPerson(s, { birthDate: "1990-01-01" });
  teenager = await buildPerson(s, { birthDate: addDays(today, -15 * 365) });
  treasurer = await buildPerson(s);
  for (const p of [coach, seniorCoach, renter, member, teenager, treasurer]) {
    await s.memberships.addMember(club.ctx, p.id);
  }
  await s.memberships.addToGroup(club.ctx, teamId, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, seniorsId, seniorCoach.id, "head_coach");
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  locationId = (await s.activities.createLocation(club.ctx, { name: "Hallen" })).id;
});

describe("setting up a place", () => {
  it("starts empty, tells what it affects and saves when confirmed", async () => {
    const empty = await api(club.manager.id, "GET", setupUrl());
    expect(empty.json<BookingSetup>()).toMatchObject({
      placeId: null,
      active: false,
      spaces: [],
      freeCancelDays: 7,
      maxDaysAhead: 400,
    });
    await h.s.activities.createActivity(club.ctx, teamId, {
      kind: "training",
      title: "Träning",
      startsAt: `${weekday(1, 5)}T16:00:00Z`,
      endsAt: `${weekday(1, 5)}T17:00:00Z`,
      locationId,
    });
    const preview = await api(club.manager.id, "PUT", setupUrl(), SETUP);
    expect(preview.json<BookingSetupResult>()).toMatchObject({
      saved: false,
      effects: { activities: 1, spaces: [] },
      setup: { placeId: null },
    });
    const saved = await api(club.manager.id, "PUT", setupUrl(), { ...SETUP, confirm: true });
    expect(saved.statusCode, saved.body).toBe(200);
    ({ setup } = saved.json<BookingSetupResult>());
    expect(setup.spaces.map((x) => x.name)).toEqual(SETUP.spaces.map((x) => x.name));
    expect(setup.hours.weekly).toHaveLength(7);
    expect(await auditActionsOf(h.t, setup.placeId!)).toEqual(["booking_place.enabled"]);
    // The activity does not hold its time: the calendar says so.
    const calendar = await api(
      member.id,
      "GET",
      `/clubs/${club.id}/booking-places/${setup.placeId}/calendar?from=${weekday(1, 5)}&to=${weekday(1, 5)}`,
    );
    expect(calendar.json<BookingCalendar>().unbooked).toEqual([
      expect.objectContaining({ activityId: null, startsAt: `${weekday(1, 5)}T16:00:00.000Z` }),
    ]);
  });

  it("changes names and order freely, and leaves unchanged hours alone", async () => {
    const input = again();
    const [whole, halfA, ...rest] = input.spaces;
    const swapped = [{ ...whole!, name: "Halva A" }, { ...halfA!, name: "Hela hallen" }, ...rest];
    const res = await api(club.manager.id, "PUT", setupUrl(), { ...input, spaces: swapped });
    expect(
      res
        .json<BookingSetupResult>()
        .setup.spaces.map((x) => x.name)
        .slice(0, 2),
    ).toEqual(["Halva A", "Hela hallen"]);
    const { rows } = await h.t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name = 'public.booking_hours' AND club_id = $1`,
      [club.id],
    );
    expect(rows[0]!.n).toBe(7);
    expect((await api(club.manager.id, "PUT", setupUrl(), input)).statusCode).toBe(200);
  });

  it("is only for those who may, in their own club", async () => {
    expect((await api(coach.id, "GET", setupUrl())).statusCode).toBe(403);
    expect((await api(other.manager.id, "GET", setupUrl())).statusCode).toBe(404);
    // Another club's place through one's own club.
    const crossed = await api(
      other.manager.id,
      "GET",
      `/clubs/${other.id}/locations/${locationId}/booking-setup`,
    );
    expect(crossed.statusCode).toBe(404);
  });

  it("keeps a bookable place from being deleted", async () => {
    const lone = (await h.s.activities.createLocation(club.ctx, { name: "Ensam" })).id;
    await api(club.manager.id, "PUT", `/clubs/${club.id}/locations/${lone}/booking-setup`, {
      ...SETUP,
      active: false,
    });
    expect(
      outcome(await api(club.manager.id, "DELETE", `/clubs/${club.id}/locations/${lone}`)),
    ).toEqual([409, "location_in_use"]);
  });
});

describe("asking for a space", () => {
  it("books directly on the place's direct days, and spaces collide when they share a unit", async () => {
    const date = weekday(2, 1);
    const booked = created(await askGroup(coach, teamId, { space: "Halva A", date }));
    expect(booked).toMatchObject({ status: "approved", times: 1, confirmed: 1, canDecide: false });
    expect(booked.takenBy).toEqual({ kind: "group", groupId: teamId, groupName: "F2017" });
    const status = async (space: string) =>
      created(await askGroup(seniorCoach, seniorsId, { space, date })).status;
    // Half A is units 1-3: court 3 is free, court 2 and the whole hall are not.
    expect(await status("Bana 3")).toBe("approved");
    expect(await status("Bana 2")).toBe("requested");
    expect(await status("Hela hallen")).toBe("requested");
  });

  it("checks first: what is in the way, and what is free nearby", async () => {
    const res = await api(seniorCoach.id, "POST", `/clubs/${club.id}/booking-checks`, {
      spaceId: spaceId("Bana 1"),
      date: weekday(2, 1),
      startTime: "18:30",
      endTime: "19:30",
    });
    const check = res.json<BookingCheck>();
    expect(check).toMatchObject({ problem: null, direct: true });
    expect(check.times[0]!.free).toBe(false);
    expect(check.times[0]!.collisions).toEqual([
      expect.objectContaining({
        spaceName: "Halva A",
        takenBy: { kind: "group", groupId: teamId, groupName: "F2017" },
      }),
    ]);
    expect(check.suggestions[0]).toMatchObject({
      spaceName: "Bana 1",
      startTime: "19:00",
      endTime: "20:00",
    });
  });

  it("waits on other days, until someone decides", async () => {
    const waiting = created(await askGroup(coach, teamId, { date: weekday(2, 7) }));
    expect(waiting).toMatchObject({ status: "requested", confirmed: 0, canDecide: false });
    // A coach cannot decide, not even for their own group.
    expect((await decide(coach, waiting.id, "approve")).statusCode).toBe(403);
    const approved = await decide(club.manager, waiting.id, "approve");
    expect(approved.json<BookingRequest>()).toMatchObject({ status: "approved", confirmed: 1 });
    expect(outcome(await decide(club.manager, waiting.id, "decline", "Nej"))).toEqual([
      409,
      "booking_request_decided",
    ]);
    expect((await auditActionsOf(h.t, waiting.id)).sort()).toEqual([
      "booking_request.approved",
      "booking_request.created",
    ]);
  });

  it("follows the place's rules, which do not bind those who decide", async () => {
    const early = { date: weekday(3, 2), startTime: "05:00", endTime: "06:00" };
    expect(outcome(await askGroup(coach, teamId, early))).toEqual([409, "booking_outside_hours"]);
    expect(
      outcome(await askGroup(coach, teamId, { ...early, startTime: "18:10", endTime: "19:00" })),
    ).toEqual([400, "booking_step"]);
    expect(outcome(await askGroup(coach, teamId, { date: addDays(today, 501) }))).toEqual([
      409,
      "booking_horizon",
    ]);
    const past = { date: addDays(today, -1) };
    expect(outcome(await askGroup(coach, teamId, past))).toEqual([409, "booking_past"]);
    expect(outcome(await askClub(club.manager, "none", past))).toEqual([409, "booking_past"]);
    expect(created(await askClub(club.manager, "none", early)).status).toBe("approved");
  });

  it("blocks a time only when it is free, and only for those who decide", async () => {
    const date = weekday(4, 3);
    expect(outcome(await askClub(member, "none", { date }))).toEqual([403, "booking_not_allowed"]);
    created(await askClub(club.manager, "none", { date, purpose: "cleaning" }));
    expect(outcome(await askClub(club.manager, "none", { date, space: "Hela hallen" }))).toEqual([
      409,
      "space_taken",
    ]);
  });

  it("is refused in someone else's group or club", async () => {
    expect((await askGroup(coach, seniorsId, { date: weekday(3, 1) })).statusCode).toBe(403);
    expect((await askGroup(member, teamId, { date: weekday(3, 1) })).statusCode).toBe(403);
    expect((await askGroup(other.manager, teamId, { date: weekday(3, 1) })).statusCode).toBe(404);
    // Another club's space.
    const res = await api(other.manager.id, "POST", `/clubs/${other.id}/booking-requests`, {
      renter: "me",
      ...askBody({ date: weekday(3, 1) }),
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("a weekly series", () => {
  it("keeps its local times over the daylight-saving changes of a year", async () => {
    const from = weekday(5, 4);
    const request = created(
      await askGroup(coach, teamId, {
        space: "Bana 3",
        date: from,
        startTime: "20:00",
        endTime: "21:30",
        repeatUntil: addDays(from, 7 * 51),
      }),
    );
    expect(request).toMatchObject({ status: "approved", times: 52, confirmed: 52 });
    const local = new Set(
      request.bookings.map(
        (b) => `${localTime(new Date(b.startsAt), ZONE)}-${localTime(new Date(b.endsAt), ZONE)}`,
      ),
    );
    expect([...local]).toEqual(["20:00-21:30"]);
    // A year has both changes: the same local time is two different UTC times.
    expect(new Set(request.bookings.map((b) => b.startsAt.slice(11, 16))).size).toBe(2);
  });

  it("approves every time or only the free ones, and says which are missing", async () => {
    const date = weekday(6, 7);
    const until = addDays(date, 7 * 9);
    for (const n of [2, 5]) {
      created(
        await askClub(club.manager, "none", { space: "Halva A", date: addDays(date, 7 * n) }),
      );
    }
    const request = created(
      await askGroup(coach, teamId, { space: "Hela hallen", date, repeatUntil: until }),
    );
    const waiting = (
      await api(club.manager.id, "GET", `/booking-requests/${request.id}`)
    ).json<BookingRequest>();
    expect(waiting.canDecide).toBe(true);
    expect(waiting.bookings.map((b) => b.collisions.length)).toEqual([
      0, 0, 1, 0, 0, 1, 0, 0, 0, 0,
    ]);
    expect(outcome(await decide(club.manager, request.id, "approve"))).toEqual([
      409,
      "space_taken",
    ]);
    const partly = (
      await decide(club.manager, request.id, "approve_free", "Golvet städas")
    ).json<BookingRequest>();
    expect(partly).toMatchObject({ status: "partly_approved", times: 10, confirmed: 8 });
    const mine = (
      await api(coach.id, "GET", `/booking-requests/${request.id}`)
    ).json<BookingRequest>();
    expect(mine.reason).toBe("Golvet städas");
    expect(mine.bookings.flatMap((b, i) => (b.status === "declined" ? [i] : []))).toEqual([2, 5]);
  });
});

describe("two at the same moment", () => {
  it("approving colliding requests: one is booked, the other is told", async () => {
    // Several rounds: whichever comes first differs.
    for (let round = 0; round < 6; round++) {
      const date = weekday(20 + round, 7);
      const a = created(await askGroup(coach, teamId, { space: "Halva A", date }));
      const b = created(await askGroup(seniorCoach, seniorsId, { space: "Bana 2", date }));
      const results = await Promise.all([
        decide(club.manager, a.id, "approve"),
        decide(club.manager, b.id, "approve"),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const lost = results.find((r) => r.statusCode === 409)!;
      expect(lost.json()).toMatchObject({ detail: "space_taken" });
      const { rows } = await h.t.query<{ status: string }>(
        "admin",
        "SELECT status FROM bookings WHERE request_id = ANY ($1::uuid[]) ORDER BY status",
        [[a.id, b.id]],
      );
      expect(rows.map((r) => r.status)).toEqual(["confirmed", "requested"]);
    }
  });

  it("asking for the same free time directly: one is booked, the others wait", async () => {
    const date = weekday(12, 2);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        i % 2
          ? askGroup(coach, teamId, { space: "Bana 1", date })
          : askGroup(seniorCoach, seniorsId, { space: "Hela hallen", date }),
      ),
    );
    expect(results.map((r) => created(r).status).sort()).toEqual([
      "approved",
      ...Array.from({ length: 5 }, () => "requested"),
    ]);
  });

  it("the database refuses the overlap also without the service's lock", async () => {
    const date = weekday(30, 7);
    const a = created(await askGroup(coach, teamId, { space: "Halva A", date }));
    const b = created(await askGroup(seniorCoach, seniorsId, { space: "Bana 1", date }));
    const occupy = (requestId: string) =>
      h.t.db.withTenant(club.ctx, async (tx) => {
        await tx.execute(sql`
          INSERT INTO booking_occupancies (club_id, booking_id, place_id, unit, during)
          SELECT b.club_id, b.id, b.place_id, u, tstzrange(b.starts_at, b.ends_at)
          FROM bookings b JOIN booking_spaces s ON s.id = b.space_id, unnest(s.units) u
          WHERE b.request_id = ${requestId}`);
        // Both have inserted (or wait for the other) before either commits.
        await tx.execute(sql`SELECT pg_sleep(0.2)`);
      });
    const results = await Promise.allSettled([occupy(a.id), occupy(b.id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected")!;
    expect(isExclusionViolation(refused.reason, "booking_occupancies_free")).toBe(true);
    // An approval that meets what is there is an answer, not an error.
    const lost = results[0].status === "rejected" ? a : b;
    expect(outcome(await decide(club.manager, lost.id, "approve"))).toEqual([409, "space_taken"]);
  });

  it("deciding and cancelling the same request: one of them", async () => {
    const request = created(await askGroup(coach, teamId, { date: weekday(31, 7) }));
    const results = await Promise.all([
      decide(club.manager, request.id, "approve"),
      api(coach.id, "POST", `/booking-requests/${request.id}/cancellation`, {}),
    ]);
    // Cancelling after the approval cancels the booking; approving after the cancellation is refused.
    expect(results[1].statusCode).toBe(200);
    expect([200, 409]).toContain(results[0].statusCode);
    const { rows } = await h.t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM booking_occupancies o
       JOIN bookings b ON b.id = o.booking_id WHERE b.request_id = $1`,
      [request.id],
    );
    expect(rows[0]!.n).toBe(0);
  });
});

describe("a member who rents", () => {
  let rental: BookingRequest;
  const date = weekday(8, 6);

  it("always waits for an answer; children do not rent", async () => {
    expect(outcome(await askClub(teenager, "me", { date }))).toEqual([409, "booking_adults_only"]);
    rental = created(
      await askClub(renter, "me", { date, purpose: "party", note: "Barnkalas hos oss" }),
    );
    expect(rental).toMatchObject({ status: "requested", takenBy: { kind: "person" } });
    expect(rental.renter?.id).toBe(renter.id);
    const mine = await api(renter.id, "GET", "/me/booking-requests");
    expect(mine.json<BookingRequestPage>().items.map((r) => r.id)).toEqual([rental.id]);
    expect((await api(member.id, "GET", "/me/booking-requests")).json()).toMatchObject({
      items: [],
    });
  });

  it("is named only to those who decide and who follow the fees", async () => {
    expect((await decide(club.manager, rental.id, "approve")).statusCode).toBe(200);
    const seen = (res: ApiResponse) =>
      res.body.includes("Hyresgäst") || res.body.includes(renter.id);
    const calendarUrl = `/clubs/${club.id}/booking-places/${setup.placeId}/calendar?from=${date}&to=${date}`;
    for (const person of [member, coach, treasurer, club.manager, renter]) {
      const res = await api(person.id, "GET", calendarUrl);
      expect(res.json<BookingCalendar>().items).toEqual([
        expect.objectContaining({
          takenBy: { kind: "person", groupId: null, groupName: null },
          requestId: [treasurer, club.manager, renter].includes(person) ? rental.id : null,
          // Nor what the time is for.
          purpose: [treasurer, club.manager, renter].includes(person) ? "party" : "private",
        }),
      ]);
      expect(seen(res)).toBe(false);
      expect(res.body).not.toContain("Barnkalas");
    }
    const check = await api(member.id, "POST", `/clubs/${club.id}/booking-checks`, {
      ...{ spaceId: spaceId("Hela hallen"), date, startTime: "18:00", endTime: "19:00" },
    });
    expect(check.json<BookingCheck>().times[0]!.free).toBe(false);
    expect(seen(check)).toBe(false);
    for (const person of [member, coach, other.manager]) {
      expect((await api(person.id, "GET", `/booking-requests/${rental.id}`)).statusCode).toBe(404);
    }
    const listed = await api(club.manager.id, "GET", `/clubs/${club.id}/booking-requests?limit=50`);
    expect(seen(listed)).toBe(true);
    expect((await api(member.id, "GET", `/clubs/${club.id}/booking-requests`)).statusCode).toBe(
      403,
    );
  });

  it("with a protected identity is not named to someone who may not see it", async () => {
    const hidden = await buildPerson(h.s, {
      birthDate: "1980-01-01",
      familyName: "Dold",
      protectedIdentity: true,
    });
    await h.s.memberships.addMember(club.ctx, hidden.id);
    const asked = created(await askClub(hidden, "me", { date: weekday(9, 6) }));
    // The treasurer sees who rents, but not someone with a protected identity.
    const seen = await api(treasurer.id, "GET", `/booking-requests/${asked.id}`);
    expect(seen.json<BookingRequest>().renter).toBeNull();
    expect(seen.body).not.toContain("Dold");
  });

  it("is refused where members may not rent", async () => {
    const save = (membersMayRent: boolean) =>
      api(club.manager.id, "PUT", setupUrl(), { ...again(), membersMayRent, confirm: true });
    expect((await save(false)).statusCode).toBe(200);
    expect(outcome(await askClub(renter, "me", { date: weekday(9, 5) }))).toEqual([
      409,
      "booking_rent_off",
    ]);
    expect((await save(true)).statusCode).toBe(200);
  });

  it("has the place's free time around it", async () => {
    const save = (bufferMinutes: number) =>
      api(club.manager.id, "PUT", setupUrl(), { ...again(), bufferMinutes, confirm: true });
    expect((await save(30)).statusCode).toBe(200);
    const day = weekday(10, 6);
    const asked = created(await askClub(renter, "me", { date: day }));
    expect((await decide(club.manager, asked.id, "approve")).statusCode).toBe(200);
    const next = (startTime: string, endTime: string) =>
      askGroup(coach, teamId, { date: day, startTime, endTime });
    expect(created(await next("19:00", "20:00")).status).toBe("requested");
    expect(created(await next("19:30", "20:30")).status).toBe("approved");
    // Its own buffer reaches what is booked next to it, too.
    expect(created(await next("14:00", "15:00")).status).toBe("approved");
    const close = created(
      await askClub(renter, "me", { date: day, startTime: "15:00", endTime: "16:00" }),
    );
    expect(outcome(await decide(club.manager, close.id, "approve"))).toEqual([409, "space_taken"]);
    expect((await save(0)).statusCode).toBe(200);
  });
});

describe("cancelling", () => {
  it("gives the time back, is late inside the free days, and tells the renter only when others do it", async () => {
    const soon = addDays(today, 2);
    const soonRequest = created(
      await askClub(renter, "me", {
        space: "Bana 2",
        date: soon,
        startTime: "12:00",
        endTime: "13:00",
      }),
    );
    await decide(club.manager, soonRequest.id, "approve");
    const [booking] = soonRequest.bookings;
    expect(
      (await api(member.id, "POST", `/bookings/${booking!.id}/cancellation`, {})).statusCode,
    ).toBe(404);
    const res = await api(renter.id, "POST", `/bookings/${booking!.id}/cancellation`, {});
    expect(res.json<BookingRequest>()).toMatchObject({ status: "cancelled", canCancel: false });
    const { rows } = await h.t.query<{ cancelled_late: boolean }>(
      "admin",
      "SELECT cancelled_late FROM bookings WHERE id = $1",
      [booking!.id],
    );
    expect(rows).toEqual([{ cancelled_late: true }]);
    expect(await auditActionsOf(h.t, booking!.id)).toEqual(["booking.cancelled_late"]);
    expect(
      outcome(await api(renter.id, "POST", `/bookings/${booking!.id}/cancellation`, {})),
    ).toEqual([409, "booking_ended"]);

    const date = weekday(15, 1);
    const series = created(await askGroup(coach, teamId, { date, repeatUntil: addDays(date, 14) }));
    const one = await api(
      club.manager.id,
      "POST",
      `/bookings/${series.bookings[0]!.id}/cancellation`,
      {},
    );
    expect(one.json<BookingRequest>()).toMatchObject({ status: "approved", confirmed: 2 });
    expect(created(await askGroup(seniorCoach, seniorsId, { date })).status).toBe("approved");
    const all = await api(coach.id, "POST", `/booking-requests/${series.id}/cancellation`, {});
    expect(all.json<BookingRequest>()).toMatchObject({ status: "cancelled", confirmed: 0 });
    const events = await h.t.query<{ request: string; n: number }>(
      "admin",
      `SELECT payload ->> 'requestId' AS request, jsonb_array_length(payload -> 'bookingIds') AS n
       FROM outbox.events WHERE type = 'booking.cancelled' AND payload ->> 'requestId' = ANY ($1)`,
      [[series.id, soonRequest.id]],
    );
    // Only the manager's cancellation, not the renters' own.
    expect(events.rows).toEqual([{ request: series.id, n: 1 }]);
  });
});

describe("a setup in use", () => {
  it("keeps the units of a space with coming times, and archives a space only when confirmed", async () => {
    const units = again();
    units.spaces = units.spaces.map((x) => (x.name === "Halva A" ? { ...x, units: [1, 2] } : x));
    expect(outcome(await api(club.manager.id, "PUT", setupUrl(), units))).toEqual([
      409,
      "booking_space_in_use",
    ]);
    const without = again();
    without.spaces = without.spaces.filter((x) => x.name !== "Halva A");
    const preview = await api(club.manager.id, "PUT", setupUrl(), without);
    expect(preview.json<BookingSetupResult>()).toMatchObject({
      saved: false,
      effects: { spaces: [{ name: "Halva A" }] },
    });
    const off = await api(club.manager.id, "PUT", setupUrl(), { ...again(), active: false });
    expect(off.json<BookingSetupResult>().saved).toBe(false);
  });
});

describe("the job", () => {
  it("reminds after three days and the day before, once each, and expires at the first time", async () => {
    const asked = created(await askGroup(coach, teamId, { date: weekday(16, 7) }));
    const set = (columns: string) =>
      h.t.query("admin", `UPDATE booking_requests SET ${columns} WHERE id = $1`, [asked.id]);
    const run = async () => {
      const due = (await h.s.bookings.dueRequests(500)).filter((d) => d.id === asked.id);
      for (const d of due) await h.s.bookings.handleDue(d.clubId, d.id);
      return due.length;
    };
    const reminders = async () =>
      (
        await h.t.query<{ kind: string }>(
          "admin",
          `SELECT payload ->> 'reminder' AS kind FROM outbox.events
           WHERE type = 'booking_request.waiting' AND payload ->> 'requestId' = $1 ORDER BY id`,
          [asked.id],
        )
      ).rows.map((r) => r.kind);
    expect(await run()).toBe(0);
    await set("created_at = now() - interval '4 days'");
    expect([await run(), await run()]).toEqual([1, 0]);
    expect(await reminders()).toEqual(["waiting"]);
    await set("first_starts_at = now() + interval '20 hours'");
    expect([await run(), await run()]).toEqual([1, 0]);
    expect(await reminders()).toEqual(["waiting", "soon"]);
    await set("first_starts_at = now() - interval '1 minute'");
    expect(outcome(await decide(club.manager, asked.id, "approve"))).toEqual([409, "booking_past"]);
    expect([await run(), await run()]).toEqual([1, 0]);
    const expired = await api(coach.id, "GET", `/booking-requests/${asked.id}`);
    expect(expired.json<BookingRequest>()).toMatchObject({
      status: "expired",
      bookings: [{ status: "declined" }],
    });
  });
});

describe("lists", () => {
  it("page by the last ID, filter on status and count what waits", async () => {
    const url = `/clubs/${club.id}/booking-requests`;
    const first = (
      await api(club.manager.id, "GET", `${url}?limit=2&status=requested`)
    ).json<BookingRequestPage>();
    expect(first.items).toHaveLength(2);
    expect(first.items.every((r) => r.status === "requested")).toBe(true);
    const next = (
      await api(
        club.manager.id,
        "GET",
        `${url}?limit=2&status=requested&cursor=${first.nextCursor}`,
      )
    ).json<BookingRequestPage>();
    expect(next.items[0]!.id < first.items[1]!.id).toBe(true);
    const group = await api(coach.id, "GET", `/groups/${teamId}/booking-requests?limit=50`);
    expect(new Set(group.json<BookingRequestPage>().items.map((r) => r.takenBy.groupId))).toEqual(
      new Set([teamId]),
    );
    const places = async (person: BuiltPerson) =>
      (await api(person.id, "GET", `/clubs/${club.id}/booking-places`)).json<BookingPlaceList>();
    const forManager = await places(club.manager);
    expect(forManager).toMatchObject({ canManage: true, canDecide: true, canRead: true });
    expect(forManager.waiting).toBeGreaterThan(0);
    expect(forManager.groups.map((g) => g.name)).toEqual(["F2017", "Herr senior"]);
    expect((await places(coach)).groups).toEqual([{ id: teamId, name: "F2017" }]);
    expect((await places(member)).groups).toEqual([]);
    expect(await places(member)).toMatchObject({
      canManage: false,
      canDecide: false,
      canRead: false,
      waiting: null,
      items: [{ name: "Hallen" }],
    });
  });

  it("show a calendar of at most 31 days", async () => {
    const url = `/clubs/${club.id}/booking-places/${setup.placeId}/calendar`;
    const range = (days: number) => `${url}?from=${today}&to=${addDays(today, days)}`;
    expect((await api(member.id, "GET", range(30))).json<BookingCalendar>().days).toHaveLength(31);
    expect((await api(member.id, "GET", range(31))).statusCode).toBe(400);
    expect(
      (
        await api(
          member.id,
          "GET",
          `/clubs/${club.id}/booking-places/${uuidv7()}/calendar?from=${today}&to=${today}`,
        )
      ).statusCode,
    ).toBe(404);
  });
});

describe("erasure", () => {
  it("clears what was written on a person's requests, in the history too", async () => {
    const asked = created(
      await askClub(renter, "me", { date: weekday(17, 6), note: "Hemlig anteckning" }),
    );
    await decide(club.manager, asked.id, "decline", "Hemligt skäl");
    await h.t.query("admin", "SELECT privacy.erase_person($1, 'test')", [renter.id]);
    const { rows } = await h.t.query<{ found: number }>(
      "admin",
      `SELECT (SELECT count(*) FROM booking_requests WHERE id = $1 AND (note IS NOT NULL OR reason IS NOT NULL))::int
        + (SELECT count(*) FROM history.record_changes WHERE record_id = $1
           AND (old_values::text || new_values::text) LIKE '%Hemlig%')::int AS found`,
      [asked.id],
    );
    expect(rows).toEqual([{ found: 0 }]);
  });
});
