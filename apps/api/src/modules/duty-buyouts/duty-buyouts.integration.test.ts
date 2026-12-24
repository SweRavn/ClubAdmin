// SPDX-License-Identifier: AGPL-3.0-only
// Buying out duties through the API (P3.9, ADR 0050): a parent buys shares
// of the quota or a planned shift at the price shown and pays the request;
// the place on the shift is free; a refund takes it back; a cancelled one
// frees the shares; a planner marks one paid in cash; the money is the
// club's income or the team's cash desk's. Races: more shares than are
// left, and a payment while it is cancelled.

import type { CashDesk, DutyBuyout, DutyBuyoutPage, DutyQuota, MyDuties } from "@laganda/shared";
import { uuidv7 } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { type ApiResponse, detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  buyoutSeason,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  payRequest,
  startPayment,
  THIS_YEAR,
} from "../../testing/money.ts";

const c = useConcurrencyTest();
const PRICE = 30_000;
const failed = (res: ApiResponse) => [res.statusCode, detailOf(res)];
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const buy = (x: MoneyClub, seasonId: string, body: Record<string, unknown>, by = x.parent.id) =>
  c.api(by, "POST", `${x.url}/duty-buyouts`, {
    body: { groupId: x.groupId, seasonId, countsForPersonId: x.child.id, ...body },
  });
const cancel = (x: MoneyClub, id: string, by = x.parent.id) =>
  c.api(by, "POST", `${x.url}/duty-buyouts/${id}/cancellation`);
const mark = (x: MoneyClub, seasonId: string, body: Record<string, unknown>, by = x.coach.id) =>
  c.api(by, "POST", `${x.url}/groups/${x.groupId}/duty-buyouts`, {
    body: { seasonId, countsForPersonId: x.child.id, paidOn: day(-1), ...body },
  });
async function counts(x: MoneyClub, seasonId: string) {
  const res = await c.api(
    x.coach.id,
    "GET",
    `${x.url}/groups/${x.groupId}/duty-quotas?seasonId=${seasonId}`,
  );
  const player = res.json<DutyQuota>().players.find((p) => p.person?.id === x.child.id)!;
  return { planned: player.planned, boughtOut: player.boughtOut };
}
async function status(x: MoneyClub, seasonId: string, id: string) {
  const res = await c.api(
    x.coach.id,
    "GET",
    `${x.url}/groups/${x.groupId}/duty-buyouts?seasonId=${seasonId}`,
  );
  expect(res.statusCode, res.body).toBe(200);
  return res.json<DutyBuyoutPage>().items.find((b) => b.id === id)!.status;
}

describe("buying out shares", () => {
  it("costs what was shown, counts as planned until paid, and is posted; a refund undoes it", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    const mine = (
      await c.api(x.parent.id, "GET", `/me/duties?clubId=${x.club.id}`)
    ).json<MyDuties>();
    expect(mine.quotas[0]!.buyout).toMatchObject({ priceMinor: PRICE, sharesLeft: 3, shifts: [] });
    expect(failed(await buy(x, seasonId, { shares: 2, amountMinor: PRICE }))).toEqual([
      409,
      "duty_buyout_price_changed",
    ]);
    expect(failed(await buy(x, seasonId, { shares: 4, amountMinor: 4 * PRICE }))).toEqual([
      409,
      "duty_buyout_none_left",
    ]);
    // Nobody buys for another family's player.
    const stranger = await buildPerson(c.s);
    expect(
      (await buy(x, seasonId, { shares: 1, amountMinor: PRICE }, stranger.id)).statusCode,
    ).toBeGreaterThanOrEqual(400);
    const body = { shares: 2, amountMinor: 2 * PRICE, idempotencyKey: uuidv7() };
    const made = await buy(x, seasonId, body);
    expect(made.statusCode, made.body).toBe(201);
    const buyout = made.json<DutyBuyout>();
    expect(buyout).toMatchObject({ status: "open", shares: 2, amountMinor: 60_000 });
    // Sent again with its key: the same buy-out and one request.
    expect((await buy(x, seasonId, body)).json<DutyBuyout>().id).toBe(buyout.id);
    expect(await counts(x, seasonId)).toEqual({ planned: 2, boughtOut: 0 });
    const paymentId = await payRequest(c, x, x.parent.id, buyout.paymentRequestId!);
    expect(await counts(x, seasonId)).toEqual({ planned: 0, boughtOut: 2 });
    expect(await accountsOf(c.t, x.club.id, ["duty_buyout"])).toEqual({
      "1930": 60_000,
      "3060": -60_000,
    });
    expect(failed(await cancel(x, buyout.id))).toEqual([409, "duty_buyout_closed"]);
    const refund = await c.api(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refunds`, {
      body: { amountMinor: 60_000, reason: "Fel" },
      mfa: true,
    });
    expect(refund.statusCode, refund.body).toBeLessThan(300);
    await c.api(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refresh`, { body: {} });
    expect(await status(x, seasonId, buyout.id)).toBe("refunded");
    expect(await counts(x, seasonId)).toEqual({ planned: 0, boughtOut: 0 });
    expect(await accountsOf(c.t, x.club.id, ["duty_buyout", "duty_buyout_refund"])).toEqual({});
    expect(await clubAuditOf(c.t, x.club.id)).toEqual(
      expect.arrayContaining(["duty.buyout.requested", "duty.buyout.paid", "duty.buyout.refunded"]),
    );
  });

  it("cancelled by the family it frees the shares; a stranger does not see it", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    const made = await buy(x, seasonId, { shares: 3, amountMinor: 3 * PRICE });
    const { id } = made.json<DutyBuyout>();
    const other = await buildClub(c.s);
    expect((await cancel(x, id, other.manager.id)).statusCode).toBe(404);
    const done = await cancel(x, id);
    expect(done.json<DutyBuyout>().status, done.body).toBe("cancelled");
    expect(await counts(x, seasonId)).toEqual({ planned: 0, boughtOut: 0 });
    expect((await buy(x, seasonId, { shares: 3, amountMinor: 3 * PRICE })).statusCode).toBe(201);
  });

  it("is not offered without a price", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    await c.api(x.coach.id, "PUT", `${x.url}/groups/${x.groupId}/duty-quotas`, {
      body: { seasonId, shiftsPerPlayer: 3, buyoutPriceMinor: null },
    });
    expect(failed(await buy(x, seasonId, { shares: 1, amountMinor: PRICE }))).toEqual([
      409,
      "duty_buyout_unavailable",
    ]);
  });
});

describe("buying out a planned shift", () => {
  it("at the type's price frees the place once paid, not too close to the shift", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    const type = await c.api(x.club.manager.id, "POST", `${x.url}/duty-types`, {
      body: { name: "Kiosk", buyoutDefaultMinor: 45_000, buyoutCapMinor: 50_000 },
    });
    expect(type.statusCode, type.body).toBe(201);
    const assignmentOn = async (offset: number) => {
      const shift = await c.api(x.coach.id, "POST", `${x.url}/groups/${x.groupId}/duty-shifts`, {
        body: {
          dutyTypeId: type.json<{ id: string }>().id,
          startsAt: `${day(offset)}T09:30:00Z`,
          endsAt: `${day(offset)}T12:30:00Z`,
          needed: 1,
        },
      });
      expect(shift.statusCode, shift.body).toBe(201);
      const shiftId = shift.json<{ id: string }>().id;
      const signed = await c.api(x.parent.id, "POST", `${x.url}/duty-shifts/${shiftId}/signups`, {
        body: {},
      });
      expect(signed.statusCode, signed.body).toBe(201);
      return { shiftId, assignmentId: signed.json<{ id: string }>().id };
    };
    const soon = await assignmentOn(3);
    const later = await assignmentOn(20);
    expect(
      failed(await buy(x, seasonId, { assignmentId: soon.assignmentId, amountMinor: 45_000 })),
    ).toEqual([409, "duty_buyout_too_late"]);
    const made = await buy(x, seasonId, { assignmentId: later.assignmentId, amountMinor: 45_000 });
    expect(made.statusCode, made.body).toBe(201);
    expect(
      failed(await buy(x, seasonId, { assignmentId: later.assignmentId, amountMinor: 45_000 })),
    ).toEqual([409, "duty_buyout_open"]);
    // Until it is paid the place is theirs.
    const free = async () => {
      const { rows } = await c.t.query<{ bought_out: boolean }>(
        "admin",
        "SELECT bought_out FROM task_assignments WHERE id = $1",
        [later.assignmentId],
      );
      return rows[0]!.bought_out;
    };
    expect(await free()).toBe(false);
    await payRequest(c, x, x.parent.id, made.json<DutyBuyout>().paymentRequestId!);
    expect(await free()).toBe(true);
    expect(await counts(x, seasonId)).toEqual({ planned: 1, boughtOut: 1 });
  });
});

describe("where the money goes", () => {
  it("a planner marks one paid in cash: the club's till, no request", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    expect(
      (await mark(x, seasonId, { shares: 1, amountMinor: PRICE }, x.parent.id)).statusCode,
    ).toBe(403);
    const made = await mark(x, seasonId, { shares: 1, amountMinor: 25_000 });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json<DutyBuyout>()).toMatchObject({
      status: "paid",
      source: "manual",
      paymentRequestId: null,
    });
    expect(await counts(x, seasonId)).toEqual({ planned: 0, boughtOut: 1 });
    if (day(-1).startsWith(String(THIS_YEAR))) {
      expect(await accountsOf(c.t, x.club.id, ["duty_buyout"])).toEqual({
        "1910": 25_000,
        "3060": -25_000,
      });
    }
  });

  it("the team's cash desk when the quota says so", async () => {
    const x = await moneyClub(c);
    const desk = await c.api(x.treasurer.id, "POST", `${x.url}/cash-desks`, {
      body: {
        groupId: x.groupId,
        holding: "club_account",
        openingBalanceMinor: 0,
        openingDate: `${THIS_YEAR}-01-01`,
      },
      mfa: true,
    });
    expect(desk.statusCode, desk.body).toBe(201);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE, toCashDesk: true });
    const made = await buy(x, seasonId, { shares: 1, amountMinor: PRICE });
    await payRequest(c, x, x.parent.id, made.json<DutyBuyout>().paymentRequestId!);
    const after = await c.api(
      x.keeper.id,
      "GET",
      `${x.url}/cash-desks/${desk.json<CashDesk>().id}`,
    );
    expect(after.json<CashDesk>().balanceMinor).toBe(PRICE);
    expect((await accountsOf(c.t, x.club.id, ["duty_buyout"]))["1930"]).toBe(PRICE);
  });
});

describe("at the same time", () => {
  it("two parents' phones never buy more shares than are left", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE });
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => buy(x, seasonId, { shares: 2, amountMinor: 2 * PRICE })),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode >= 500)).toHaveLength(0);
    expect(await counts(x, seasonId)).toEqual({ planned: 2, boughtOut: 0 });
  });

  it("a payment that arrives while it is cancelled is never lost", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: PRICE, shares: 10 });
    for (let round = 0; round < 6; round++) {
      const made = await buy(x, seasonId, { shares: 1, amountMinor: PRICE });
      const { id, paymentRequestId } = made.json<DutyBuyout>();
      const paymentId = await startPayment(c, x, x.parent.id, paymentRequestId!);
      const results = await Promise.all([
        c.api(x.parent.id, "POST", `${x.url}/payments/${paymentId}/refresh`, { body: {} }),
        cancel(x, id),
      ]);
      expect(results.filter((r) => r.statusCode >= 500)).toHaveLength(0);
      await c.api(x.parent.id, "POST", `${x.url}/payments/${paymentId}/refresh`, { body: {} });
      const { rows } = await c.t.query<{ status: string }>(
        "admin",
        "SELECT status FROM payments WHERE id = $1",
        [paymentId],
      );
      // Money in means bought out; no money, no buy-out.
      expect(await status(x, seasonId, id)).toBe(rows[0]!.status === "paid" ? "paid" : "cancelled");
    }
    const paid = (await counts(x, seasonId)).boughtOut;
    expect((await accountsOf(c.t, x.club.id, ["duty_buyout"]))["1930"] ?? 0).toBe(paid * PRICE);
  });
});
