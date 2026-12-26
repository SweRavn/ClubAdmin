// SPDX-License-Identifier: AGPL-3.0-only
// What an expense claim and a cash desk entry are booked on (ADR 0048 and
// 0068, amendments 2026-12-26): a claimant names one of the club's active
// projects, never another club's or an inactive one, and only where the club
// keeps its books; attesters and payers change project and cost centre until
// the claim is booked, never on their own; both methods' postings, the desk
// entry of a claim, reversals, the lists, the exports and a budget's outcome.

import type {
  AccountingObjectList,
  CashDesk,
  CashDeskEntry,
  CashDeskEntryPage,
  ClaimableDrives,
  ExpenseClaim,
  ExpenseClaimPage,
  GroupCashDesk,
} from "@laganda/shared";
import { localDate } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { type ApiResponse, detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  addObject,
  approve,
  bookedOn,
  claimPurchase,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  THIS_YEAR,
} from "../../testing/money.ts";
import { BudgetOutcomes } from "../budget-outcomes/index.ts";

const c = useConcurrencyTest();
const today = () => localDate(new Date(), "Europe/Stockholm");
const failed = (res: ApiResponse) => [res.statusCode, detailOf(res)];
const ok = <T>(res: ApiResponse): T => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
};
const claimable = async (x: MoneyClub, personId: string) =>
  ok<ClaimableDrives>(
    await c.api(personId, "GET", `/me/expense-claims/claimable?clubId=${x.club.id}`),
  );
const book = (x: MoneyClub, by: string, claimId: string, body: Record<string, unknown>) =>
  c.api(by, "PATCH", `${x.url}/expense-claims/${claimId}/accounting`, { body });
const queue = async (x: MoneyClub, by: string, query = "") =>
  ok<ExpenseClaimPage>(await c.api(by, "GET", `${x.url}/expense-claims?limit=50${query}`));
const pay = async (x: MoneyClub, claimId: string) =>
  ok(
    await c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${claimId}/paid`, {
      body: { paidOn: today(), note: "Kontant", from: "cash" },
      mfa: true,
    }),
  );
const centreOfTeam = async (x: MoneyClub) =>
  ok<AccountingObjectList>(
    await c.api(x.treasurer.id, "GET", `${x.url}/accounting/objects`),
  ).items.find((o) => o.groupId === x.groupId)?.id;
async function addDesk(x: MoneyClub): Promise<string> {
  const res = await c.api(x.treasurer.id, "POST", `${x.url}/cash-desks`, {
    body: {
      groupId: x.groupId,
      holding: "club_account",
      openingBalanceMinor: 0,
      openingDate: `${THIS_YEAR}-01-01`,
    },
    mfa: true,
  });
  return ok<CashDesk>(res).id;
}

describe("a claim's project", () => {
  it("is one of the club's active projects, named without reading the books", async () => {
    const x = await moneyClub(c);
    const other = await moneyClub(c);
    expect((await claimable(x, x.parent.id)).projects).toEqual([]);
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const old = await addObject(c, x, "project", "OLD", "Lägret");
    const centre = await addObject(c, x, "cost_centre", "KANSLI", "Kansliet");
    const theirs = await addObject(c, other, "project", "CUP", "Deras cup");
    ok(
      await c.api(x.treasurer.id, "PATCH", `${x.url}/accounting/objects/${old}`, {
        body: { active: false },
        mfa: true,
      }),
    );
    // A parent, who reads nothing of the books: names and IDs only.
    const offered = await claimable(x, x.parent.id);
    expect(offered.projects).toEqual([{ id: cup, name: "Vårcupen" }]);
    expect(
      (await c.api(x.parent.id, "GET", `${x.url}/accounting/objects`)).statusCode,
    ).toBeGreaterThanOrEqual(403);
    const claim = (clubId: string, projectId: string) =>
      c.api(x.parent.id, "POST", "/me/expense-claims", {
        body: {
          kind: "purchase",
          clubId,
          groupId: x.groupId,
          projectId,
          explanation: "Borta",
          lines: [
            {
              spentOn: today(),
              description: "Bollar",
              amountMinor: 100,
              categoryId: offered.categories[0]!.id,
            },
          ],
        },
      });
    for (const id of [old, centre, theirs]) {
      expect(failed(await claim(x.club.id, id))).toEqual([400, "project_invalid"]);
    }
    expect((await claim(x.club.id, cup)).statusCode).toBe(201);
    const mine = ok<ExpenseClaimPage>(await c.api(x.parent.id, "GET", "/me/expense-claims"));
    expect(mine.items[0]).toMatchObject({
      project: { id: cup, name: "Vårcupen" },
      costCentre: null,
      canSetAccounting: false,
    });
    expect(mine.accounting ?? null).toBeNull();
  });

  it("without books there is nothing to choose, and nothing is taken", async () => {
    const x = await moneyClub(c, { books: null });
    const books = await moneyClub(c);
    const theirs = await addObject(c, books, "project", "CUP", "Deras cup");
    const id = await claimPurchase(c, x, x.keeper.id);
    const page = await queue(x, x.treasurer.id);
    expect(page.accounting).toBeNull();
    expect(page.items[0]).toMatchObject({ id, project: null, canSetAccounting: false });
    expect(failed(await book(x, x.treasurer.id, id, { projectId: theirs }))).toEqual([
      409,
      "accounting_off",
    ]);
  });

  it("is posted with its cost centre at the approval (accrual), and kept by a reversal", async () => {
    const x = await moneyClub(c);
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const id = await claimPurchase(c, x, x.keeper.id, { projectId: cup });
    await approve(c, x, id, x.treasurer.id);
    const posted = await bookedOn(c.t, x.club.id, ["expense_claim"]);
    expect(posted.filter((l) => l.endsWith("64900 F2017 Vårcupen"))).toHaveLength(1);
    expect(posted).toContain("2891 -64900 - -");
    // Booked: it is moved with a voucher, not changed.
    expect(failed(await book(x, x.treasurer.id, id, { projectId: null }))).toEqual([
      409,
      "claim_booked",
    ]);
    const { rows } = await c.t.query<{ id: string }>(
      "admin",
      "SELECT voucher_id AS id FROM expense_claims WHERE id = $1",
      [id],
    );
    const reversal = ok<{ lines: { projectId: string | null; costCentreId: string | null }[] }>(
      await c.api(x.treasurer.id, "POST", `${x.url}/accounting/vouchers/${rows[0]!.id}/reverse`, {
        body: {},
        mfa: true,
      }),
    );
    expect(reversal.lines.filter((l) => l.projectId === cup && l.costCentreId)).toHaveLength(1);
  });

  it("the cash method posts it when paid; claims on different projects are not merged", async () => {
    const x = await moneyClub(c, { books: "cash" });
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const office = await addObject(c, x, "cost_centre", "KANSLI", "Kansliet");
    const first = await claimPurchase(c, x, x.keeper.id, { projectId: cup, amountMinor: 1_000 });
    const second = await claimPurchase(c, x, x.keeper.id, { amountMinor: 2_000 });
    for (const id of [first, second]) await approve(c, x, id, x.treasurer.id);
    // Approved and not booked yet: the cost centre can still be chosen.
    const changed = ok<ExpenseClaim>(
      await book(x, x.treasurer.id, second, { costCentreId: office }),
    );
    expect(changed).toMatchObject({ costCentre: { name: "Kansliet" }, project: null });
    const batch = await c.api(x.treasurer.id, "POST", `${x.url}/payout-batches`, {
      body: { method: "manual", claimIds: [first, second], confirm: true },
      mfa: true,
    });
    const { batch: made } = ok<{ batch: { id: string } }>(batch);
    ok(
      await c.api(x.treasurer.id, "POST", `${x.url}/payout-batches/${made.id}/paid`, {
        body: { paidOn: today() },
        mfa: true,
      }),
    );
    const posted = await bookedOn(c.t, x.club.id, ["expense_payout_batch"]);
    expect(posted.map((l) => l.slice(5)).sort()).toEqual(
      ["-3000 - -", "1000 F2017 Vårcupen", "2000 Kansliet -"].sort(),
    );
    expect(failed(await book(x, x.treasurer.id, second, { costCentreId: null }))).toEqual([
      409,
      "claim_booked",
    ]);
  });

  it("is changed by those who attest or pay, never by the claimant, and audited", async () => {
    const x = await moneyClub(c);
    const other = await moneyClub(c);
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const office = await addObject(c, x, "cost_centre", "KANSLI", "Kansliet");
    const theirs = await addObject(c, other, "cost_centre", "KANSLI", "Deras kansli");
    const id = await claimPurchase(c, x, x.keeper.id);
    const body = { projectId: cup };
    // The group's attester; not a parent, nor another club's treasurer.
    expect((await book(x, x.coach.id, id, body)).statusCode).toBe(200);
    expect((await book(x, x.parent.id, id, body)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await book(x, other.treasurer.id, id, body)).statusCode).toBe(404);
    expect(failed(await book(x, x.treasurer.id, id, { costCentreId: theirs }))).toEqual([
      400,
      "cost_centre_invalid",
    ]);
    expect(failed(await book(x, x.treasurer.id, id, { costCentreId: cup }))).toEqual([
      400,
      "cost_centre_invalid",
    ]);
    ok(await book(x, x.treasurer.id, id, { costCentreId: office }));
    // One change leaves the other alone; the same again changes nothing.
    ok(await book(x, x.treasurer.id, id, { costCentreId: office }));
    const own = await claimPurchase(c, x, x.treasurer.id);
    expect(failed(await book(x, x.treasurer.id, own, body))).toEqual([403, "claim_own"]);
    // A claim for the club itself is not the group attester's.
    const clubs = await claimPurchase(c, x, x.keeper.id, { group: false });
    expect((await book(x, x.coach.id, clubs, body)).statusCode).toBe(404);

    const page = await queue(x, x.treasurer.id);
    expect(page.accounting?.projects).toEqual([{ id: cup, name: "Vårcupen" }]);
    expect(page.accounting?.costCentres.map((o) => o.name)).toContain("Kansliet");
    const shown = new Map(page.items.map((i) => [i.id, i]));
    expect(shown.get(id)).toMatchObject({
      project: { name: "Vårcupen" },
      costCentre: { name: "Kansliet" },
      canSetAccounting: true,
    });
    expect(shown.get(own)?.canSetAccounting).toBe(false);
    expect((await queue(x, x.treasurer.id, `&projectId=${cup}`)).items.map((i) => i.id)).toEqual([
      id,
    ]);
    const events = (await clubAuditOf(c.t, x.club.id)).filter(
      (a) => a === "expense.claim.accounting_changed",
    );
    expect(events).toHaveLength(2);

    await approve(c, x, id, x.treasurer.id);
    expect(
      (await bookedOn(c.t, x.club.id, ["expense_claim"])).some((l) =>
        l.endsWith("64900 Kansliet Vårcupen"),
      ),
    ).toBe(true);
    const csv = await c.api(
      x.treasurer.id,
      "GET",
      `${x.url}/expense-claims/export?from=${today()}&to=${today()}&projectId=${cup}`,
    );
    const [head, ...lines] = csv.body.trim().split("\r\n");
    expect(head).toMatch(/,project,cost_centre$/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/,Vårcupen,Kansliet$/);
  });

  it("choosing the group's own cost centre is the default, not a choice", async () => {
    const x = await moneyClub(c);
    await approve(c, x, await claimPurchase(c, x, x.keeper.id), x.treasurer.id);
    const own = await centreOfTeam(x);
    expect(own).toBeTruthy();
    const id = await claimPurchase(c, x, x.keeper.id);
    const set = ok<ExpenseClaim>(await book(x, x.treasurer.id, id, { costCentreId: own }));
    expect(set.costCentre).toBeNull();
  });

  it("a budget's outcome follows the cost centre: the club's own is no group's", async () => {
    const x = await moneyClub(c);
    const office = await addObject(c, x, "cost_centre", "KANSLI", "Kansliet");
    const kept = await claimPurchase(c, x, x.keeper.id, { amountMinor: 1_000 });
    const moved = await claimPurchase(c, x, x.keeper.id, { amountMinor: 2_000 });
    const clubs = await claimPurchase(c, x, x.keeper.id, { amountMinor: 4_000, group: false });
    ok(await book(x, x.treasurer.id, moved, { costCentreId: office }));
    await approve(c, x, kept, x.treasurer.id);
    // Of the club, moved to the team.
    ok(await book(x, x.treasurer.id, clubs, { costCentreId: await centreOfTeam(x) }));
    for (const id of [moved, clubs]) await approve(c, x, id, x.treasurer.id);
    for (const id of [kept, moved, clubs]) await pay(x, id);
    const outcome = async (groupIds: string[] | null) =>
      (
        await c.t.db.withTenant(x.club.ctx, (tx) =>
          c.app.app.get(BudgetOutcomes, { strict: false }).outcome(tx, {
            from: `${THIS_YEAR}-01-01`,
            to: `${THIS_YEAR + 1}-12-31`,
            groupIds,
            method: "cash",
            currency: "SEK",
            timeZone: "Europe/Stockholm",
          }),
        )
      )
        .filter((r) => r.source === "claims")
        .map((r) => [r.groupId, r.amountMinor]);
    expect(await outcome([x.groupId])).toEqual([[x.groupId, 5_000]]);
    expect((await outcome(null)).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
      [null, 2_000],
      [x.groupId, 5_000],
    ]);
  });
});

describe("a cash desk entry's project", () => {
  it("is posted with the group's cost centre, shown, exported and kept by a reversal", async () => {
    const x = await moneyClub(c);
    const other = await moneyClub(c);
    const deskId = await addDesk(x);
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const theirs = await addObject(c, other, "project", "CUP", "Deras cup");
    const view = ok<GroupCashDesk>(
      await c.api(x.keeper.id, "GET", `${x.url}/groups/${x.groupId}/cash-desk`),
    );
    expect(view.projects).toEqual([{ id: cup, name: "Vårcupen" }]);
    const record = (projectId: string | null) =>
      c.api(x.keeper.id, "POST", `${x.url}/cash-desks/${deskId}/entries`, {
        body: {
          kind: "cost",
          date: today(),
          amountMinor: 5_000,
          categoryId: view.categories.find((k) => k.packKey === "cost.material")!.id,
          text: "Koner",
          explanation: "Borta",
          projectId,
        },
      });
    expect(failed(await record(theirs))).toEqual([400, "project_invalid"]);
    expect(ok<CashDeskEntry>(await record(null)).project).toBeNull();
    const entry = ok<CashDeskEntry>(await record(cup));
    expect(entry.project).toEqual({ id: cup, name: "Vårcupen" });
    const reversal = ok<CashDeskEntry>(
      await c.api(
        x.keeper.id,
        "POST",
        `${x.url}/cash-desks/${deskId}/entries/${entry.id}/reversal`,
        { body: { reason: "Fel" } },
      ),
    );
    expect(reversal.project).toEqual(entry.project);
    const on = (await bookedOn(c.t, x.club.id, ["cash_desk_entry", "cash_desk_reversal"])).filter(
      (l) => l.endsWith("F2017 Vårcupen"),
    );
    expect(on.map((l) => l.split(" ")[1])).toEqual(["5000", "-5000"]);
    const page = ok<CashDeskEntryPage>(
      await c.api(x.keeper.id, "GET", `${x.url}/cash-desks/${deskId}/entries`),
    );
    expect(page.items.filter((e) => e.project?.id === cup)).toHaveLength(2);
    const csv = await c.api(
      x.treasurer.id,
      "GET",
      `${x.url}/cash-desks/export?deskId=${deskId}&from=${today()}&to=${today()}`,
    );
    expect(csv.body.split("\r\n")[0]).toMatch(/,project$/);
    expect(csv.body.match(/,Vårcupen\r\n/g)).toHaveLength(2);
    await expect(
      c.t.query("admin", "UPDATE cash_desk_entries SET project_id = NULL WHERE id = $1", [
        entry.id,
      ]),
    ).rejects.toThrow("cannot be changed");
  });

  it("without books there are none; a claim charged to the desk gives its own", async () => {
    const without = await moneyClub(c, { books: null });
    await addDesk(without);
    const none = ok<GroupCashDesk>(
      await c.api(without.keeper.id, "GET", `${without.url}/groups/${without.groupId}/cash-desk`),
    );
    expect(none.projects).toEqual([]);

    const x = await moneyClub(c);
    const deskId = await addDesk(x);
    const cup = await addObject(c, x, "project", "CUP", "Vårcupen");
    const id = await claimPurchase(c, x, x.coach.id, { projectId: cup });
    await approve(c, x, id, x.treasurer.id, { chargeCashDesk: true });
    await pay(x, id);
    const page = ok<CashDeskEntryPage>(
      await c.api(x.keeper.id, "GET", `${x.url}/cash-desks/${deskId}/entries`),
    );
    expect(page.items.find((e) => e.claimId === id)?.project).toEqual({
      id: cup,
      name: "Vårcupen",
    });
  });
});
