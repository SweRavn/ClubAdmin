// SPDX-License-Identifier: AGPL-3.0-only
// Member fees at the same time (P3.16 decision 9): an invoice credited while
// it is paid (by hand and through the provider), and credit notes, payments
// and manual vouchers posted at once. The invoice's money adds up (nothing
// paid or credited is lost), its status follows from it, and invoice and
// voucher numbers stay gapless and unique.

import type {
  FeeInvoicePage,
  FeePlan,
  LedgerAccountPage,
  PaymentRequest,
  Voucher,
  VoucherSeriesList,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { statuses, useConcurrencyTest } from "../../testing/concurrency.ts";

const c = useConcurrencyTest();
const YEAR = new Date().getUTCFullYear();
const NEXT = YEAR + 1;

interface Club {
  club: BuiltClub;
  treasurer: BuiltPerson;
  members: BuiltPerson[];
}

/** A club with adult members, a treasurer, the fake provider and books kept by accrual. */
async function club(n: number): Promise<Club> {
  const club = await buildClub(c.s);
  await subscribeToFeatures(c.t, [club.id], ["payments", "accounting", "member_fees"]);
  const members: BuiltPerson[] = [];
  for (let i = 0; i < n; i++) {
    const p = await buildPerson(c.s);
    await c.s.memberships.addMember(club.ctx, p.id);
    members.push(p);
  }
  const treasurer = await buildPerson(c.s);
  await c.s.memberships.addMember(club.ctx, treasurer.id);
  await c.s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  const plugin = await c.api(
    club.manager.id,
    "PUT",
    `/clubs/${club.id}/plugins/dev.laganda.fake-payments`,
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
        method: "accrual",
      },
    },
    mfa: true,
  });
  expect(books.statusCode, books.body).toBe(201);
  return { club, treasurer, members };
}

/** A membership fee invoiced to every member (one invoice each). */
async function invoices(x: Club): Promise<FeeInvoicePage["items"]> {
  const plan = await c.api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-plans`, {
    body: {
      name: "Medlemsavgift",
      kind: "membership",
      targets: { membershipTypes: ["active"] },
      amountMinor: 30_000,
      period: { kind: "dates", startsOn: `${NEXT}-01-01`, endsOn: `${NEXT}-12-31` },
    },
  });
  expect(plan.statusCode, plan.body).toBe(201);
  const run = await c.api(x.treasurer.id, "POST", `/clubs/${x.club.id}/invoice-runs`, {
    body: {
      name: "Avgifter",
      planIds: [plan.json<FeePlan>().id],
      onDate: `${NEXT}-03-01`,
      confirm: true,
    },
  });
  expect(run.statusCode, run.body).toBe(200);
  const page = await c.api(x.treasurer.id, "GET", `/clubs/${x.club.id}/fee-invoices?limit=100`);
  return page
    .json<FeeInvoicePage>()
    .items.filter((i) => x.members.some((m) => m.id === i.payer.id));
}

/** The invoice's money as stored, and as its payments and credit notes add it up. */
async function money(invoiceId: string) {
  const { rows } = await c.t.query<{
    status: string;
    total_minor: number;
    paid_minor: number;
    credited_minor: number;
    payments: number;
    credits: number;
    kept: number;
  }>(
    "admin",
    `SELECT i.status, i.total_minor::int, i.paid_minor::int, i.credited_minor::int,
       (SELECT coalesce(sum(amount_minor), 0)::int FROM fee_invoice_payments WHERE invoice_id = i.id) AS payments,
       (SELECT coalesce(-sum(total_minor), 0)::int FROM fee_invoices WHERE credits_invoice_id = i.id) AS credits,
       (SELECT coalesce(sum(remaining_minor), 0)::int FROM fee_payer_credits WHERE invoice_id = i.id) AS kept
     FROM fee_invoices i WHERE i.id = $1`,
    [invoiceId],
  );
  return rows[0]!;
}

const credit = (x: Club, invoiceId: string) =>
  c.api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-invoices/${invoiceId}/credit-notes`, {
    body: { reason: "Fel avgift" },
    mfa: true,
  });

/** Numbers of the club's invoices and credit notes: 1, 2, 3, … without gaps. */
async function invoiceNumbers(clubId: string): Promise<number[]> {
  const { rows } = await c.t.query<{ number: number }>(
    "admin",
    "SELECT number FROM fee_invoices WHERE club_id = $1 ORDER BY number",
    [clubId],
  );
  return rows.map((r) => r.number);
}

/** Posted vouchers' numbers per series: 1, 2, 3, … without gaps. */
async function voucherNumbers(clubId: string): Promise<Record<string, number[]>> {
  const { rows } = await c.t.query<{ code: string; number: number }>(
    "admin",
    `SELECT s.code, v.number FROM accounting_vouchers v JOIN accounting_series s ON s.id = v.series_id
      WHERE v.club_id = $1 AND v.number IS NOT NULL ORDER BY s.code, v.number`,
    [clubId],
  );
  const bySeries: Record<string, number[]> = {};
  for (const r of rows) (bySeries[r.code] ??= []).push(r.number);
  return bySeries;
}

const gapless = (numbers: readonly number[]) => numbers.map((_, i) => i + 1);

describe("an invoice credited while it is paid", () => {
  it("keeps both the payment and the credit, by hand", async () => {
    const x = await club(6);
    for (const inv of await invoices(x)) {
      const results = await Promise.all([
        c.api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-invoices/${inv.id}/payments`, {
          body: { amountMinor: inv.totalMinor, paidOn: `${YEAR}-06-01` },
        }),
        credit(x, inv.id),
      ]);
      expect(statuses(results)).toEqual({ 201: 2 });
      const m = await money(inv.id);
      expect(m.paid_minor).toBe(m.payments);
      expect(m.credited_minor).toBe(m.credits);
      expect(m.credited_minor).toBe(inv.totalMinor);
      // Paid after the credit: the money is kept for the payer (P3.9). Never lost.
      expect(m.paid_minor + m.kept).toBe(inv.totalMinor);
      // Paid and wholly credited: the money is owed back, never "open".
      expect(m.status).not.toBe("open");
    }
    expect(await invoiceNumbers(x.club.id)).toEqual(gapless(await invoiceNumbers(x.club.id)));
  });

  it("keeps both the payment and the credit, through the provider", async () => {
    const x = await club(6);
    for (const inv of await invoices(x)) {
      const payer = x.members.find((m) => m.id === inv.payer.id)!;
      const started = await c.api(
        payer.id,
        "POST",
        `/clubs/${x.club.id}/payment-requests/${inv.paymentRequestId}/payments`,
        { body: { method: "fake" } },
      );
      expect(started.statusCode, started.body).toBe(201);
      const paymentId = started.json<PaymentRequest>().payment!.id;
      const [paid, credited] = await Promise.all([
        c.api(payer.id, "POST", `/clubs/${x.club.id}/payments/${paymentId}/refresh`, { body: {} }),
        credit(x, inv.id),
      ]);
      expect([paid.statusCode, credited.statusCode], `${paid.body} ${credited.body}`).toEqual([
        200, 201,
      ]);
      const m = await money(inv.id);
      expect(m.paid_minor).toBe(m.payments);
      expect(m.credited_minor).toBe(m.credits);
      expect(m.credited_minor).toBe(inv.totalMinor);
      // The provider was paid before or after the credit: either way it is recorded.
      const { rows } = await c.t.query<{ status: string }>(
        "admin",
        "SELECT status FROM payments WHERE id = $1",
        [paymentId],
      );
      if (rows[0]!.status === "paid") expect(m.paid_minor + m.kept).toBe(inv.totalMinor);
    }
  });
});

describe("gapless numbers under concurrent posting", () => {
  it("numbers credit notes and payments' vouchers without gaps or duplicates", async () => {
    const x = await club(12);
    const all = await invoices(x);
    const before = (await invoiceNumbers(x.club.id)).length;
    // Half credited, half paid, all at once.
    const results = await Promise.all(
      all.map((inv, i) =>
        i % 2 === 0
          ? credit(x, inv.id)
          : c.api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-invoices/${inv.id}/payments`, {
              body: { amountMinor: inv.totalMinor, paidOn: `${YEAR}-06-01` },
            }),
      ),
    );
    expect(statuses(results)).toEqual({ 201: all.length });
    const numbers = await invoiceNumbers(x.club.id);
    expect(numbers).toEqual(gapless(numbers));
    expect(numbers).toHaveLength(before + all.length / 2);
    for (const series of Object.values(await voucherNumbers(x.club.id))) {
      expect(series).toEqual(gapless(series));
    }
  });

  it("numbers manual vouchers posted at once without gaps or duplicates", async () => {
    const x = await club(0);
    const base = `/clubs/${x.club.id}/accounting`;
    const accounts = (
      await c.api(x.treasurer.id, "GET", `${base}/accounts?limit=500`)
    ).json<LedgerAccountPage>().items;
    const bank = accounts.find((a) => a.number === "1930")!.id;
    const income = accounts.find((a) => a.number === "3010")!.id;
    const { rows: years } = await c.t.query<{ id: string }>(
      "admin",
      "SELECT id FROM accounting_fiscal_years WHERE club_id = $1",
      [x.club.id],
    );
    const series = (
      await c.api(x.treasurer.id, "GET", `${base}/fiscal-years/${years[0]!.id}/series`)
    )
      .json<VoucherSeriesList>()
      .items.find((s) => s.code === "A")!.id;
    const drafts: string[] = [];
    for (let i = 0; i < 16; i++) {
      const draft = await c.api(x.treasurer.id, "POST", `${base}/vouchers`, {
        body: {
          seriesId: series,
          date: `${YEAR}-03-15`,
          text: `Insättning ${i}`,
          lines: [
            { accountId: bank, debitMinor: 1_000 + i },
            { accountId: income, creditMinor: 1_000 + i },
          ],
        },
      });
      expect(draft.statusCode, draft.body).toBe(201);
      drafts.push(draft.json<Voucher>().id);
    }
    // Every draft posted at once, some twice.
    const results = await Promise.all(
      [...drafts, ...drafts.slice(0, 4)].map((id) =>
        c.api(x.treasurer.id, "POST", `${base}/vouchers/${id}/post`),
      ),
    );
    expect(results.filter((r) => r.statusCode === 200).length).toBeGreaterThanOrEqual(16);
    expect(results.filter((r) => r.statusCode >= 500)).toEqual([]);
    const numbers = (await voucherNumbers(x.club.id)).A ?? [];
    expect(numbers).toEqual(gapless(numbers));
    expect(numbers).toHaveLength(16);
  });
});
