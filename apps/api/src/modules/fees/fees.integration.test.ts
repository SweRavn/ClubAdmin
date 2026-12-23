// SPDX-License-Identifier: AGPL-3.0-only
// Member fees through the HTTP API (P3.7, ADR 0065): the treasurer's
// settings and plans; a run previewed (nothing written) and confirmed
// (gapless numbers, OCR references, one payment request per invoice, one
// voucher in series C); a re-run adds nothing; a child's fees go to the
// parent, an adult pays themself; a sibling discount; an exemption; paid
// through the fake provider or registered by hand (partly, then fully);
// credit notes with a second factor, after which a re-run charges the
// period again; "Avgifter och betalningar" for the family; another club's
// treasurer gets 404. Reminders (part B): previewed and sent by step, a
// reminder fee charged once (only with terms), part of what is left and
// waived when the invoice is wholly credited; the PDF link.

import { getCountryPack, isValidPaymentReference } from "@laganda/country-packs";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  FeeInvoice,
  FeeInvoicePage,
  FeeInvoiceRunPreview,
  FeePayer,
  FeePlan,
  FeeReminderRun,
  FeeSettings,
  FeeSummary,
  GroupFees,
  PaymentRequest,
  RegisterPage,
} from "@laganda/shared";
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
  options: { body?: unknown; mfa?: boolean; authAgeSeconds?: number } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: personId
        ? {
            authorization: `Bearer ${await devToken(personId, {
              mfa: options.mfa ?? false,
              authAgeSeconds: options.authAgeSeconds ?? 0,
            })}`,
          }
        : {},
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

const YEAR = new Date().getUTCFullYear();
/** Next year's fees: everyone joined before the period, so nobody is part-year. */
const NEXT = YEAR + 1;
const SE = getCountryPack("SE").invoicing!;

interface Club {
  club: BuiltClub;
  groupId: string;
  member: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  sibling: { id: string };
  treasurer: BuiltPerson;
}

/**
 * A club with a team, an adult member, a parent with two children in the
 * team, a treasurer, the fake provider and books kept by accrual.
 */
async function club(): Promise<Club> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["payments", "accounting", "member_fees"]);
  const group = await s.groups.createGroup(club.ctx, { name: "P2015", kind: "team" });
  const member = await buildPerson(s);
  await s.memberships.addMember(club.ctx, member.id);
  const parent = await buildPerson(s);
  const kid = async (givenName: string, birthDate: string) => {
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName,
      familyName: parent.familyName,
      birthDate,
    });
    await s.memberships.addMember(club.ctx, child.id);
    await s.memberships.addToGroup(club.ctx, group.id, child.id);
    return child;
  };
  const child = await kid("Maja", "2015-04-01");
  const sibling = await kid("Olle", "2016-09-12");
  const treasurer = await buildPerson(s);
  await s.memberships.addMember(club.ctx, treasurer.id);
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  const plugin = await api(
    club.manager.id,
    "PUT",
    `/clubs/${club.id}/plugins/dev.laganda.fake-payments`,
    { body: { enabled: true }, mfa: true },
  );
  expect(plugin.statusCode, plugin.body).toBe(204);
  const books = await api(treasurer.id, "POST", `/clubs/${club.id}/accounting/enable`, {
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
  return { club, groupId: group.id, member, parent, child, sibling, treasurer };
}

async function plans(x: Club): Promise<{ membership: FeePlan; training: FeePlan }> {
  const create = async (body: Record<string, unknown>) => {
    const res = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-plans`, {
      body: {
        period: { kind: "dates", startsOn: `${NEXT}-01-01`, endsOn: `${NEXT}-12-31` },
        ...body,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<FeePlan>();
  };
  return {
    membership: await create({
      name: "Medlemsavgift",
      kind: "membership",
      targets: { membershipTypes: ["active"] },
      amountMinor: 30_000,
    }),
    training: await create({
      name: "Träningsavgift P2015",
      kind: "training",
      targets: { groupIds: [x.groupId] },
      amountMinor: 120_000,
      siblingDiscountPercent: 50,
    }),
  };
}

async function run(
  x: Club,
  planIds: string[],
  body: Record<string, unknown> = {},
): Promise<FeeInvoiceRunPreview> {
  const res = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/invoice-runs`, {
    body: { name: "Avgifter", planIds, onDate: `${NEXT}-03-01`, ...body },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FeeInvoiceRunPreview>();
}

async function invoices(x: Club, query = ""): Promise<FeeInvoicePage> {
  const res = await api(x.treasurer.id, "GET", `/clubs/${x.club.id}/fee-invoices${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FeeInvoicePage>();
}

async function invoice(x: Club, personId: string, invoiceId: string): Promise<FeeInvoice> {
  const res = await api(personId, "GET", `/clubs/${x.club.id}/fee-invoices/${invoiceId}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FeeInvoice>();
}

const seriesC = async (clubId: string) => {
  const { rows } = await t.query<{ n: number }>(
    "admin",
    `SELECT count(*)::int AS n FROM accounting_vouchers v
       JOIN accounting_series s ON s.id = v.series_id
      WHERE v.club_id = $1 AND s.code = 'C'`,
    [clubId],
  );
  return rows[0]!.n;
};

describe("settings and plans", () => {
  it("checks the bank account with the country pack and caps the reminder fee", async () => {
    const x = await club();
    const url = `/clubs/${x.club.id}/fee-settings`;
    const empty = await api(x.treasurer.id, "GET", url);
    expect(empty.json<FeeSettings>()).toMatchObject({
      available: true,
      currency: "SEK",
      bankAccount: null,
      referenceKind: "ocr",
      bankAccountKinds: [...SE.accountKinds],
    });
    const bad = await api(x.treasurer.id, "PUT", url, {
      mfa: true,
      body: {
        bankAccount: { kind: "bankgiro", number: "12" },
        reminderFeeMinor: null,
        terms: null,
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(detail(bad)).toBe("bank_account_invalid");
    const high = await api(x.treasurer.id, "PUT", url, {
      mfa: true,
      body: { bankAccount: null, reminderFeeMinor: 99_999, terms: null },
    });
    expect(detail(high)).toBe("reminder_fee_too_high");
    const ok = await api(x.treasurer.id, "PUT", url, {
      mfa: true,
      body: {
        bankAccount: { kind: "bankgiro", number: "5050-1055" },
        reminderFeeMinor: 6_000,
        terms: "Betalning inom 30 dagar.",
      },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json<FeeSettings>()).toMatchObject({
      bankAccount: { kind: "bankgiro", display: "5050-1055" },
      reminderFeeMinor: 6_000,
    });
    // A stolen password or a session left open cannot move the club's money.
    const body = { bankAccount: null, reminderFeeMinor: null, terms: null };
    const oneFactor = await api(x.treasurer.id, "PUT", url, { body });
    expect(oneFactor.statusCode).toBe(403);
    expect(detail(oneFactor)).toBe("mfa_required");
    const old = await api(x.treasurer.id, "PUT", url, { body, mfa: true, authAgeSeconds: 3_600 });
    expect(old.statusCode).toBe(403);
    expect(detail(old)).toBe("recent_auth_required");
    // The club manager reads the settings but may not change them.
    expect((await api(x.club.manager.id, "GET", url)).statusCode).toBe(200);
    expect(
      (
        await api(x.club.manager.id, "PUT", url, {
          mfa: true,
          body: { bankAccount: null, reminderFeeMinor: null, terms: null },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("a plan targets the club's own groups; once invoiced, changes need a second factor", async () => {
    const x = await club();
    const other = await buildClub(s);
    const otherGroup = await s.groups.createGroup(other.ctx, { name: "Annan", kind: "team" });
    const foreign = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-plans`, {
      body: {
        name: "Fel",
        kind: "training",
        targets: { groupIds: [otherGroup.id] },
        period: { kind: "calendar_year" },
        amountMinor: 100,
      },
    });
    expect(foreign.statusCode).toBe(400);
    expect(detail(foreign)).toBe("fee_plan_targets_invalid");

    const { membership } = await plans(x);
    expect(membership).toMatchObject({ currency: "SEK", invoiced: false, instalments: 1 });
    const url = `/clubs/${x.club.id}/fee-plans/${membership.id}`;
    const renamed = await api(x.treasurer.id, "PATCH", url, { body: { name: "Medlemsavgift 2" } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    await run(x, [membership.id], { confirm: true });
    const again = await api(x.treasurer.id, "PATCH", url, { body: { amountMinor: 35_000 } });
    expect(again.statusCode).toBe(403);
    expect(detail(again)).toBe("mfa_required");
    const withMfa = await api(x.treasurer.id, "PATCH", url, {
      body: { amountMinor: 35_000 },
      mfa: true,
    });
    expect(withMfa.statusCode, withMfa.body).toBe(200);
    expect(withMfa.json<FeePlan>()).toMatchObject({ amountMinor: 35_000, invoiced: true });
  });
});

describe("invoice runs", () => {
  it("previews, then writes numbered invoices with references and requests; a re-run adds nothing", async () => {
    const x = await club();
    const { membership, training } = await plans(x);
    const ids = [membership.id, training.id];

    const preview = await run(x, ids);
    expect(preview).toMatchObject({ runId: null, invoiceCount: 4, truncated: false });
    expect((await invoices(x)).items).toHaveLength(0);
    // One invoice per payer: the parent pays both children's fees, the
    // second child's training at half price; the adults (the member, the
    // treasurer and the club manager) pay themselves.
    const parentDraft = preview.invoices.find((i) => i.payer.id === x.parent.id)!;
    expect(parentDraft.lines.map((l) => [l.person.id, l.planId, l.amountMinor])).toEqual(
      expect.arrayContaining([
        [x.child.id, membership.id, 30_000],
        [x.sibling.id, membership.id, 30_000],
        [x.child.id, training.id, 120_000],
        [x.sibling.id, training.id, 60_000],
      ]),
    );
    expect(parentDraft.totalMinor).toBe(240_000);
    expect(parentDraft.lines.find((l) => l.discounts.includes("sibling"))).toMatchObject({
      description: "Träningsavgift P2015",
      discountMinor: 60_000,
    });

    const confirmed = await run(x, ids, { confirm: true });
    expect(confirmed.runId).not.toBeNull();
    expect(confirmed.totalMinor).toBe(preview.totalMinor);
    const page = await invoices(x);
    expect(page.items.map((i) => i.number).sort()).toEqual([1, 2, 3, 4]);
    for (const i of page.items) {
      expect(i).toMatchObject({ kind: "invoice", status: "open", currency: "SEK" });
      expect(isValidPaymentReference(SE, i.reference!)).toBe(true);
      expect(i.paymentRequestId).not.toBeNull();
    }
    // One voucher for the run (accrual: receivables against the fees).
    expect(await seriesC(x.club.id)).toBe(1);

    const rerun = await run(x, ids, { confirm: true });
    expect(rerun).toMatchObject({ runId: null, invoiceCount: 0, alreadyInvoiced: 7 });
    expect(await seriesC(x.club.id)).toBe(1);

    const runs = await api(x.club.manager.id, "GET", `/clubs/${x.club.id}/invoice-runs`);
    expect(runs.json<{ items: { invoiceCount: number }[] }>().items).toMatchObject([
      { invoiceCount: 4 },
    ]);
  });

  it("per person makes one invoice for each; an exemption leaves a person out", async () => {
    const x = await club();
    const { membership } = await plans(x);
    const exempt = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-exemptions`, {
      body: { personId: x.member.id, planId: membership.id, reason: "Hedersuppdrag" },
    });
    expect(exempt.statusCode, exempt.body).toBe(201);
    const twice = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-exemptions`, {
      body: { personId: x.member.id, planId: membership.id, reason: "Igen" },
    });
    expect(detail(twice)).toBe("fee_exemption_exists");

    const preview = await run(x, [membership.id], { grouping: "per_person" });
    // The children (paid by the parent, one invoice each), the treasurer and the manager.
    expect(preview).toMatchObject({ invoiceCount: 4, exempted: 1 });
    expect(preview.invoices.filter((i) => i.payer.id === x.parent.id)).toHaveLength(2);
  });
});

describe("payers", () => {
  it("a child's fees go to a guardian who acts for them; the parent can see and choose", async () => {
    const x = await club();
    const url = `/people/${x.child.id}/fee-payer?clubId=${x.club.id}`;
    const res = await api(x.parent.id, "GET", url);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<FeePayer>()).toMatchObject({
      person: { id: x.child.id },
      payer: { id: x.parent.id },
      chosen: false,
      candidates: [{ id: x.parent.id }],
    });
    const wrong = await api(x.parent.id, "PUT", url, { body: { payerPersonId: x.member.id } });
    expect(wrong.statusCode).toBe(400);
    expect(detail(wrong)).toBe("fee_payer_invalid");
    const chosen = await api(x.parent.id, "PUT", url, { body: { payerPersonId: x.parent.id } });
    expect(chosen.json<FeePayer>()).toMatchObject({ chosen: true, payer: { id: x.parent.id } });
    // Someone else's child: not there.
    expect((await api(x.member.id, "GET", url)).statusCode).toBe(404);
  });
});

describe("money", () => {
  it("paid through the provider, registered by hand, credited with a second factor", async () => {
    const x = await club();
    const { membership } = await plans(x);
    await run(x, [membership.id], { confirm: true });
    const page = await invoices(x);
    const parentInvoice = page.items.find((i) => i.payer.id === x.parent.id)!;
    const memberInvoice = page.items.find((i) => i.payer.id === x.member.id)!;
    expect(parentInvoice.people.map((p) => p.id).sort()).toEqual([x.child.id, x.sibling.id].sort());

    // The parent pays with the fake provider through the invoice's request.
    const started = await api(
      x.parent.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${parentInvoice.paymentRequestId}/payments`,
      { body: { method: "fake" } },
    );
    expect(started.statusCode, started.body).toBe(201);
    const refreshed = await api(
      x.parent.id,
      "POST",
      `/clubs/${x.club.id}/payments/${started.json<PaymentRequest>().payment!.id}/refresh`,
      { body: {} },
    );
    expect(refreshed.json<PaymentRequest>()).toMatchObject({ status: "paid" });
    const paid = await invoice(x, x.parent.id, parentInvoice.id);
    expect(paid).toMatchObject({ status: "paid", paidMinor: 60_000, balanceMinor: 0 });
    expect(paid.payments).toMatchObject([{ source: "provider", amountMinor: 60_000 }]);

    // The member pays by bank transfer: the treasurer registers it, in two parts.
    const register = (amountMinor: number) =>
      api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-invoices/${memberInvoice.id}/payments`, {
        body: { amountMinor, paidOn: `${YEAR}-06-01` },
      });
    const part = await register(10_000);
    expect(part.statusCode, part.body).toBe(201);
    expect(part.json<FeeInvoice>()).toMatchObject({ status: "partly_paid", balanceMinor: 20_000 });
    // The request now asks for what is left.
    const { rows } = await t.query<{ amount_minor: string; status: string }>(
      "admin",
      "SELECT amount_minor, status FROM payment_requests WHERE id = $1",
      [memberInvoice.paymentRequestId],
    );
    expect(rows[0]).toMatchObject({ status: "open" });
    expect(Number(rows[0]!.amount_minor)).toBe(20_000);
    expect((await register(20_000)).json<FeeInvoice>()).toMatchObject({ status: "paid" });

    // Credit notes need a second factor; the note takes the next number.
    const treasurerInvoice = page.items.find((i) => i.payer.id === x.treasurer.id)!;
    const creditUrl = `/clubs/${x.club.id}/fee-invoices/${treasurerInvoice.id}/credit-notes`;
    const noMfa = await api(x.treasurer.id, "POST", creditUrl, { body: { reason: "Fel" } });
    expect(noMfa.statusCode).toBe(403);
    const note = await api(x.treasurer.id, "POST", creditUrl, {
      body: { reason: "Fel avgift" },
      mfa: true,
    });
    expect(note.statusCode, note.body).toBe(201);
    expect(note.json<FeeInvoice>()).toMatchObject({
      kind: "credit_note",
      number: 5,
      totalMinor: -30_000,
      credits: { id: treasurerInvoice.id },
      reason: "Fel avgift",
    });
    const credited = await invoice(x, x.treasurer.id, treasurerInvoice.id);
    expect(credited).toMatchObject({ status: "credited", creditNotes: [{ number: 5 }] });
    const again = await api(x.treasurer.id, "POST", creditUrl, {
      body: { reason: "Igen" },
      mfa: true,
    });
    expect(detail(again)).toBe("invoice_credited");
    // The request of a credited invoice is cancelled.
    const { rows: requests } = await t.query<{ status: string }>(
      "admin",
      "SELECT status FROM payment_requests WHERE id = $1",
      [treasurerInvoice.paymentRequestId],
    );
    expect(requests[0]!.status).toBe("cancelled");

    // A re-run charges the credited period again.
    const rerun = await run(x, [membership.id]);
    expect(rerun.invoices.map((i) => i.payer.id)).toEqual([x.treasurer.id]);

    const summary = await api(x.treasurer.id, "GET", `/clubs/${x.club.id}/fees/summary`);
    expect(summary.json<FeeSummary>()).toMatchObject({
      invoicedMinor: 150_000,
      creditedMinor: 30_000,
      paidMinor: 90_000,
      openMinor: 30_000,
      counts: { open: 1, paid: 2, credited: 1 },
    });
  });
});

describe("reminders", () => {
  it("are sent by step with a fee charged once, part of the balance, waived by a credit note", async () => {
    const x = await club();
    const settingsUrl = `/clubs/${x.club.id}/fee-settings`;
    const noTerms = await api(x.treasurer.id, "PUT", settingsUrl, {
      mfa: true,
      body: { bankAccount: null, reminderFeeMinor: 6_000, terms: null },
    });
    expect(detail(noTerms)).toBe("reminder_fee_needs_terms");
    const saved = await api(x.treasurer.id, "PUT", settingsUrl, {
      mfa: true,
      body: {
        bankAccount: { kind: "bankgiro", number: "5050-1055" },
        reminderFeeMinor: 6_000,
        terms: "Påminnelseavgift 60 kr tas ut vid försenad betalning.",
        reminderDays: [10, 25],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<FeeSettings>()).toMatchObject({
      reminderDays: [10, 25],
      reminderSteps: [10, 25],
      dueNoticeDays: 3,
    });
    const { membership } = await plans(x);
    await run(x, [membership.id], { confirm: true });
    const page = await invoices(x);
    const memberInvoice = page.items.find((i) => i.payer.id === x.member.id)!;
    const treasurerInvoice = page.items.find((i) => i.payer.id === x.treasurer.id)!;
    const url = `/clubs/${x.club.id}/invoice-reminders`;

    // Nothing is due for a reminder before the due date has passed by the step's days.
    const none = await api(x.treasurer.id, "POST", url, { body: {} });
    expect(none.statusCode, none.body).toBe(200);
    expect(none.json<FeeReminderRun>()).toMatchObject({ sent: false, items: [] });

    // Due 15 days ago: step 1 for all of them.
    await t.query(
      "admin",
      `UPDATE fee_invoices SET issue_date = current_date - 45, due_date = current_date - 15
       WHERE club_id = $1`,
      [x.club.id],
    );
    await register(x, memberInvoice.id, 10_000);
    const preview = await api(x.treasurer.id, "POST", url, { body: { send: false } });
    const previewed = preview.json<FeeReminderRun>();
    expect(previewed.items).toHaveLength(page.items.length);
    expect(previewed.items.find((i) => i.invoiceId === memberInvoice.id)).toMatchObject({
      step: 1,
      balanceMinor: 20_000,
      feeMinor: 6_000,
      reminderId: null,
    });
    // A preview writes nothing.
    expect((await invoice(x, x.treasurer.id, memberInvoice.id)).reminders).toEqual([]);

    const vouchers = await seriesC(x.club.id);
    const sent = await api(x.treasurer.id, "POST", url, {
      body: { send: true, invoiceIds: [memberInvoice.id, treasurerInvoice.id] },
    });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json<FeeReminderRun>()).toMatchObject({ sent: true });
    expect(sent.json<FeeReminderRun>().items).toHaveLength(2);
    // The fee is posted as its own income (receivables against other income).
    expect(await seriesC(x.club.id)).toBe(vouchers + 2);
    const reminded = await invoice(x, x.member.id, memberInvoice.id);
    expect(reminded).toMatchObject({
      status: "partly_paid",
      reminderFeeMinor: 6_000,
      balanceMinor: 26_000,
      reminders: [{ step: 1, balanceMinor: 20_000, feeMinor: 6_000, pdfAvailable: false }],
      pdfAvailable: false,
    });
    // The request asks for what is left, the fee included.
    expect(await requestAmount(memberInvoice.paymentRequestId!)).toBe(26_000);
    const { rows: audits } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM audit.events WHERE club_id = $1 AND action = 'invoice.reminded'",
      [x.club.id],
    );
    expect(audits[0]!.n).toBe(2);
    const { rows: events } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM outbox.events WHERE club_id = $1 AND type = 'invoice.reminded'",
      [x.club.id],
    );
    expect(events[0]!.n).toBe(1);

    // Step 2 waits for the reminder's own due date; then no second fee.
    const waiting = await api(x.treasurer.id, "POST", url, {
      body: { send: false, invoiceIds: [memberInvoice.id] },
    });
    expect(waiting.json<FeeReminderRun>().items).toEqual([]);
    await t.query(
      "admin",
      `UPDATE fee_invoice_reminders SET sent_on = current_date - 20, due_date = current_date - 10
       WHERE invoice_id = $1`,
      [memberInvoice.id],
    );
    await t.query(
      "admin",
      `UPDATE fee_invoices SET issue_date = current_date - 70, due_date = current_date - 40
       WHERE id = $1`,
      [memberInvoice.id],
    );
    const second = await api(x.treasurer.id, "POST", url, {
      body: { send: true, invoiceIds: [memberInvoice.id] },
    });
    expect(second.json<FeeReminderRun>().items).toMatchObject([{ step: 2, feeMinor: 0 }]);
    // Paying what is left, the fee included, pays the invoice.
    const rest = await register(x, memberInvoice.id, 26_000);
    expect(rest).toMatchObject({ status: "paid", balanceMinor: 0 });

    // A wholly credited invoice owes no reminder fee either.
    const note = await api(
      x.treasurer.id,
      "POST",
      `/clubs/${x.club.id}/fee-invoices/${treasurerInvoice.id}/credit-notes`,
      { body: { reason: "Fel avgift" }, mfa: true },
    );
    expect(note.statusCode, note.body).toBe(201);
    expect(await invoice(x, x.treasurer.id, treasurerInvoice.id)).toMatchObject({
      status: "credited",
      reminderFeeMinor: 0,
      balanceMinor: 0,
    });

    // Without object storage there is no PDF to link to.
    const pdf = await api(
      x.member.id,
      "GET",
      `/clubs/${x.club.id}/fee-invoices/${memberInvoice.id}/pdf`,
    );
    expect(pdf.statusCode).toBe(503);
    expect(detail(pdf)).toBe("pdf_unavailable");
    const stranger = await buildPerson(s);
    const hidden = await api(
      stranger.id,
      "GET",
      `/clubs/${x.club.id}/fee-invoices/${memberInvoice.id}/pdf`,
    );
    expect(hidden.statusCode).toBe(404);
  });
});

async function register(x: Club, invoiceId: string, amountMinor: number): Promise<FeeInvoice> {
  const res = await api(
    x.treasurer.id,
    "POST",
    `/clubs/${x.club.id}/fee-invoices/${invoiceId}/payments`,
    { body: { amountMinor, paidOn: `${YEAR}-06-01` } },
  );
  expect(res.statusCode, res.body).toBe(201);
  return res.json<FeeInvoice>();
}

async function requestAmount(requestId: string): Promise<number> {
  const { rows } = await t.query<{ amount_minor: string }>(
    "admin",
    "SELECT amount_minor FROM payment_requests WHERE id = $1",
    [requestId],
  );
  return Number(rows[0]!.amount_minor);
}

describe("the leaders' view", () => {
  it("is off until the club turns it on; then the head coach sees paid or not, without amounts", async () => {
    const x = await club();
    const coach = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, coach.id, { membershipType: "supporting" });
    await s.memberships.addToGroup(x.club.ctx, x.groupId, coach.id, "head_coach");
    const { training } = await plans(x);
    await run(x, [training.id], { confirm: true, grouping: "per_person" });
    const url = `/clubs/${x.club.id}/groups/${x.groupId}/fees`;
    const off = await api(coach.id, "GET", url);
    expect(off.statusCode).toBe(403);
    expect(detail(off)).toBe("fees_leader_view_off");

    const on = await api(x.treasurer.id, "PUT", `/clubs/${x.club.id}/fee-settings`, {
      mfa: true,
      body: { bankAccount: null, reminderFeeMinor: null, terms: null, leaderView: true },
    });
    expect(on.json<FeeSettings>().leaderView).toBe(true);
    const childInvoice = (await invoices(x)).items.find((i) =>
      i.people.some((p) => p.id === x.child.id),
    )!;
    await api(
      x.treasurer.id,
      "POST",
      `/clubs/${x.club.id}/fee-invoices/${childInvoice.id}/payments`,
      {
        body: { amountMinor: childInvoice.totalMinor, paidOn: `${YEAR}-06-01` },
      },
    );
    const res = await api(coach.id, "GET", url);
    expect(res.statusCode, res.body).toBe(200);
    const view = res.json<GroupFees>();
    expect(view.items.map((i) => [i.person.id, i.state]).sort()).toEqual(
      [
        [x.child.id, "paid"],
        [x.sibling.id, "open"],
      ].sort(),
    );
    // Participants only: the coach is not listed.
    expect(view.counts).toEqual({ paid: 1, open: 1, overdue: 0, none: 0 });
    expect(JSON.stringify(view)).not.toContain("Minor");
    // A member of the team does not see it.
    expect((await api(x.parent.id, "GET", url)).statusCode).toBe(403);
  });
});

describe("the member register", () => {
  it("shows this year's membership fee as paid or not to those who may read fees", async () => {
    const x = await club();
    const now = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/fee-plans`, {
      body: {
        name: "Medlemsavgift i år",
        kind: "membership",
        targets: { membershipTypes: ["active"] },
        amountMinor: 30_000,
        period: { kind: "dates", startsOn: `${YEAR}-01-01`, endsOn: `${YEAR}-12-31` },
      },
    });
    expect(now.statusCode, now.body).toBe(201);
    const today = new Date().toISOString().slice(0, 10);
    const res = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/invoice-runs`, {
      body: {
        name: "Medlemsavgift",
        planIds: [now.json<FeePlan>().id],
        onDate: today,
        grouping: "per_person",
        confirm: true,
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    const paid = (await invoices(x)).items.find((i) => i.people.some((p) => p.id === x.member.id))!;
    await register(x, paid.id, paid.totalMinor);

    const secretary = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, secretary.id, { membershipType: "supporting" });
    await s.roles.assignRole(x.club.ctx, secretary.id, "secretary");
    const register_ = async (personId: string) => {
      const page = await api(personId, "GET", `/clubs/${x.club.id}/members?limit=50`);
      expect(page.statusCode, page.body).toBe(200);
      return new Map(
        page.json<RegisterPage>().items.map((m) => [m.person.id, m.membershipFee] as const),
      );
    };
    const seen = await register_(x.treasurer.id);
    expect(seen.get(x.member.id)).toBe("paid");
    expect(seen.get(x.child.id)).toBe("open");
    // A supporting member has no active membership fee.
    expect(seen.get(secretary.id)).toBe("none");
    // The board sees the register, not the fees.
    const board = await register_(secretary.id);
    expect(board.get(x.member.id)).toBeUndefined();
  });
});

describe("leaving and deleting the account", () => {
  it("an open invoice the person pays is money owed until it is paid", async () => {
    const x = await club();
    const { membership } = await plans(x);
    await run(x, [membership.id], { confirm: true, grouping: "per_person" });
    const own = (await invoices(x)).items.find((i) => i.payer.id === x.member.id)!;
    const owed = [{ code: "outstanding_invoices", count: 1, contactRole: "treasurer" }];
    expect((await s.leaving.preview(actor(x.member.id, x.club.id), x.member.id)).blockers).toEqual(
      owed,
    );
    // Deleting the account asks without the club's context.
    expect((await s.erasure.deletionPreview(actor(x.member.id))).blockers).toEqual([
      expect.objectContaining(owed[0]),
    ]);
    // The children's invoices are their parent's, not theirs.
    expect((await s.leaving.preview(actor(x.parent.id, x.club.id), x.child.id)).blockers).toEqual(
      [],
    );
    await register(x, own.id, own.totalMinor);
    expect((await s.leaving.preview(actor(x.member.id, x.club.id), x.member.id)).blockers).toEqual(
      [],
    );
    expect((await s.erasure.deletionPreview(actor(x.member.id))).blockers).toEqual([]);
  });
});

describe("the family's view and isolation", () => {
  it("the parent sees the children's invoices; others and other clubs do not", async () => {
    const x = await club();
    const { membership } = await plans(x);
    await run(x, [membership.id], { confirm: true });
    const parentInvoice = (await invoices(x)).items.find((i) => i.payer.id === x.parent.id)!;

    const mine = await api(x.parent.id, "GET", "/me/fees");
    expect(mine.statusCode, mine.body).toBe(200);
    expect(mine.json<FeeInvoicePage>().items.map((i) => i.id)).toEqual([parentInvoice.id]);
    const own = await api(x.member.id, "GET", "/me/fees");
    expect(own.json<FeeInvoicePage>().items).toHaveLength(1);
    expect(own.json<FeeInvoicePage>().items[0]!.payer.id).toBe(x.member.id);

    expect(
      (await api(x.member.id, "GET", `/clubs/${x.club.id}/fee-invoices/${parentInvoice.id}`))
        .statusCode,
    ).toBe(404);
    const other = await club();
    expect(
      (await api(other.treasurer.id, "GET", `/clubs/${x.club.id}/fee-invoices/${parentInvoice.id}`))
        .statusCode,
    ).toBe(404);
    expect(
      (await api(other.treasurer.id, "GET", `/clubs/${x.club.id}/fee-invoices`)).statusCode,
    ).toBe(404);
  });
});
