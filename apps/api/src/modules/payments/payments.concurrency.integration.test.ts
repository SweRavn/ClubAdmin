// SPDX-License-Identifier: AGPL-3.0-only
// Payments at the same time (P3.16 decision 9), with the fake provider:
// payers starting several attempts for one request at once get one pending
// attempt; checks of one attempt at once (the payer, the provider's
// callback, the job) settle it once, with one receipt number and one posting.

import type { PaymentRequest } from "@clubadmin/shared";
import { describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, buildPerson } from "../../testing/builders.ts";
import {
  at,
  DAY,
  detailOf,
  HOUR,
  statuses,
  useConcurrencyTest,
} from "../../testing/concurrency.ts";

const c = useConcurrencyTest();
const YEAR = new Date().getUTCFullYear();

/** Members with open requests for an event's fee; the fake provider and the books on. */
async function openRequests(n: number) {
  const club = await buildClub(c.s);
  await subscribeToFeatures(c.t, [club.id], ["payments", "accounting"]);
  const group = await c.s.groups.createGroup(club.ctx, { name: "P2011", kind: "team" });
  const coach = await buildPerson(c.s);
  const members = [];
  for (let i = 0; i < n; i++) members.push(await buildPerson(c.s));
  const treasurer = await buildPerson(c.s);
  for (const p of [coach, ...members, treasurer]) {
    await c.s.memberships.addMember(club.ctx, p.id);
  }
  await c.s.memberships.addToGroup(club.ctx, group.id, coach.id, "head_coach");
  for (const m of members) await c.s.memberships.addToGroup(club.ctx, group.id, m.id);
  await c.s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  const plugin = await c.api(
    club.manager.id,
    "PUT",
    `/clubs/${club.id}/plugins/dev.clubadmin.fake-payments`,
    { body: { enabled: true }, mfa: true },
  );
  expect(plugin.statusCode, plugin.body).toBe(204);
  const books = await c.api(treasurer.id, "POST", `/clubs/${club.id}/accounting/enable`, {
    body: {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    },
    mfa: true,
  });
  expect(books.statusCode, books.body).toBe(201);
  const event = await c.api(coach.id, "POST", `/clubs/${club.id}/events`, {
    body: {
      title: "Lägret",
      audience: "groups",
      groupIds: [group.id],
      startsAt: at(10 * DAY),
      endsAt: at(10 * DAY + 8 * HOUR),
      registrationClosesAt: at(7 * DAY),
      publish: true,
      priceMinor: 25_000,
    },
  });
  expect(event.statusCode, event.body).toBe(201);
  const eventId = event.json<{ id: string }>().id;
  const requests: { member: (typeof members)[number]; requestId: string }[] = [];
  for (const member of members) {
    const registered = await c.api(
      member.id,
      "PUT",
      `/events/${eventId}/registrations/${member.id}`,
      { body: { answers: {} } },
    );
    expect(registered.statusCode, registered.body).toBe(200);
    const { rows } = await c.t.query<{ id: string }>(
      "admin",
      `SELECT r.id FROM payment_requests r JOIN event_registrations g ON g.id = r.resource_id
        WHERE g.event_id = $1 AND g.person_id = $2`,
      [eventId, member.id],
    );
    requests.push({ member, requestId: rows[0]!.id });
  }
  return { club, requests };
}

async function openRequest() {
  const { club, requests } = await openRequests(1);
  return { club, ...requests[0]! };
}

describe("two payments started for one request", () => {
  it("leaves one pending attempt; the others are refused", async () => {
    const x = await openRequest();
    const start = () =>
      c.api(x.member.id, "POST", `/clubs/${x.club.id}/payment-requests/${x.requestId}/payments`, {
        body: { method: "fake" },
      });
    const results = await Promise.all(Array.from({ length: 5 }, start));
    expect(statuses(results)).toEqual({ 201: 1, 409: 4 });
    expect(results.filter((r) => r.statusCode === 409).map(detailOf)).toEqual(
      Array(4).fill("payment_pending"),
    );
    const { rows } = await c.t.query<{ status: string; n: number }>(
      "admin",
      "SELECT status, count(*)::int AS n FROM payments WHERE request_id = $1 GROUP BY status",
      [x.requestId],
    );
    expect(rows).toEqual([{ status: "pending", n: 1 }]);
  });

  it("settles an attempt checked several times at once once, with one receipt and one posting", async () => {
    const x = await openRequest();
    const started = await c.api(
      x.member.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${x.requestId}/payments`,
      { body: { method: "fake" } },
    );
    expect(started.statusCode, started.body).toBe(201);
    const paymentId = started.json<PaymentRequest>().payment!.id;
    const refresh = () =>
      c.api(x.member.id, "POST", `/clubs/${x.club.id}/payments/${paymentId}/refresh`, {
        body: {},
      });
    const results = await Promise.all(Array.from({ length: 6 }, refresh));
    expect(statuses(results)).toEqual({ 200: 6 });
    expect(results.every((r) => r.json<PaymentRequest>().status === "paid")).toBe(true);
    const { rows } = await c.t.query<{ status: string; receipt_number: number | null }>(
      "admin",
      "SELECT status, receipt_number FROM payments WHERE request_id = $1",
      [x.requestId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "paid" });
    const { rows: vouchers } = await c.t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM accounting_vouchers WHERE club_id = $1 AND source_id = $2",
      [x.club.id, paymentId],
    );
    expect(vouchers[0]!.n).toBe(1);
    const { rows: audited } = await c.t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM audit.events WHERE action = 'payment.paid' AND resource_id = $1",
      [paymentId],
    );
    expect(audited[0]!.n).toBe(1);
  });

  it("numbers receipts and postings of payments settled at once without gaps", async () => {
    const { club, requests } = await openRequests(8);
    const started = await Promise.all(
      requests.map(({ member, requestId }) =>
        c.api(member.id, "POST", `/clubs/${club.id}/payment-requests/${requestId}/payments`, {
          body: { method: "fake" },
        }),
      ),
    );
    expect(statuses(started)).toEqual({ 201: requests.length });
    const paid = await Promise.all(
      started.map((res, i) =>
        c.api(
          requests[i]!.member.id,
          "POST",
          `/clubs/${club.id}/payments/${res.json<PaymentRequest>().payment!.id}/refresh`,
          { body: {} },
        ),
      ),
    );
    expect(statuses(paid)).toEqual({ 200: requests.length });
    const { rows } = await c.t.query<{ receipt_number: number }>(
      "admin",
      "SELECT receipt_number FROM payments WHERE club_id = $1 ORDER BY receipt_number",
      [club.id],
    );
    expect(rows.map((r) => r.receipt_number)).toEqual(requests.map((_, i) => i + 1));
    const { rows: vouchers } = await c.t.query<{ number: number }>(
      "admin",
      `SELECT v.number FROM accounting_vouchers v JOIN accounting_series s ON s.id = v.series_id
        WHERE v.club_id = $1 AND s.code = 'B' ORDER BY v.number`,
      [club.id],
    );
    expect(vouchers.map((v) => v.number)).toEqual(requests.map((_, i) => i + 1));
  });
});
