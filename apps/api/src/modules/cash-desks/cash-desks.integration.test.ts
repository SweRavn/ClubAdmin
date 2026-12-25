// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks through the HTTP API (P3.8): the treasurer creates a
// desk (second factor) with an opening balance and the pack's categories;
// the team manager records deposits and costs (numbers L-n, a running
// balance equal to the sum of the entries, an idempotency key, receipts or
// an explanation), posted in series K with the group's cost centre; two
// entries at once; reversals (own on the day, else the treasurer with a
// second factor); a contribution previewed, confirmed twice (one set of
// requests), paid through the fake provider (series B, money held for the
// desk), a payment racing a cancellation, a reminder once a day, a refund;
// transfers of held money and between a desk and the club; a
// reconciliation never by someone who recorded entries in the period; the
// overview, the CSV export without names, the families' summary when
// shared; closing at zero; another club's treasurer gets 404.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  CashDesk,
  CashDeskCategoryList,
  CashDeskContribution,
  CashDeskContributionPreview,
  CashDeskEntry,
  CashDeskEntryPage,
  CashDeskFamilySummary,
  CashDeskOverview,
  CashDeskReconciliation,
  CashDeskTransfer,
  GroupCashDesk,
  PaymentRequest,
} from "@laganda/shared";
import { localDate } from "@laganda/shared";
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
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "GKtest",
    S3_SECRET_ACCESS_KEY: "test-secret",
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

const YEAR = new Date().getUTCFullYear();
// The clubs' (Swedish) date, as the service dates entries: around midnight UTC
// is another day there.
const today = () => localDate(new Date(), "Europe/Stockholm");

interface Club {
  club: BuiltClub;
  groupId: string;
  keeper: BuiltPerson;
  coach: BuiltPerson;
  member: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  treasurer: BuiltPerson;
}

/**
 * A club with a team (its team manager keeps the desk, its head coach
 * reads it), an adult member and a parent's child in the team, a
 * treasurer, the fake provider and books kept by accrual.
 */
async function club(books = true): Promise<Club> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["finance", "payments", "accounting"]);
  const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async () => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    return person;
  };
  const keeper = await join();
  await s.memberships.addToGroup(club.ctx, group.id, keeper.id, "team_manager");
  const coach = await join();
  await s.memberships.addToGroup(club.ctx, group.id, coach.id, "head_coach");
  const member = await join();
  await s.memberships.addToGroup(club.ctx, group.id, member.id);
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Elsa",
    familyName: parent.familyName,
    birthDate: "2017-03-01",
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group.id, child.id);
  const treasurer = await join();
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  const plugin = await api(
    club.manager.id,
    "PUT",
    `/clubs/${club.id}/plugins/dev.laganda.fake-payments`,
    { body: { enabled: true }, mfa: true },
  );
  expect(plugin.statusCode, plugin.body).toBe(204);
  if (books) {
    const enabled = await api(treasurer.id, "POST", `/clubs/${club.id}/accounting/enable`, {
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
    expect(enabled.statusCode, enabled.body).toBe(201);
  }
  return { club, groupId: group.id, keeper, coach, member, parent, child, treasurer };
}

async function desk(x: Club, body: Record<string, unknown> = {}): Promise<CashDesk> {
  const res = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/cash-desks`, {
    body: { groupId: x.groupId, holding: "own_account", ...body },
    mfa: true,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<CashDesk>();
}

async function categories(x: Club): Promise<CashDeskCategoryList["items"]> {
  const res = await api(x.treasurer.id, "GET", `/clubs/${x.club.id}/cash-desk-categories`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<CashDeskCategoryList>().items;
}

const category = (list: CashDeskCategoryList["items"], key: string) =>
  list.find((c) => c.packKey === key)!.id;

async function record(
  x: Club,
  deskId: string,
  body: Record<string, unknown>,
  personId = x.keeper.id,
): Promise<CashDeskEntry> {
  const res = await api(personId, "POST", `/clubs/${x.club.id}/cash-desks/${deskId}/entries`, {
    body: { date: today(), text: "Kiosk", ...body },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<CashDeskEntry>();
}

/** The desk's balance and held money, and the sum of its entries. */
async function ledger(deskId: string) {
  const { rows } = await t.query<{ balance: string; held: string; sum: string; n: number }>(
    "admin",
    `SELECT d.balance_minor AS balance, d.held_minor AS held,
       (SELECT coalesce(sum(amount_minor), 0) FROM cash_desk_entries WHERE desk_id = d.id) AS sum,
       (SELECT count(*)::int FROM cash_desk_entries WHERE desk_id = d.id) AS n
     FROM cash_desks d WHERE d.id = $1`,
    [deskId],
  );
  const r = rows[0]!;
  return { balance: Number(r.balance), held: Number(r.held), sum: Number(r.sum), n: r.n };
}

async function vouchers(clubId: string, source: string) {
  const { rows } = await t.query<{ code: string; centres: number }>(
    "admin",
    `SELECT s.code, (SELECT count(*)::int FROM accounting_voucher_lines l
         WHERE l.voucher_id = v.id AND l.cost_centre_id IS NOT NULL) AS centres
     FROM accounting_vouchers v JOIN accounting_series s ON s.id = v.series_id
     WHERE v.club_id = $1 AND v.source = $2 ORDER BY v.created_at`,
    [clubId, source],
  );
  return rows;
}

describe("desks and entries", () => {
  it("creates a desk with an opening balance, records and posts entries", async () => {
    const x = await club();
    const url = `/clubs/${x.club.id}/cash-desks`;
    // A second factor, and only the treasurer.
    const noMfa = await api(x.treasurer.id, "POST", url, {
      body: { groupId: x.groupId, holding: "own_account" },
    });
    expect(noMfa.statusCode).toBe(403);
    expect(
      (
        await api(x.keeper.id, "POST", url, {
          body: { groupId: x.groupId, holding: "own_account" },
          mfa: true,
        })
      ).statusCode,
    ).toBe(403);
    const d = await desk(x, { openingBalanceMinor: 420_000, openingDate: `${YEAR}-01-01` });
    expect(d).toMatchObject({ name: "F2017", balanceMinor: 420_000, currency: "SEK" });
    const again = await api(x.treasurer.id, "POST", url, {
      body: { groupId: x.groupId, holding: "cash" },
      mfa: true,
    });
    expect([again.statusCode, detail(again)]).toEqual([409, "cash_desk_exists"]);

    const list = await categories(x);
    expect(list).toHaveLength(11);
    const kiosk = category(list, "income.sales");
    const cups = category(list, "cost.cups");

    // A cost with the wrong kind of category is refused.
    const wrong = await api(x.keeper.id, "POST", `${url}/${d.id}/entries`, {
      body: { kind: "cost", date: today(), amountMinor: 100, categoryId: kiosk, text: "x" },
    });
    expect([wrong.statusCode, detail(wrong)]).toEqual([400, "cash_desk_category_invalid"]);

    const key = "01900000-0000-7000-8000-0000000000aa";
    const deposit = await record(x, d.id, {
      kind: "deposit",
      amountMinor: 185_000,
      categoryId: kiosk,
      idempotencyKey: key,
    });
    expect(deposit).toMatchObject({
      label: "L-2",
      amountMinor: 185_000,
      receiptStatus: "not_needed",
    });
    // The app sends it again (no network answer): the first entry comes back.
    const repeat = await record(x, d.id, {
      kind: "deposit",
      amountMinor: 185_000,
      categoryId: kiosk,
      idempotencyKey: key,
    });
    expect(repeat.id).toBe(deposit.id);
    const cost = await record(x, d.id, {
      kind: "cost",
      amountMinor: 110_000,
      categoryId: cups,
      text: "Avslutning",
    });
    expect(cost).toMatchObject({
      label: "L-3",
      amountMinor: -110_000,
      receiptStatus: "missing",
      recordedBy: { id: x.keeper.id },
    });
    // The receipt is lost: an explanation instead, once.
    const explained = await api(x.keeper.id, "POST", `${url}/${d.id}/entries/${cost.id}/receipts`, {
      body: { explanation: "Kvittot kom bort; middag för laget." },
    });
    expect(explained.json<CashDeskEntry>()).toMatchObject({ receiptStatus: "explained" });

    expect(await ledger(d.id)).toMatchObject({ balance: 495_000, sum: 495_000, n: 3 });
    // Entries in series K with the group's cost centre; the opening is not posted.
    expect(await vouchers(x.club.id, "cash_desk_entry")).toEqual([
      { code: "K", centres: 1 },
      { code: "K", centres: 1 },
    ]);

    // The head coach reads the ledger but does not keep it.
    const page = await api(x.coach.id, "GET", `${url}/${d.id}/entries`);
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json<CashDeskEntryPage>().items.map((e) => e.label)).toEqual(["L-3", "L-2", "L-1"]);
    const missing = await api(x.coach.id, "GET", `${url}/${d.id}/entries?missingReceipt=true`);
    expect(missing.json<CashDeskEntryPage>().items).toEqual([]);
    // One entry, from its voucher (P3.9).
    const second = page.json<CashDeskEntryPage>().items[1]!;
    const one = await api(x.coach.id, "GET", `${url}/${d.id}/entries?entryId=${second.id}`);
    expect(one.json<CashDeskEntryPage>().items.map((e) => e.id)).toEqual([second.id]);
    expect(
      (
        await api(x.coach.id, "POST", `${url}/${d.id}/entries`, {
          body: { kind: "deposit", date: today(), amountMinor: 1, categoryId: kiosk, text: "x" },
        })
      ).statusCode,
    ).toBe(403);
    // The group's page: balance, the period's totals per category.
    const group = await api(x.coach.id, "GET", `/clubs/${x.club.id}/groups/${x.groupId}/cash-desk`);
    expect(group.statusCode, group.body).toBe(200);
    const view = group.json<GroupCashDesk>();
    expect(view).toMatchObject({ canManage: false, desk: { balanceMinor: 495_000 } });
    expect(view.totals.find((c) => c.categoryId === kiosk)?.totalMinor).toBe(185_000);
    expect(view.totals.find((c) => c.categoryId === cups)?.totalMinor).toBe(110_000);

    // Another club's treasurer: the desk does not exist.
    const other = await club(false);
    expect((await api(other.treasurer.id, "GET", `${url}/${d.id}/entries`)).statusCode).toBe(404);
    expect(
      (await api(other.treasurer.id, "GET", `/clubs/${x.club.id}/cash-desks`)).statusCode,
    ).toBe(404);
  });

  it("keeps the balance equal to the sum when entries are recorded at once", async () => {
    const x = await club(false);
    const d = await desk(x);
    const kiosk = category(await categories(x), "income.sales");
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        record(x, d.id, { kind: "deposit", amountMinor: 1_000 + i, categoryId: kiosk }),
      ),
    );
    expect(results.map((e) => e.number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await ledger(d.id)).toMatchObject({ balance: 6_015, sum: 6_015, n: 6 });
  });

  it("reverses: the keeper's own on the day, anything else the treasurer with MFA", async () => {
    const x = await club();
    const d = await desk(x);
    const kiosk = category(await categories(x), "income.sales");
    const url = `/clubs/${x.club.id}/cash-desks/${d.id}/entries`;
    const mine = await record(x, d.id, { kind: "deposit", amountMinor: 5_000, categoryId: kiosk });
    const reversed = await api(x.keeper.id, "POST", `${url}/${mine.id}/reversal`, {
      body: { reason: "Fel belopp" },
    });
    expect(reversed.statusCode, reversed.body).toBe(201);
    expect(reversed.json<CashDeskEntry>()).toMatchObject({
      kind: "reversal",
      amountMinor: -5_000,
      reversesEntryId: mine.id,
    });
    const twice = await api(x.keeper.id, "POST", `${url}/${mine.id}/reversal`, {
      body: { reason: "Igen" },
    });
    expect([twice.statusCode, detail(twice)]).toEqual([409, "cash_desk_entry_not_reversible"]);
    expect(await vouchers(x.club.id, "cash_desk_reversal")).toEqual([{ code: "K", centres: 1 }]);

    // Another keeper's entry: the treasurer, with a second factor.
    const other = await record(
      x,
      d.id,
      { kind: "deposit", amountMinor: 2_000, categoryId: kiosk },
      x.treasurer.id,
    );
    const byKeeper = await api(x.keeper.id, "POST", `${url}/${other.id}/reversal`, {
      body: { reason: "x" },
    });
    expect([byKeeper.statusCode, detail(byKeeper)]).toEqual([
      403,
      "cash_desk_reversal_not_allowed",
    ]);
    const entries = await api(x.treasurer.id, "GET", `${url}`);
    expect(entries.json<CashDeskEntryPage>().items[0]).toMatchObject({ id: other.id });
    const page = entries.json<CashDeskEntryPage>().items;
    expect(page.find((e) => e.id === mine.id)?.reversedByEntryId).toBe(
      reversed.json<CashDeskEntry>().id,
    );
    expect(await ledger(d.id)).toMatchObject({ balance: 2_000, sum: 2_000 });
  });
});

describe("contributions", () => {
  async function contribute(x: Club, deskId: string, body: Record<string, unknown>) {
    return api(x.keeper.id, "POST", `/clubs/${x.club.id}/cash-desks/${deskId}/contributions`, {
      body: { title: "Cup i Göteborg", amountMinor: 30_000, dueDate: `${YEAR + 1}-01-31`, ...body },
    });
  }
  async function requestOf(shareId: string) {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT payment_request_id AS id FROM cash_desk_contribution_shares WHERE id = $1",
      [shareId],
    );
    return rows[0]!.id;
  }

  it("previews, confirms once, is paid, held, refunded and cancelled", async () => {
    const x = await club();
    const d = await desk(x);
    const preview = await contribute(x, d.id, {});
    expect(preview.statusCode, preview.body).toBe(200);
    const p = preview.json<CashDeskContributionPreview>();
    expect(p.contributionId).toBeNull();
    // The participants: the adult member and the child (the leaders do not take part).
    expect(p.recipients.map((r) => r.person.id).sort()).toEqual([x.member.id, x.child.id].sort());
    expect(p).toMatchObject({ withoutPayer: [], hidden: 0, totalMinor: 60_000 });
    const { rows: none } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM payment_requests WHERE club_id = $1",
      [x.club.id],
    );
    expect(none[0]!.n).toBe(0);

    const key = "01900000-0000-7000-8000-0000000000bb";
    const [first, second] = await Promise.all([
      contribute(x, d.id, { confirm: true, idempotencyKey: key }),
      contribute(x, d.id, { confirm: true, idempotencyKey: key }),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    const id = first.json<CashDeskContributionPreview>().contributionId!;
    expect(second.json<CashDeskContributionPreview>().contributionId).toBe(id);
    const { rows: requests } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM payment_requests WHERE club_id = $1 AND purpose = 'cash_desk_contribution'",
      [x.club.id],
    );
    expect(requests[0]!.n).toBe(2);

    const url = `/clubs/${x.club.id}/cash-desks/${d.id}/contributions/${id}`;
    const shares = (await api(x.coach.id, "GET", url)).json<CashDeskContribution>().shareList;
    const childShare = shares.find((s) => s.person.id === x.child.id)!;
    const memberShare = shares.find((s) => s.person.id === x.member.id)!;

    // The parent pays for the child with the fake provider.
    const started = await api(
      x.parent.id,
      "POST",
      `/clubs/${x.club.id}/payment-requests/${await requestOf(childShare.id)}/payments`,
      { body: { method: "fake" } },
    );
    expect(started.statusCode, started.body).toBe(201);
    // A payment under way: the share cannot be cancelled.
    const racing = await api(x.keeper.id, "POST", `${url}/cancellations`, {
      body: { shareId: childShare.id, reason: "Skadad" },
    });
    expect([racing.statusCode, detail(racing)]).toEqual([409, "cash_desk_share_paid"]);
    const paymentId = started.json<PaymentRequest>().payment!.id;
    const refreshed = await api(
      x.parent.id,
      "POST",
      `/clubs/${x.club.id}/payments/${paymentId}/refresh`,
      {
        body: {},
      },
    );
    expect(refreshed.json<PaymentRequest>()).toMatchObject({ status: "paid" });
    // The contribution entry, money held for the desk (own account), series B.
    expect(await ledger(d.id)).toMatchObject({ balance: 30_000, held: 30_000, sum: 30_000, n: 1 });
    expect(await vouchers(x.club.id, "cash_desk_contribution")).toEqual([
      { code: "B", centres: 1 },
    ]);
    const entries = await api(x.keeper.id, "GET", `/clubs/${x.club.id}/cash-desks/${d.id}/entries`);
    expect(entries.json<CashDeskEntryPage>().items[0]).toMatchObject({
      kind: "contribution",
      person: { id: x.child.id },
      contributionId: id,
    });

    // One reminder a day.
    const reminded = await api(x.keeper.id, "POST", `${url}/reminders`, { body: {} });
    expect(reminded.json()).toEqual({ reminded: 1 });
    const again = await api(x.keeper.id, "POST", `${url}/reminders`, { body: {} });
    expect([again.statusCode, detail(again)]).toEqual([409, "cash_desk_reminded_today"]);

    // The member's share is cancelled with a reason only the keepers see.
    const cancelled = await api(x.keeper.id, "POST", `${url}/cancellations`, {
      body: { shareId: memberShare.id, reason: "Ekonomiska skäl" },
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const view = cancelled.json<CashDeskContribution>();
    expect(view).toMatchObject({ status: "closed", paid: 1, cancelled: 1, open: 0 });
    expect(view.shareList.find((s) => s.id === memberShare.id)?.cancellationReason).toBe(
      "Ekonomiska skäl",
    );
    const asCoach = (await api(x.coach.id, "GET", url)).json<CashDeskContribution>();
    expect(asCoach.shareList.every((s) => s.cancellationReason === null)).toBe(true);

    // The treasurer refunds part of the payment: a reversal, less held.
    const refund = await api(
      x.treasurer.id,
      "POST",
      `/clubs/${x.club.id}/payments/${paymentId}/refunds`,
      {
        body: { amountMinor: 10_000, reason: "Cupen ställdes in" },
        mfa: true,
      },
    );
    expect(refund.statusCode, refund.body).toBe(201);
    expect(await ledger(d.id)).toMatchObject({ balance: 20_000, held: 20_000, sum: 20_000, n: 2 });

    // Held money moved to the desk's own account: the balance stays.
    const moved = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/cash-desk-transfers`, {
      body: {
        fromDeskId: null,
        toDeskId: d.id,
        amountMinor: 20_000,
        date: today(),
        text: "Swish",
        held: true,
      },
      mfa: true,
    });
    expect(moved.statusCode, moved.body).toBe(201);
    expect(moved.json<CashDeskTransfer>()).toMatchObject({ held: true, fromEntryId: null });
    expect(await ledger(d.id)).toMatchObject({ balance: 20_000, held: 0, n: 2 });
  });

  it("cancels a whole contribution; nobody to pay for a child without guardians", async () => {
    const x = await club(false);
    const d = await desk(x);
    const res = await contribute(x, d.id, { confirm: true });
    const id = res.json<CashDeskContributionPreview>().contributionId!;
    const url = `/clubs/${x.club.id}/cash-desks/${d.id}/contributions/${id}`;
    const cancelled = await api(x.keeper.id, "POST", `${url}/cancellations`, { body: {} });
    expect(cancelled.json<CashDeskContribution>()).toMatchObject({ status: "cancelled", open: 0 });
    const { rows } = await t.query<{ status: string }>(
      "admin",
      "SELECT DISTINCT status FROM payment_requests WHERE club_id = $1",
      [x.club.id],
    );
    expect(rows.map((r) => r.status)).toEqual(["cancelled"]);
    const remind = await api(x.keeper.id, "POST", `${url}/reminders`, { body: {} });
    expect([remind.statusCode, detail(remind)]).toEqual([409, "cash_desk_contribution_closed"]);
  });
});

describe("the treasurer", () => {
  it("transfers, reconciles, exports without names, shares the summary and closes", async () => {
    const x = await club();
    const d = await desk(x, { holding: "club_account" });
    const list = await categories(x);
    const kiosk = category(list, "income.sales");
    await record(x, d.id, {
      kind: "deposit",
      amountMinor: 50_000,
      categoryId: kiosk,
      payee: "Kiosken",
    });

    // The desk's surplus back to the club: one entry and one voucher.
    const back = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/cash-desk-transfers`, {
      body: {
        fromDeskId: d.id,
        toDeskId: null,
        amountMinor: 10_000,
        date: today(),
        text: "Överskott",
      },
      mfa: true,
    });
    expect(back.statusCode, back.body).toBe(201);
    expect(back.json<CashDeskTransfer>().fromEntryId).not.toBeNull();
    expect(await ledger(d.id)).toMatchObject({ balance: 40_000, sum: 40_000 });

    // The keeper may not reconcile; the treasurer did not record entries in the period.
    const reconUrl = `/clubs/${x.club.id}/cash-desks/${d.id}/reconciliations`;
    const body = { throughDate: today(), statementMinor: 39_000, note: "Kontoutdrag" };
    expect((await api(x.keeper.id, "POST", reconUrl, { body })).statusCode).toBe(403);
    // The transfer was recorded by the treasurer: someone else must reconcile.
    const own = await api(x.treasurer.id, "POST", reconUrl, { body });
    expect([own.statusCode, detail(own)]).toEqual([409, "cash_desk_reconciler_recorded"]);
    const second = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, second.id);
    await s.roles.assignRole(x.club.ctx, second.id, "treasurer");
    const done = await api(second.id, "POST", reconUrl, { body });
    expect(done.statusCode, done.body).toBe(201);
    expect(done.json<CashDeskReconciliation>()).toMatchObject({
      deskBalanceMinor: 40_000,
      differenceMinor: -1_000,
      by: { id: second.id },
    });
    // Entries on or before the reconciled date are refused.
    const late = await api(x.keeper.id, "POST", `/clubs/${x.club.id}/cash-desks/${d.id}/entries`, {
      body: { kind: "deposit", date: today(), amountMinor: 1, categoryId: kiosk, text: "x" },
    });
    expect([late.statusCode, detail(late)]).toEqual([409, "cash_desk_reconciled"]);

    const overview = await api(x.treasurer.id, "GET", `/clubs/${x.club.id}/cash-desks`);
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.json<CashDeskOverview>()).toMatchObject({
      items: [
        {
          desk: { id: d.id, balanceMinor: 40_000 },
          incomeMinor: 50_000,
          missingReceipts: 0,
          lastReconciliation: { differenceMinor: -1_000 },
        },
      ],
      totals: [{ currency: "SEK", balanceMinor: 40_000, desks: 1 }],
    });
    const csv = await api(
      x.treasurer.id,
      "GET",
      `/clubs/${x.club.id}/cash-desks/export?from=${YEAR}-01-01&to=${YEAR}-12-31`,
    );
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain("L-1");
    expect(csv.body).toContain("500.00");
    for (const p of [x.keeper, x.treasurer, second]) expect(csv.body).not.toContain(p.familyName);

    // The families' summary: only when shared.
    const summaryUrl = `/clubs/${x.club.id}/groups/${x.groupId}/cash-desk/summary`;
    expect((await api(x.parent.id, "GET", summaryUrl)).statusCode).toBe(404);
    const shared = await api(x.treasurer.id, "PATCH", `/clubs/${x.club.id}/cash-desks/${d.id}`, {
      body: { sharesSummary: true },
      mfa: true,
    });
    expect(shared.statusCode, shared.body).toBe(200);
    const summary = await api(x.parent.id, "GET", summaryUrl);
    expect(summary.statusCode, summary.body).toBe(200);
    expect(summary.json<CashDeskFamilySummary>()).toMatchObject({ balanceMinor: 40_000 });
    expect(summary.body).not.toContain(x.keeper.id);
  });

  it("closes a desk at a zero balance; a closed desk is read only", async () => {
    const x = await club(false);
    const d = await desk(x);
    const kiosk = category(await categories(x), "income.sales");
    await record(x, d.id, { kind: "deposit", amountMinor: 1_000, categoryId: kiosk });
    const close = () =>
      api(x.treasurer.id, "PATCH", `/clubs/${x.club.id}/cash-desks/${d.id}`, {
        body: { status: "closed" },
        mfa: true,
      });
    const refused = await close();
    expect([refused.statusCode, detail(refused)]).toEqual([409, "cash_desk_not_empty"]);
    const empty = await api(x.treasurer.id, "POST", `/clubs/${x.club.id}/cash-desk-transfers`, {
      body: { fromDeskId: d.id, toDeskId: null, amountMinor: 1_000, date: today(), text: "Stängs" },
      mfa: true,
    });
    expect(empty.statusCode, empty.body).toBe(201);
    const closed = await close();
    expect(closed.statusCode, closed.body).toBe(200);
    expect(closed.json<CashDesk>()).toMatchObject({ status: "closed", balanceMinor: 0 });
    const late = await api(x.keeper.id, "POST", `/clubs/${x.club.id}/cash-desks/${d.id}/entries`, {
      body: { kind: "deposit", date: today(), amountMinor: 1, categoryId: kiosk, text: "x" },
    });
    expect([late.statusCode, detail(late)]).toEqual([409, "cash_desk_closed"]);
    const read = await api(x.coach.id, "GET", `/clubs/${x.club.id}/cash-desks/${d.id}/entries`);
    expect(read.statusCode).toBe(200);
  });
});
