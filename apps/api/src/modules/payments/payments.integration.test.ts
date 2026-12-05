// SPDX-License-Identifier: AGPL-3.0-only
// Member payments through the HTTP API (P3.6, ADR 0064) with the fake
// provider: a confirmed place on an event with a fee gets a request (a
// parent's place for a child is the parent's to pay), a changed fee
// updates open requests, a removed fee cancels them, a paid request never
// changes; one pending attempt per request; paid with a receipt number and
// a posting in series B; declined attempts; the callback as a hint;
// refunds for the treasurer with a second factor; "My payments"; another
// club's people get 404.

import { createHash } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type {
  ClubPayment,
  ClubPaymentPage,
  EventPayments,
  MyPayments,
  PaymentRequest,
} from "@clubadmin/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  actor,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(
  personId: string | null,
  method: Method,
  url: string,
  options: { body?: unknown; mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: personId
        ? { authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}` }
        : {},
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const YEAR = new Date().getUTCFullYear();

interface Team {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  member: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  treasurer: BuiltPerson;
}

/** A team with a coach, an adult member and a child with a parent; a treasurer; the fake provider on. */
async function team(options: { payments?: boolean } = {}): Promise<Team> {
  const club = await buildClub(s);
  // Payments and the books are plan features when billing is on (CI's billing leg).
  await subscribeToFeatures(t, [club.id], ["payments", "accounting"]);
  const group = await s.groups.createGroup(club.ctx, { name: "P2015", kind: "team" });
  const join = async (fn: "member" | "head_coach") => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return person;
  };
  const coach = await join("head_coach");
  const member = await join("member");
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Maja",
    familyName: parent.familyName,
    birthDate: "2015-04-01",
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group.id, child.id);
  const treasurer = await buildPerson(s);
  await s.memberships.addMember(club.ctx, treasurer.id);
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  if (options.payments !== false) {
    const res = await api(
      club.manager.id,
      "PUT",
      `/clubs/${club.id}/plugins/dev.clubadmin.fake-payments`,
      { body: { enabled: true }, mfa: true },
    );
    expect(res.statusCode, res.body).toBe(204);
  }
  return { club, groupId: group.id, coach, member, parent, child, treasurer };
}

async function createEvent(x: Team, body: Record<string, unknown> = {}): Promise<string> {
  const res = await api(x.coach.id, "POST", `/clubs/${x.club.id}/events`, {
    body: {
      title: "Höstcupen",
      audience: "groups",
      groupIds: [x.groupId],
      startsAt: at(10 * DAY),
      endsAt: at(10 * DAY + 8 * HOUR),
      registrationClosesAt: at(7 * DAY),
      publish: true,
      priceMinor: 15_000,
      ...body,
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}

const register = (personId: string, eventId: string, who: string) =>
  api(personId, "PUT", `/events/${eventId}/registrations/${who}`, { body: { answers: {} } });

async function requestsOf(eventId: string) {
  const { rows } = await t.query<{
    id: string;
    person_id: string;
    payer_person_id: string | null;
    amount_minor: string;
    currency: string;
    status: string;
  }>(
    "admin",
    `SELECT r.id, r.person_id, r.payer_person_id, r.amount_minor, r.currency, r.status
       FROM payment_requests r JOIN event_registrations g ON g.id = r.resource_id
      WHERE g.event_id = $1 ORDER BY r.created_at`,
    [eventId],
  );
  return rows.map((r) => ({ ...r, amount_minor: Number(r.amount_minor) }));
}

async function pay(
  x: Team,
  requestId: string,
  personId: string,
  body: Record<string, unknown> = {},
): Promise<PaymentRequest> {
  const res = await api(
    personId,
    "POST",
    `/clubs/${x.club.id}/payment-requests/${requestId}/payments`,
    { body: { method: "fake", ...body } },
  );
  expect(res.statusCode, res.body).toBe(201);
  return res.json<PaymentRequest>();
}

async function refresh(x: Team, paymentId: string, personId: string): Promise<PaymentRequest> {
  const res = await api(personId, "POST", `/clubs/${x.club.id}/payments/${paymentId}/refresh`, {
    body: {},
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PaymentRequest>();
}

describe("requests from event places", () => {
  it("a confirmed place gets a request the registrant pays; a fee change updates open ones; removal cancels them", async () => {
    const x = await team();
    const eventId = await createEvent(x);
    expect((await register(x.parent.id, eventId, x.child.id)).statusCode).toBe(200);
    expect((await register(x.member.id, eventId, x.member.id)).statusCode).toBe(200);

    let requests = await requestsOf(eventId);
    expect(requests).toHaveLength(2);
    const childRequest = requests.find((r) => r.person_id === x.child.id)!;
    const memberRequest = requests.find((r) => r.person_id === x.member.id)!;
    expect(childRequest).toMatchObject({
      payer_person_id: x.parent.id,
      amount_minor: 15_000,
      currency: "SEK",
      status: "open",
    });
    expect(memberRequest.payer_person_id).toBeNull();

    // The parent sees the fee on the event and may pay it; the member only their own.
    const view = (await api(x.parent.id, "GET", `/events/${eventId}`)).json<{
      mine: { person: { id: string }; fee?: { requestId: string; canPay: boolean } | null }[];
    }>();
    expect(view.mine.find((m) => m.person.id === x.child.id)?.fee).toMatchObject({
      requestId: childRequest.id,
      canPay: true,
    });
    const page = await api(
      x.parent.id,
      "GET",
      `/clubs/${x.club.id}/payment-requests/${childRequest.id}`,
    );
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json<PaymentRequest>()).toMatchObject({
      status: "open",
      payer: { id: x.parent.id },
      canPay: true,
      methods: ["fake"],
    });
    expect(
      (await api(x.member.id, "GET", `/clubs/${x.club.id}/payment-requests/${childRequest.id}`))
        .statusCode,
    ).toBe(404);

    // The member pays; then the fee changes: the paid request stays, the open one follows.
    const started = await pay(x, memberRequest.id, x.member.id);
    await refresh(x, started.payment!.id, x.member.id);
    const patch = await api(x.coach.id, "PATCH", `/events/${eventId}`, {
      body: { priceMinor: 20_000 },
    });
    expect(patch.statusCode, patch.body).toBe(200);
    requests = await requestsOf(eventId);
    expect(requests.find((r) => r.id === childRequest.id)).toMatchObject({
      amount_minor: 20_000,
      status: "open",
    });
    expect(requests.find((r) => r.id === memberRequest.id)).toMatchObject({
      amount_minor: 15_000,
      status: "paid",
    });

    // The organiser sees where each place stands.
    const fees = await api(x.coach.id, "GET", `/clubs/${x.club.id}/events/${eventId}/payments`);
    expect(fees.statusCode, fees.body).toBe(200);
    expect(fees.json<EventPayments>()).toMatchObject({
      priceMinor: 20_000,
      currency: "SEK",
      counts: { paid: 1, open: 1, pending: 0, refunded: 0 },
    });
    expect(
      (await api(x.member.id, "GET", `/clubs/${x.club.id}/events/${eventId}/payments`)).statusCode,
    ).toBe(403);

    // A removed fee cancels the open request, never the paid one.
    expect(
      (await api(x.coach.id, "PATCH", `/events/${eventId}`, { body: { priceMinor: null } }))
        .statusCode,
    ).toBe(200);
    requests = await requestsOf(eventId);
    expect(requests.map((r) => [r.person_id, r.status]).sort()).toEqual(
      [
        [x.child.id, "cancelled"],
        [x.member.id, "paid"],
      ].sort(),
    );

    // Setting it again gives the confirmed place without a live request a new one.
    expect(
      (await api(x.coach.id, "PATCH", `/events/${eventId}`, { body: { priceMinor: 10_000 } }))
        .statusCode,
    ).toBe(200);
    requests = await requestsOf(eventId);
    const fresh = requests.filter((r) => r.person_id === x.child.id && r.status === "open");
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.amount_minor).toBe(10_000);

    // A cancelled place cancels its open request.
    expect(
      (await api(x.parent.id, "DELETE", `/events/${eventId}/registrations/${x.child.id}`))
        .statusCode,
    ).toBeLessThan(300);
    expect((await requestsOf(eventId)).find((r) => r.id === fresh[0]!.id)?.status).toBe(
      "cancelled",
    );
  });

  it("a free event charges nothing", async () => {
    const x = await team();
    const eventId = await createEvent(x, { priceMinor: null });
    expect((await register(x.member.id, eventId, x.member.id)).statusCode).toBe(200);
    expect(await requestsOf(eventId)).toEqual([]);
  });
});

describe("paying", () => {
  it("one attempt at a time; paid with a receipt number and a posting; declined attempts can be retried", async () => {
    const x = await team();
    const base = `/clubs/${x.club.id}/accounting`;
    const books = await api(x.treasurer.id, "POST", `${base}/enable`, {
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

    const eventId = await createEvent(x);
    await register(x.parent.id, eventId, x.child.id);
    await register(x.member.id, eventId, x.member.id);
    const requests = await requestsOf(eventId);
    const childRequest = requests.find((r) => r.person_id === x.child.id)!;
    const memberRequest = requests.find((r) => r.person_id === x.member.id)!;

    // The member's phone ends in 13: the fake provider declines.
    const declined = await pay(x, memberRequest.id, x.member.id, { payerPhone: "070-123 45 13" });
    expect(declined.payment).toMatchObject({ status: "pending" });
    const afterDecline = await refresh(x, declined.payment!.id, x.member.id);
    expect(afterDecline).toMatchObject({
      status: "open",
      canPay: true,
      payment: { status: "declined", errorCode: "fake.declined", receiptNumber: null },
    });

    // The parent starts; a second start while it is pending is a conflict.
    const started = await pay(x, childRequest.id, x.parent.id);
    expect(started).toMatchObject({ canPay: false, payment: { status: "pending" } });
    const twice = await api(
      x.parent.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${childRequest.id}/payments`,
      { body: { method: "fake" } },
    );
    expect([twice.statusCode, detail(twice)]).toEqual([409, "payment_pending"]);
    // A method the club does not offer.
    const swish = await api(
      x.member.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${memberRequest.id}/payments`,
      { body: { method: "swish", payerPhone: "0701234567" } },
    );
    expect(detail(swish)).toBe("payment_method_unavailable");

    // Someone else may not look at the parent's attempt.
    expect(
      (
        await api(
          x.member.id,
          "POST",
          `/clubs/${x.club.id}/payments/${started.payment!.id}/refresh`,
          {
            body: {},
          },
        )
      ).statusCode,
    ).toBe(404);

    // The callback is only a hint: an unknown token changes nothing; the right one asks the provider.
    const unknown = await api(
      null,
      "POST",
      "/payments/callbacks/not-a-token-at-all-0123456789abcdef",
    );
    expect(unknown.statusCode).toBe(204);
    const token = "callback-token-for-the-test-0123456789abcdef";
    await t.query("admin", "UPDATE payments SET callback_token_hash = $2 WHERE id = $1", [
      started.payment!.id,
      createHash("sha256").update(token).digest("hex"),
    ]);
    expect((await api(null, "POST", `/payments/callbacks/${token}`)).statusCode).toBe(204);

    const paid = await api(
      x.parent.id,
      "GET",
      `/clubs/${x.club.id}/payment-requests/${childRequest.id}`,
    );
    expect(paid.json<PaymentRequest>()).toMatchObject({
      status: "paid",
      canPay: false,
      payment: { status: "paid", receiptNumber: 1, amountMinor: 15_000 },
      receipt: {
        number: 1,
        amountMinor: 15_000,
        currency: "SEK",
        vatRateBp: 0,
        vatExempt: true,
        method: "fake",
        paidBy: { id: x.parent.id },
      },
    });
    expect(paid.json<PaymentRequest>().receipt!.providerReference).toMatch(/^FAKE/);

    // The member retries without the declining number: receipt 2.
    const retry = await pay(x, memberRequest.id, x.member.id);
    const memberPaid = await refresh(x, retry.payment!.id, x.member.id);
    expect(memberPaid).toMatchObject({ status: "paid", payment: { receiptNumber: 2 } });

    // Posted in series B: the bank against event fees.
    const list = await api(x.treasurer.id, "GET", `/clubs/${x.club.id}/payments?status=paid`);
    expect(list.statusCode, list.body).toBe(200);
    const items = list.json<ClubPaymentPage>().items;
    expect(items).toHaveLength(2);
    const parentPayment = items.find((p) => p.id === started.payment!.id)!;
    expect(parentPayment).toMatchObject({
      paidBy: { id: x.parent.id },
      person: { id: x.child.id },
    });
    expect(parentPayment.voucherId).not.toBeNull();
    const { rows: lines } = await t.query<{ series: string; amount_minor: string }>(
      "admin",
      `SELECT s.code AS series, l.amount_minor
         FROM accounting_voucher_lines l
         JOIN accounting_vouchers v ON v.id = l.voucher_id
         JOIN accounting_series s ON s.id = v.series_id
        WHERE v.id = $1 ORDER BY l.position`,
      [parentPayment.voucherId],
    );
    expect(lines.map((l) => [l.series, Number(l.amount_minor)])).toEqual([
      ["B", 15_000],
      ["B", -15_000],
    ]);

    // "My payments": the parent's paid request for the child.
    const mine = await api(x.parent.id, "GET", "/me/payments");
    expect(mine.statusCode, mine.body).toBe(200);
    expect(mine.json<MyPayments>().items.map((r) => [r.id, r.status])).toEqual([
      [childRequest.id, "paid"],
    ]);

    // Refunds: the treasurer with a second factor; part, too much, the rest.
    const url = `/clubs/${x.club.id}/payments/${parentPayment.id}/refunds`;
    const noMfa = await api(x.treasurer.id, "POST", url, {
      body: { amountMinor: 5_000, reason: "Injured" },
    });
    expect(noMfa.statusCode).toBe(403);
    expect(
      (
        await api(x.parent.id, "POST", url, {
          body: { amountMinor: 5_000, reason: "x" },
          mfa: true,
        })
      ).statusCode,
    ).toBe(403);
    const part = await api(x.treasurer.id, "POST", url, {
      body: { amountMinor: 5_000, reason: "Injured" },
      mfa: true,
    });
    expect(part.statusCode, part.body).toBe(201);
    expect(part.json<ClubPayment>()).toMatchObject({
      refundedMinor: 5_000,
      refunds: [{ amountMinor: 5_000, status: "refunded", by: { id: x.treasurer.id } }],
    });
    const tooMuch = await api(x.treasurer.id, "POST", url, {
      body: { amountMinor: 10_001, reason: "Injured" },
      mfa: true,
    });
    expect([tooMuch.statusCode, detail(tooMuch)]).toEqual([400, "refund_too_large"]);
    const rest = await api(x.treasurer.id, "POST", url, {
      body: { amountMinor: 10_000, reason: "Injured" },
      mfa: true,
    });
    expect(rest.statusCode, rest.body).toBe(201);
    expect((await requestsOf(eventId)).find((r) => r.id === childRequest.id)?.status).toBe(
      "refunded",
    );
    const { rows: refundVouchers } = await t.query<{ n: string }>(
      "admin",
      "SELECT count(*) AS n FROM accounting_vouchers WHERE source = 'payment_refund' AND club_id = $1",
      [x.club.id],
    );
    expect(Number(refundVouchers[0]!.n)).toBe(2);

    // Audit trail by IDs.
    const { rows: actions } = await t.query<{ action: string }>(
      "admin",
      "SELECT DISTINCT action FROM audit.events WHERE club_id = $1 AND action LIKE 'payment.%'",
      [x.club.id],
    );
    expect(actions.map((a) => a.action).sort()).toEqual(
      expect.arrayContaining([
        "payment.failed",
        "payment.paid",
        "payment.refunded",
        "payment.started",
      ]),
    );
  });

  it("without a payment plugin there is nothing to pay with", async () => {
    const x = await team({ payments: false });
    const eventId = await createEvent(x);
    await register(x.member.id, eventId, x.member.id);
    const [request] = await requestsOf(eventId);
    const page = await api(
      x.member.id,
      "GET",
      `/clubs/${x.club.id}/payment-requests/${request!.id}`,
    );
    expect(page.json<PaymentRequest>().methods).toEqual([]);
    const res = await api(
      x.member.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${request!.id}/payments`,
      { body: { method: "fake" } },
    );
    expect(detail(res)).toBe("payment_method_unavailable");
  });
});

describe("tenant isolation", () => {
  it("another club's treasurer gets 404 for this club's requests and payments", async () => {
    const x = await team();
    const y = await team();
    const eventId = await createEvent(x);
    await register(x.member.id, eventId, x.member.id);
    const [request] = await requestsOf(eventId);
    const started = await pay(x, request!.id, x.member.id);
    for (const [method, url] of [
      ["GET", `/clubs/${x.club.id}/payment-requests/${request!.id}`],
      ["GET", `/clubs/${x.club.id}/payments/${started.payment!.id}`],
      ["GET", `/clubs/${x.club.id}/payments`],
      ["GET", `/clubs/${y.club.id}/payments/${started.payment!.id}`],
    ] as const) {
      expect((await api(y.treasurer.id, method, url, { mfa: true })).statusCode, url).toBe(404);
    }
    expect((await api(y.member.id, "GET", "/me/payments")).json<MyPayments>().items).toEqual([]);
  });
});
