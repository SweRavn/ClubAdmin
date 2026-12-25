// SPDX-License-Identifier: AGPL-3.0-only
// Payers' credits through the API (P3.9, #31): paid too much is kept for
// the payer, seen by the family and the treasurer, deducted from the next
// invoices (one it covers is paid at once, without a request), paid back
// once; the books owe it until then. Races: two runs with one credit, and
// a run while it is paid back.

import type {
  FeeCreditPage,
  FeeInvoice,
  FeeInvoicePage,
  FeeInvoiceRunPreview,
  FeePlan,
  MyFees,
} from "@laganda/shared";
import { localDate } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { buildClub } from "../../testing/builders.ts";
import { detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  THIS_YEAR,
} from "../../testing/money.ts";

const c = useConcurrencyTest();
const today = () => localDate(new Date(), "Europe/Stockholm");

/** Invoices the family's child a fee; the run and the child's invoice. */
async function invoice(x: MoneyClub, name: string, amountMinor: number, year: number) {
  const plan = await c.api(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
    body: {
      name,
      kind: "other",
      targets: { groupIds: [x.groupId] },
      amountMinor,
      period: { kind: "dates", startsOn: `${year}-01-01`, endsOn: `${year}-12-31` },
    },
  });
  expect(plan.statusCode, plan.body).toBe(201);
  return run(x, name, plan.json<FeePlan>().id, year, true);
}
async function run(x: MoneyClub, name: string, planId: string, year: number, confirm: boolean) {
  const res = await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs`, {
    body: { name, planIds: [planId], onDate: `${year}-03-01`, confirm },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FeeInvoiceRunPreview>();
}
const invoices = async (x: MoneyClub) =>
  (await c.api(x.treasurer.id, "GET", `${x.url}/fee-invoices?limit=100`)).json<FeeInvoicePage>()
    .items;
const credits = async (x: MoneyClub) =>
  (await c.api(x.treasurer.id, "GET", `${x.url}/fee-credits`)).json<FeeCreditPage>().items;
const pay = async (x: MoneyClub, id: string, amountMinor: number, extra = {}) => {
  const res = await c.api(x.treasurer.id, "POST", `${x.url}/fee-invoices/${id}/payments`, {
    body: { amountMinor, paidOn: today(), ...extra },
  });
  expect(res.statusCode, res.body).toBe(201);
};
const refund = (x: MoneyClub, id: string) =>
  c.api(x.treasurer.id, "POST", `${x.url}/fee-credits/${id}/refund`, {
    body: { refundedOn: today() },
    mfa: true,
  });

/** What the books say the club owes its payers (2420). */
async function owed(x: MoneyClub): Promise<number> {
  const { rows } = await c.t.query<{ sum: number }>(
    "admin",
    `SELECT coalesce(sum(l.amount_minor), 0)::int AS sum FROM accounting_voucher_lines l
       JOIN accounting_accounts a ON a.id = l.account_id WHERE l.club_id = $1 AND a.number = '2420'`,
    [x.club.id],
  );
  return rows[0]!.sum;
}

/** A family that paid `paid` of a 300 kr invoice: the credit. */
async function overpaid(x: MoneyClub, paid: number) {
  await invoice(x, "Avgift 1", 30_000, THIS_YEAR);
  const [first] = await invoices(x);
  await pay(x, first!.id, paid);
  const [credit] = await credits(x);
  return { first: first!, credit: credit! };
}

describe("a payer's credit", () => {
  it("is deducted from the next invoices, the oldest first, and what covers one pays it", async () => {
    const x = await moneyClub(c);
    const { first, credit } = await overpaid(x, 50_000);
    expect(credit).toMatchObject({
      source: "overpayment",
      amountMinor: 20_000,
      remainingMinor: 20_000,
      invoiceId: first.id,
      payer: { id: x.parent.id },
    });
    const mine = async (id: string) =>
      (await c.api(id, "GET", "/me/fees")).json<MyFees>().credits.map((m) => m.amountMinor);
    expect(await mine(x.parent.id)).toEqual([20_000]);
    expect(await mine(x.coach.id)).toEqual([]);
    expect(await owed(x)).toBe(-20_000);
    // The preview says what will be deducted; nothing is spent by looking.
    const plan = await c.api(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
      body: {
        name: "Cup",
        kind: "other",
        targets: { groupIds: [x.groupId] },
        amountMinor: 15_000,
        period: { kind: "dates", startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31` },
      },
    });
    const planId = plan.json<FeePlan>().id;
    const preview = await run(x, "Cup", planId, THIS_YEAR, false);
    expect(preview).toMatchObject({ totalMinor: 15_000, creditMinor: 15_000 });
    expect((await credits(x))[0]!.remainingMinor).toBe(20_000);
    await run(x, "Cup", planId, THIS_YEAR, true);
    const covered = (await invoices(x)).find((i) => i.totalMinor === 15_000)!;
    expect(covered).toMatchObject({ status: "paid", balanceMinor: 0, paymentRequestId: null });
    const detail = (
      await c.api(x.parent.id, "GET", `${x.url}/fee-invoices/${covered.id}`)
    ).json<FeeInvoice>();
    expect(detail.payments).toMatchObject([
      { source: "credit", amountMinor: 15_000, creditInvoiceNumber: first.number },
    ]);
    await invoice(x, "Avgift 2", 30_000, THIS_YEAR + 1);
    const rest = (await invoices(x)).find((i) => i.status === "partly_paid")!;
    expect(rest).toMatchObject({ totalMinor: 30_000, paidMinor: 5_000, balanceMinor: 25_000 });
    // The request asks for the rest only.
    const { rows } = await c.t.query<{ amount: number }>(
      "admin",
      "SELECT amount_minor::int AS amount FROM payment_requests WHERE id = $1",
      [rest.paymentRequestId],
    );
    expect(rows[0]!.amount).toBe(25_000);
    expect(await credits(x)).toEqual([]);
    expect(await mine(x.parent.id)).toEqual([]);
    expect(await owed(x)).toBe(0);
  });

  it("is paid back once, with a second factor; another club's treasurer gets 404", async () => {
    const x = await moneyClub(c);
    const { credit } = await overpaid(x, 40_000);
    const url = `${x.url}/fee-credits/${credit.id}/refund`;
    const body = { refundedOn: today() };
    expect((await c.api(x.treasurer.id, "POST", url, { body })).statusCode).toBe(403);
    expect((await c.api(x.parent.id, "GET", `${x.url}/fee-credits`)).statusCode).toBe(403);
    const other = await buildClub(c.s);
    expect((await c.api(other.manager.id, "POST", url, { body, mfa: true })).statusCode).toBe(404);
    const results = await Promise.all([refund(x, credit.id), refund(x, credit.id)]);
    expect(results.map((r) => r.statusCode < 300).sort()).toEqual([false, true]);
    expect(detailOf(results.find((r) => r.statusCode >= 300)!)).toBe("fee_credit_used");
    expect(await accountsOf(c.t, x.club.id, ["fee_credit_refund"])).toEqual({
      "1930": -10_000,
      "2420": 10_000,
    });
    expect(await clubAuditOf(c.t, x.club.id)).toContain("fee.credit.refunded");
  });

  it("is not kept when the treasurer says so", async () => {
    const x = await moneyClub(c);
    await invoice(x, "Avgift", 30_000, THIS_YEAR);
    const [first] = await invoices(x);
    await pay(x, first!.id, 35_000, { keepAsCredit: false });
    expect(await credits(x)).toEqual([]);
    expect((await invoices(x))[0]!.balanceMinor).toBe(-5_000);
  });

  it("is spent once by two runs at the same time and a refund", async () => {
    const x = await moneyClub(c);
    const { credit } = await overpaid(x, 50_000);
    const plans: string[] = [];
    for (const name of ["Cup A", "Cup B"]) {
      const plan = await c.api(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
        body: {
          name,
          kind: "other",
          targets: { groupIds: [x.groupId] },
          amountMinor: 18_000,
          period: { kind: "dates", startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31` },
        },
      });
      plans.push(plan.json<FeePlan>().id);
    }
    const [a, b, back] = await Promise.all([
      run(x, "A", plans[0]!, THIS_YEAR, true),
      run(x, "B", plans[1]!, THIS_YEAR, true),
      refund(x, credit.id),
    ]);
    expect(back.statusCode).toBeLessThan(500);
    const { rows } = await c.t.query<{ spent: number; refunded: number; remaining: number }>(
      "admin",
      `SELECT (SELECT coalesce(sum(amount_minor), 0)::int FROM fee_invoice_payments
                WHERE club_id = $1 AND source = 'credit' AND amount_minor > 0) AS spent,
              (SELECT coalesce(-sum(amount_minor), 0)::int FROM fee_payer_credits
                WHERE club_id = $1 AND source = 'refunded') AS refunded,
              (SELECT sum(remaining_minor)::int FROM fee_payer_credits WHERE club_id = $1) AS remaining`,
      [x.club.id],
    );
    const r = rows[0]!;
    expect(r.spent + r.refunded + r.remaining).toBe(20_000);
    expect(a.creditMinor + b.creditMinor).toBe(r.spent);
    // Whatever was not refunded pays both invoices as far as it goes, and the books agree.
    expect((await owed(x)) + r.remaining).toBe(0);
  });
});
