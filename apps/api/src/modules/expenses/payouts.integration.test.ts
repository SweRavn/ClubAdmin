// SPDX-License-Identifier: AGPL-3.0-only
// Purchase claims and paying claims through the API (P3.9, ADR 0048): a
// purchase with an explanation, for a group or the club, posted in series D
// when approved and paid; a claim charged to the team's desk; payout
// accounts sealed, masked and audited; batches previewed and made, never
// with one's own claim, paid by pain.001 or by hand, marked paid once;
// cancelled ones free their claims; payouts through the fake provider;
// another club's treasurer gets 404.

import { mod10CheckDigit } from "@laganda/country-packs";
import type {
  CashDesk,
  ExpenseClaimPage,
  MyPayoutAccount,
  PayoutBatch,
  PayoutBatchPage,
  PayoutBatchPreview,
  PayoutPaymentList,
} from "@laganda/shared";
import { localDate, uuidv7 } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { actor, buildClub } from "../../testing/builders.ts";
import { type ApiResponse, detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  approve,
  claimPurchase,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  putAccount,
} from "../../testing/money.ts";

const c = useConcurrencyTest();
const today = () => localDate(new Date(), "Europe/Stockholm");
const failed = (res: ApiResponse) => [res.statusCode, detailOf(res)];

async function preview(
  x: MoneyClub,
  body: Record<string, unknown>,
  by = x.treasurer.id,
): Promise<ApiResponse> {
  return c.api(by, "POST", `${x.url}/payout-batches`, { body, mfa: true });
}
async function batchOf(x: MoneyClub, claimIds: string[], method: string): Promise<PayoutBatch> {
  const res = await preview(x, { method, claimIds, confirm: true });
  expect(res.statusCode, res.body).toBeLessThan(300);
  const made = res.json<PayoutBatchPreview>().batch!;
  return (await c.api(x.treasurer.id, "GET", `${x.url}/payout-batches/${made.id}`)).json();
}
const mine = async (personId: string) =>
  (await c.api(personId, "GET", "/me/expense-claims")).json<ExpenseClaimPage>().items;

describe("purchase claims", () => {
  it("needs a receipt or an explanation, a day in the past and a category of the club", async () => {
    const x = await moneyClub(c);
    const { categories } = (
      await c.api(x.keeper.id, "GET", `/me/expense-claims/claimable?clubId=${x.club.id}`)
    ).json<{ categories: { id: string }[] }>();
    const line = {
      spentOn: today(),
      description: "Bollar",
      amountMinor: 100,
      categoryId: categories[0]!.id,
    };
    const post = (body: Record<string, unknown>) =>
      c.api(x.keeper.id, "POST", "/me/expense-claims", {
        body: { kind: "purchase", clubId: x.club.id, groupId: x.groupId, ...body },
      });
    expect((await post({ lines: [line] })).statusCode).toBe(400);
    const explanation = "Kvittot försvann";
    expect(
      failed(await post({ explanation, lines: [{ ...line, spentOn: "2999-01-01" }] })),
    ).toEqual([400, "claim_date_invalid"]);
    expect(failed(await post({ explanation, lines: [{ ...line, categoryId: uuidv7() }] }))).toEqual(
      [400, "claim_category_invalid"],
    );
    expect(failed(await post({ lines: [line], receiptDocumentIds: [uuidv7()] }))).toEqual([
      400,
      "claim_receipt_invalid",
    ]);
    // The same key gives the same claim (the app sends it again after being offline).
    const idempotencyKey = uuidv7();
    const once = await post({ explanation, lines: [line], idempotencyKey });
    const twice = await post({ explanation, lines: [line], idempotencyKey });
    expect([once.statusCode, twice.statusCode]).toEqual([201, 201]);
    expect(twice.json()).toEqual(once.json());
  });

  it("is posted when approved, and again when paid by hand (accrual)", async () => {
    const x = await moneyClub(c);
    const id = await claimPurchase(c, x, x.keeper.id);
    await approve(c, x, id, x.treasurer.id);
    const approved = await accountsOf(c.t, x.club.id, ["expense_claim"]);
    expect(approved["2891"]).toBe(-64_900);
    expect(Object.values(approved).reduce((a, b) => a + b, 0)).toBe(0);
    // One factor is not enough to say that money left the club; nor is attesting for a group.
    const url = `${x.url}/expense-claims/${id}/paid`;
    const body = { paidOn: today(), note: "Swish från lagkassans telefon" };
    expect((await c.api(x.treasurer.id, "POST", url, { body })).statusCode).toBe(403);
    expect((await c.api(x.coach.id, "POST", url, { body, mfa: true })).statusCode).toBe(403);
    const paid = await c.api(x.treasurer.id, "POST", url, { body, mfa: true });
    expect(paid.statusCode, paid.body).toBeLessThan(300);
    expect(failed(await c.api(x.treasurer.id, "POST", url, { body, mfa: true }))).toEqual([
      409,
      "claim_not_payable",
    ]);
    expect(await accountsOf(c.t, x.club.id, ["expense_claim_payment"])).toEqual({
      "1930": -64_900,
      "2891": 64_900,
    });
    expect((await mine(x.keeper.id))[0]).toMatchObject({ status: "paid", paidOn: today() });
    expect(await clubAuditOf(c.t, x.club.id)).toContain("expense.claim.paid");
  });

  it("with the cash method the costs are posted when paid; without books nothing fails", async () => {
    const cash = await moneyClub(c, { books: "cash" });
    const id = await claimPurchase(c, cash, cash.keeper.id, { group: false });
    await approve(c, cash, id, cash.treasurer.id);
    expect(await accountsOf(c.t, cash.club.id, ["expense_claim"])).toEqual({});
    const pay = (x: MoneyClub, claimId: string) =>
      c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${claimId}/paid`, {
        body: { paidOn: today(), note: "Kontant", from: "cash" },
        mfa: true,
      });
    expect((await pay(cash, id)).statusCode).toBeLessThan(300);
    const posted = await accountsOf(c.t, cash.club.id, ["expense_claim_payment"]);
    expect(posted["1910"]).toBe(-64_900);
    expect(posted["2891"]).toBeUndefined();
    const none = await moneyClub(c, { books: null });
    const free = await claimPurchase(c, none, none.keeper.id);
    await approve(c, none, free, none.treasurer.id);
    expect((await pay(none, free)).statusCode).toBeLessThan(300);
  });

  it("charged to the team's desk writes its cost once it is paid", async () => {
    const x = await moneyClub(c);
    const made = await c.api(x.treasurer.id, "POST", `${x.url}/cash-desks`, {
      body: {
        groupId: x.groupId,
        holding: "club_account",
        openingBalanceMinor: 100_000,
        openingDate: `${new Date().getUTCFullYear()}-01-01`,
      },
      mfa: true,
    });
    expect(made.statusCode, made.body).toBe(201);
    const deskId = made.json<CashDesk>().id;
    const id = await claimPurchase(c, x, x.keeper.id);
    await approve(c, x, id, x.treasurer.id, { chargeCashDesk: true });
    const desk = async () =>
      (await c.api(x.keeper.id, "GET", `${x.url}/cash-desks/${deskId}`)).json<CashDesk>();
    expect((await desk()).balanceMinor).toBe(100_000);
    await c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${id}/paid`, {
      body: { paidOn: today(), note: "Överfört" },
      mfa: true,
    });
    expect((await desk()).balanceMinor).toBe(35_100);
    const { rows } = await c.t.query<{ n: number; amount: number }>(
      "admin",
      "SELECT count(*)::int AS n, sum(amount_minor)::int AS amount FROM cash_desk_entries WHERE claim_id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ n: 1, amount: -64_900 });
  });
});

describe("payout accounts", () => {
  it("are sealed, masked, checked and need a second factor; changes are told and audited", async () => {
    const x = await moneyClub(c);
    const url = `/me/payout-accounts/${x.club.id}`;
    const body = { kind: "bankgiro", number: "5050-1055", holder: "Bo Testsson" };
    expect((await c.api(x.keeper.id, "PUT", url, { body })).statusCode).toBe(403);
    expect(failed(await putAccount(c, x, x.keeper.id, "5050-1056"))).toEqual([
      400,
      "payout_account_invalid",
    ]);
    const put = await putAccount(c, x, x.keeper.id);
    expect(put.statusCode, put.body).toBe(200);
    expect(put.body).not.toContain("50501055");
    expect(put.json<MyPayoutAccount>().account).toMatchObject({
      kind: "bankgiro",
      lastDigits: "1055",
    });
    const { rows } = await c.t.query<Record<string, unknown>>(
      "admin",
      "SELECT * FROM expense_payout_accounts WHERE person_id = $1",
      [x.keeper.id],
    );
    const stored = JSON.stringify(rows);
    expect(stored).not.toMatch(/5050-?1055|Testsson/);
    const { rows: history } = await c.t.query<{ row: string }>(
      "admin",
      "SELECT row_to_json(h)::text AS row FROM history.record_changes h WHERE table_name LIKE '%expense_payout_accounts'",
    );
    expect(history.length).toBeGreaterThan(0);
    const { rows: sealed } = await c.t.query<{ n: string; h: string }>(
      "admin",
      "SELECT number_encrypted AS n, holder_encrypted AS h FROM expense_payout_accounts",
    );
    for (const { row } of history) {
      for (const s of sealed) expect(row.includes(s.n) || row.includes(s.h)).toBe(false);
    }
    const { rows: events } = await c.t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'expense_payout_account.changed' AND payload->>'personId' = $1",
      [x.keeper.id],
    );
    expect(events).toHaveLength(1);
    expect((await c.api(x.keeper.id, "DELETE", url, { mfa: true })).statusCode).toBeLessThan(300);
    expect((await c.api(x.keeper.id, "GET", url)).json<MyPayoutAccount>().account).toBeNull();
    expect(await clubAuditOf(c.t, x.club.id)).toEqual(
      expect.arrayContaining(["expense.payout_account.changed", "expense.payout_account.deleted"]),
    );
    // Someone outside the club has no account there.
    const outsider = await buildClub(c.s);
    expect((await putAccount(c, x, outsider.manager.id)).statusCode).toBe(404);
  });
});

describe("payout batches", () => {
  it("previews without writing, leaves out one's own claims and pays with one file", async () => {
    const x = await moneyClub(c);
    const first = await claimPurchase(c, x, x.keeper.id, { amountMinor: 10_001 });
    const second = await claimPurchase(c, x, x.keeper.id, { amountMinor: 20_002, group: false });
    const third = await claimPurchase(c, x, x.coach.id, { amountMinor: 30_003 });
    const own = await claimPurchase(c, x, x.treasurer.id, { amountMinor: 500 });
    for (const id of [first, second, third]) await approve(c, x, id, x.treasurer.id);
    await approve(c, x, own, x.other.id);
    const seen = await preview(x, { method: "bank_file" });
    expect(seen.statusCode, seen.body).toBeLessThan(300);
    expect(seen.json<PayoutBatchPreview>()).toMatchObject({
      batch: null,
      totalMinor: 60_006,
      ownClaims: 1,
      more: false,
    });
    expect(seen.json<PayoutBatchPreview>().payments.map((p) => p.notes)).toEqual([
      ["no_account"],
      ["no_account"],
    ]);
    const all = { method: "bank_file", claimIds: [first, second, third], confirm: true };
    expect(failed(await preview(x, all))).toEqual([409, "payout_account_missing"]);
    await putAccount(c, x, x.keeper.id);
    await putAccount(c, x, x.coach.id, "5805-6201", "Åsa & Co <x>");
    // One's own claim is never in a batch one makes.
    const withOwn = await preview(x, { ...all, claimIds: [first, own] });
    expect([withOwn.statusCode, detailOf(withOwn)]).toEqual([403, "claim_own"]);
    const batch = await batchOf(x, all.claimIds, "bank_file");
    expect(batch).toMatchObject({
      label: "UB-1",
      status: "draft",
      totalMinor: 60_006,
      paymentCount: 2,
      canPay: true,
    });
    const fileUrl = `${x.url}/payout-batches/${batch.id}/file`;
    expect((await c.api(x.treasurer.id, "GET", fileUrl)).statusCode).toBe(403);
    expect((await c.api(x.club.manager.id, "GET", fileUrl, { mfa: true })).statusCode).toBe(403);
    const file = await c.api(x.treasurer.id, "GET", fileUrl, { mfa: true });
    expect(file.statusCode, file.body).toBe(200);
    const xml = file.body;
    expect(xml).toContain("urn:iso:std:iso:20022:tech:xsd:pain.001.001.03");
    expect(xml).toContain("<NbOfTxs>2</NbOfTxs>");
    expect(xml).toContain("<CtrlSum>600.06</CtrlSum>");
    expect(xml).toMatch(/<InstdAmt Ccy="SEK">300\.03<\/InstdAmt>/);
    expect(xml).not.toContain("<x>");
    expect(xml).not.toContain(x.keeper.familyName);
    // The same file again: the same message to the bank.
    expect((await c.api(x.treasurer.id, "GET", fileUrl, { mfa: true })).body).toBe(xml);
    // The batch: for those who read the books too, the accounts masked.
    const page = await c.api(x.club.manager.id, "GET", `${x.url}/payout-batches`);
    expect(page.json<PayoutBatchPage>().items[0]).toMatchObject({ label: "UB-1", status: "sent" });
    const read = await c.api(x.club.manager.id, "GET", `${x.url}/payout-batches/${batch.id}`);
    expect(read.body).not.toMatch(/5050-?1055/);
    expect(read.json<PayoutBatch>().canPay).toBe(false);
    const paidUrl = `${x.url}/payout-batches/${batch.id}/paid`;
    const paid = { body: { paidOn: today() }, mfa: true };
    const done = await c.api(x.treasurer.id, "POST", paidUrl, paid);
    expect(done.statusCode, done.body).toBeLessThan(300);
    expect(done.json<PayoutBatch>()).toMatchObject({ status: "paid", paidOn: today() });
    expect(failed(await c.api(x.treasurer.id, "POST", paidUrl, paid))).toEqual([
      409,
      "payout_batch_closed",
    ]);
    expect(await accountsOf(c.t, x.club.id, ["expense_payout_batch"])).toEqual({
      "1930": -60_006,
      "2891": 60_006,
    });
    expect((await mine(x.keeper.id)).map((i) => i.status)).toEqual(["paid", "paid"]);
    expect(await clubAuditOf(c.t, x.club.id)).toEqual(
      expect.arrayContaining([
        "expense.payout_batch.created",
        "expense.payout_batch.sent",
        "expense.payout_file.downloaded",
        "expense.payout_batch.paid",
      ]),
    );
    const other = await buildClub(c.s);
    expect(
      (await c.api(other.manager.id, "GET", `${x.url}/payout-batches/${batch.id}`)).statusCode,
    ).toBe(404);
  });

  it("shows the full accounts in the manual list, each view audited; a changed account stops it", async () => {
    const x = await moneyClub(c);
    const id = await claimPurchase(c, x, x.keeper.id);
    await approve(c, x, id, x.treasurer.id);
    await putAccount(c, x, x.keeper.id);
    const batch = await batchOf(x, [id], "manual");
    const listUrl = `${x.url}/payout-batches/${batch.id}/payment-list`;
    expect((await c.api(x.treasurer.id, "GET", listUrl)).statusCode).toBe(403);
    const list = await c.api(x.treasurer.id, "GET", listUrl, { mfa: true });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<PayoutPaymentList>().payments[0]).toMatchObject({
      amountMinor: 64_900,
      reference: "UB-1",
      account: { kind: "bankgiro", holder: "Bo Testsson" },
    });
    expect(await clubAuditOf(c.t, x.club.id)).toContain("expense.payment_list.viewed");
    await putAccount(c, x, x.keeper.id, "5805-6201");
    expect(failed(await c.api(x.treasurer.id, "GET", listUrl, { mfa: true }))).toEqual([
      409,
      "payout_account_changed",
    ]);
    // Cancelled, the claim is free for a new batch.
    const cancelled = await c.api(
      x.treasurer.id,
      "POST",
      `${x.url}/payout-batches/${batch.id}/cancellation`,
      { body: {}, mfa: true },
    );
    expect(cancelled.json<PayoutBatch>().status).toBe("cancelled");
    expect((await batchOf(x, [id], "manual")).label).toBe("UB-2");
    expect(failed(await preview(x, { method: "manual", claimIds: [id] }))).toEqual([
      409,
      "claim_in_batch",
    ]);
  });

  it("another holder pays a treasurer's claim; the claimant can neither read the list nor mark it", async () => {
    const x = await moneyClub(c);
    const id = await claimPurchase(c, x, x.treasurer.id);
    await approve(c, x, id, x.other.id);
    const made = await preview(x, { method: "manual", claimIds: [id], confirm: true }, x.other.id);
    expect(made.statusCode, made.body).toBeLessThan(300);
    const batchId = made.json<PayoutBatchPreview>().batch!.id;
    const paid = (by: string) =>
      c.api(by, "POST", `${x.url}/payout-batches/${batchId}/paid`, {
        body: { paidOn: today() },
        mfa: true,
      });
    expect(failed(await paid(x.treasurer.id))).toEqual([403, "claim_own"]);
    expect((await paid(x.other.id)).statusCode).toBeLessThan(300);
  });

  it("pays through the provider: paid once, a failed payout frees its claim", async () => {
    const x = await moneyClub(c);
    const good = await claimPurchase(c, x, x.keeper.id, { amountMinor: 12_345 });
    const bad = await claimPurchase(c, x, x.coach.id, { amountMinor: 777 });
    for (const id of [good, bad]) await approve(c, x, id, x.treasurer.id);
    const body = { method: "swish", claimIds: [good, bad], confirm: true };
    expect(failed(await preview(x, body))).toEqual([409, "payout_identity_missing"]);
    const identify = async (personId: string, phone: string, serial: string) => {
      const { rows } = await c.t.query<{ birth: string }>(
        "admin",
        "UPDATE people SET phone = $2 WHERE id = $1 RETURNING birth_date::text AS birth",
        [personId, phone],
      );
      const day = rows[0]!.birth.replaceAll("-", "");
      const number = `${day}${serial}${mod10CheckDigit(day.slice(2) + serial)}`;
      await c.s.people.updateProfile(actor(personId), personId, {
        personalIdentityNumber: { country: "SE", value: number },
      });
      return number;
    };
    const numbers = [
      await identify(x.keeper.id, "+46701234567", "980"),
      await identify(x.coach.id, "+46701234513", "981"),
    ];
    const made = await preview(x, body);
    expect(made.statusCode, made.body).toBeLessThan(300);
    const batchId = made.json<PayoutBatchPreview>().batch!.id;
    const started = await c.api(
      x.treasurer.id,
      "POST",
      `${x.url}/payout-batches/${batchId}/payouts`,
      { body: {}, mfa: true },
    );
    expect(started.statusCode, started.body).toBeLessThan(300);
    await c.s.payouts.refreshDue();
    const batch = (
      await c.api(x.treasurer.id, "GET", `${x.url}/payout-batches/${batchId}`)
    ).json<PayoutBatch>();
    expect(batch.status).toBe("paid");
    expect(batch.items.map((i) => [i.claimId, i.status]).sort()).toEqual(
      [
        [good, "paid"],
        [bad, "failed"],
      ].sort(),
    );
    expect(await accountsOf(c.t, x.club.id, ["expense_payout_batch"])).toEqual({
      "1930": -12_345,
      "2891": 12_345,
    });
    await c.s.payouts.refreshDue();
    expect((await mine(x.keeper.id))[0]!.status).toBe("paid");
    expect((await mine(x.coach.id))[0]).toMatchObject({ status: "approved", payoutBatchId: null });
    // Neither the plugin's state nor the batch keeps who was paid.
    const { rows } = await c.t.query<{ dump: string }>(
      "admin",
      "SELECT coalesce(json_agg(s)::text, '') AS dump FROM plugin_state s WHERE club_id = $1",
      [x.club.id],
    );
    for (const n of [...numbers, "701234567"]) expect(rows[0]!.dump).not.toContain(n);
  });
});
