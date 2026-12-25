// SPDX-License-Identifier: AGPL-3.0-only
// Paid claims and duties bought out in a budget's outcome (P3.9, ADR 0076
// decision 7), each amount once: a claim charged to the team's cash desk is
// the desk's cost and another claim is a claim; a buy-out to the desk is the
// desk's deposit and another is a buy-out, less a refund (also of a part) in
// the month it was made. Without books from the modules, with books from the
// vouchers, to the same sums.

import type { Budget, BudgetFollowUp, CashDesk, DutyBuyout } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { type ApiResponse, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  approve,
  buyoutSeason,
  claimPurchase,
  type MoneyClub,
  moneyClub,
  payRequest,
  THIS_YEAR,
} from "../../testing/money.ts";
import { BudgetOutcomes } from "../budget-outcomes/index.ts";

const c = useConcurrencyTest();
const ok = <T>(res: ApiResponse): T => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body ? res.json<T>() : undefined) as T;
};
/** The club's day (Sweden's), as the API counts it. */
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
/** The first of the month `offset` months from now. */
const month = (offset: number) => {
  const [year, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 1 + offset, 1)).toISOString().slice(0, 10);
};

async function addDesk(x: MoneyClub): Promise<string> {
  return ok<CashDesk>(
    await c.api(x.treasurer.id, "POST", `${x.url}/cash-desks`, {
      body: {
        groupId: x.groupId,
        holding: "club_account",
        openingBalanceMinor: 0,
        openingDate: `${THIS_YEAR}-01-01`,
      },
      mfa: true,
    }),
  ).id;
}

/** Of 100, 200 and 300: the first charged to the desk, the last the club's own. */
async function payClaims(x: MoneyClub): Promise<void> {
  for (const [amountMinor, chargeCashDesk, group] of [
    [10_000, true, true],
    [20_000, false, true],
    [30_000, false, false],
  ] as const) {
    const id = await claimPurchase(c, x, x.coach.id, { amountMinor, group });
    await approve(c, x, id, x.treasurer.id, { chargeCashDesk });
    ok(
      await c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${id}/paid`, {
        body: { paidOn: today, note: "Betalt" },
        mfa: true,
      }),
    );
  }
}

async function terms(x: MoneyClub, seasonId: string, toCashDesk: boolean): Promise<void> {
  ok(
    await c.api(x.coach.id, "PUT", `${x.url}/groups/${x.groupId}/duty-quotas`, {
      body: {
        seasonId,
        shiftsPerPlayer: 9,
        buyoutPriceMinor: 5_000,
        buyoutUntilDays: 7,
        buyoutToCashDesk: toCashDesk,
      },
    }),
  );
}

/** Buys out a share for 50 and pays it; its payment. */
async function buyOut(x: MoneyClub, seasonId: string) {
  const made = ok<DutyBuyout>(
    await c.api(x.parent.id, "POST", `${x.url}/duty-buyouts`, {
      body: {
        groupId: x.groupId,
        seasonId,
        countsForPersonId: x.child.id,
        shares: 1,
        amountMinor: 5_000,
      },
    }),
  );
  return {
    id: made.id,
    paymentId: await payRequest(c, x, x.parent.id, made.paymentRequestId!),
  };
}

async function refund(x: MoneyClub, paymentId: string, amountMinor: number): Promise<void> {
  ok(
    await c.api(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refunds`, {
      body: { amountMinor, reason: "Fel" },
      mfa: true,
    }),
  );
  ok(await c.api(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refresh`, { body: {} }));
}

/** As the budgets ask: "source month" to amount, for the team or the club. */
async function outcome(x: MoneyClub, groupIds: string[] | null) {
  const rows = await c.t.db.withTenant(x.club.ctx, (tx) =>
    c.app.app.get(BudgetOutcomes, { strict: false }).outcome(tx, {
      from: month(-2),
      to: new Date(Date.parse(month(1)) - 86_400_000).toISOString().slice(0, 10),
      groupIds,
      method: "cash",
      currency: "SEK",
      timeZone: "Europe/Stockholm",
    }),
  );
  return Object.fromEntries(
    rows
      .filter((r) => r.amountMinor !== 0)
      .map((r) => [`${r.source} ${r.groupId ? "team" : "club"} ${r.month}`, r.amountMinor]),
  );
}

async function totals(x: MoneyClub, expectedFrom: "modules" | "books") {
  const budget = ok<Budget>(
    await c.api(x.treasurer.id, "POST", `${x.url}/budgets`, {
      body: { startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31`, mode: "categories" },
    }),
  );
  expect(budget.outcomeFrom).toBe(expectedFrom);
  const view = async (query = "") => {
    const { totals: sums } = ok<BudgetFollowUp>(
      await c.api(
        x.treasurer.id,
        "GET",
        `${x.url}/budget-versions/${budget.versions[0]!.id}/follow-up${query}`,
      ),
    );
    return [sums.income.outcomeMinor, sums.cost.outcomeMinor];
  };
  return { club: await view(), team: await view(`?groupId=${x.groupId}`) };
}

describe("without books", () => {
  it("claims and buy-outs are reported once, by the module whose record they end in", async () => {
    const x = await moneyClub(c, { books: null });
    await addDesk(x);
    await payClaims(x);
    const seasonId = await buyoutSeason(c, x, { priceMinor: 5_000, shares: 9 });
    const kept = await buyOut(x, seasonId);
    const refunded = await buyOut(x, seasonId);
    const partly = await buyOut(x, seasonId);
    await terms(x, seasonId, true);
    await buyOut(x, seasonId);
    const deskRefunded = await buyOut(x, seasonId);
    // Paid last month, given back in this one.
    const last = `${month(-1).slice(0, 8)}15`;
    for (const { id, paymentId } of [kept, refunded, partly]) {
      await c.t.query("admin", "UPDATE duty_buyouts SET paid_on = $2 WHERE id = $1", [id, last]);
      await c.t.query("admin", "UPDATE payments SET paid_at = $2 WHERE id = $1", [
        paymentId,
        `${last}T12:00:00Z`,
      ]);
    }
    await refund(x, refunded.paymentId, 5_000);
    await refund(x, partly.paymentId, 2_000);
    await refund(x, deskRefunded.paymentId, 5_000);

    const team = {
      [`claims team ${month(0)}`]: 20_000,
      [`cash_desk_costs team ${month(0)}`]: 10_000,
      [`buyouts team ${month(-1)}`]: 15_000,
      [`buyouts team ${month(0)}`]: -7_000,
      [`cash_desk_income team ${month(0)}`]: 5_000,
    };
    expect(await outcome(x, [x.groupId])).toEqual(team);
    expect(await outcome(x, null)).toEqual({ ...team, [`claims club ${month(0)}`]: 30_000 });
    // In January last month's buy-outs are another year's.
    const income = 5_000 - 7_000 + (month(-1).startsWith(String(THIS_YEAR)) ? 15_000 : 0);
    expect(await totals(x, "modules")).toEqual({
      club: [income, 60_000],
      team: [income, 30_000],
    });
  });

  it("what a closed desk could not take is the club's", async () => {
    const x = await moneyClub(c, { books: null });
    const deskId = await addDesk(x);
    const claim = await claimPurchase(c, x, x.coach.id, { amountMinor: 10_000 });
    await approve(c, x, claim, x.treasurer.id, { chargeCashDesk: true });
    const seasonId = await buyoutSeason(c, x, { priceMinor: 5_000, toCashDesk: true });
    await c.t.query(
      "admin",
      "UPDATE cash_desks SET status = 'closed', closed_at = now() WHERE id = $1",
      [deskId],
    );
    ok(
      await c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${claim}/paid`, {
        body: { paidOn: today, note: "Betalt" },
        mfa: true,
      }),
    );
    await buyOut(x, seasonId);
    expect(await outcome(x, null)).toEqual({
      [`claims team ${month(0)}`]: 10_000,
      [`buyouts team ${month(0)}`]: 5_000,
    });
  });
});

describe("with books", () => {
  it("the vouchers give the same sums, and the modules are not added", async () => {
    const x = await moneyClub(c, { books: "cash" });
    await addDesk(x);
    await payClaims(x);
    const seasonId = await buyoutSeason(c, x, { priceMinor: 5_000, shares: 9 });
    await buyOut(x, seasonId);
    const refunded = await buyOut(x, seasonId);
    await refund(x, refunded.paymentId, 5_000);
    await terms(x, seasonId, true);
    await buyOut(x, seasonId);
    expect(await totals(x, "books")).toEqual({
      club: [10_000, 60_000],
      team: [10_000, 30_000],
    });
  });
});
