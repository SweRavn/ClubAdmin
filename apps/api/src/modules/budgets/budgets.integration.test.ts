// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10, ADR 0076) through the HTTP API.
// Without books: categories from the country pack; the treasurer and a
// team's keeper fill in lines (a team its own and never another's, not
// after they are accepted); draft → proposal → adoption (second factor)
// → never changed again, also not in the database; a revision beside the
// first adopted version; the follow-up of what the modules report, each
// amount once, a section with its teams, the club equal to its parts; a
// budget from last year's outcome; the papers for a meeting.
// With books: accounts and cost centres, the follow-up equal to the income
// statement, a budget on categories followed by account; what needs books
// or a plan is refused. Another club's treasurer gets 404.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  AccountingObjectList,
  Agenda,
  AgendaTemplateList,
  Budget,
  BudgetCategoryList,
  BudgetFollowUp,
  BudgetLinePage,
  BudgetPaperContent,
  BudgetPaperList,
  BudgetSheet,
  BudgetVersion,
  BudgetVersionList,
  FiscalYearList,
  GroupBudget,
  GroupBudgetLines,
  IncomeStatement,
  SavedBudgetLines,
  Voucher,
  VoucherSeriesList,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  options: { mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
type Response = Awaited<ReturnType<typeof api>>;
const refused = (res: Response) => [res.statusCode, res.json<{ detail?: string }>().detail];
const ok = <T>(res: Response, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};
const admin = async <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<R>("admin", text, values)).rows;

const NOW = new Date();
const YEAR = NOW.getUTCFullYear();
/** Last year: all of its months have passed. */
const LAST = YEAR - 1;

interface Club {
  club: BuiltClub;
  url: string;
  treasurer: BuiltPerson;
  chair: BuiltPerson;
  keeper: BuiltPerson;
  coach: BuiltPerson;
  section: string;
  team: string;
  other: string;
}

async function build(features: string[]): Promise<Club> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], features);
  const section = (await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" })).id;
  const under = async (name: string) =>
    (await s.groups.createGroup(club.ctx, { name, kind: "team", parentGroupId: section })).id;
  const team = await under("F2017");
  const other = await under("P2015");
  const join = async () => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    return person;
  };
  const treasurer = await join();
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  const chair = await join();
  await s.roles.assignRole(club.ctx, chair.id, "chair");
  const keeper = await join();
  await s.memberships.addToGroup(club.ctx, team, keeper.id, "team_manager");
  const coach = await join();
  await s.memberships.addToGroup(club.ctx, team, coach.id, "head_coach");
  return { club, url: `/clubs/${club.id}`, treasurer, chair, keeper, coach, section, team, other };
}

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "true",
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

describe("a club without books", () => {
  let x: Club;
  let budget: Budget;
  let draft: string;
  let categories: BudgetCategoryList["items"];
  const category = (source: string) =>
    categories.find((c) => (c.sources as string[]).includes(source))!.id;
  const lines = (personId: string, version: string, body: unknown[]) =>
    api(personId, "PUT", `${x.url}/budget-versions/${version}/lines`, { lines: body });
  const teamLines = (personId: string, group: string, version: string, body: unknown[]) =>
    api(personId, "PUT", `/groups/${group}/budget-versions/${version}/lines`, { lines: body });
  const followUp = async (version: string, query = "") =>
    ok<BudgetFollowUp>(
      await api(x.chair.id, "GET", `${x.url}/budget-versions/${version}/follow-up${query}`),
    );

  beforeAll(async () => {
    x = await build(["finance", "documents"]);
  });

  it("needs the plan's feature, and the right", async () => {
    const free = await build(["documents"]);
    const none = await api(free.treasurer.id, "GET", `${free.url}/budgets`);
    expect(none.statusCode).toBeGreaterThanOrEqual(402);
    expect(none.statusCode).toBeLessThan(404);
    // The group's page links to a budget only where there is one.
    const link = async (club: typeof x) =>
      ok<{ canReadBudget?: boolean; canManageBudget?: boolean }>(
        await api(club.keeper.id, "GET", `/groups/${club.team}`),
      );
    expect(await link(free)).toMatchObject({ canReadBudget: false, canManageBudget: false });
    expect(await link(x)).toMatchObject({ canReadBudget: true, canManageBudget: true });
    expect((await api(x.keeper.id, "GET", `${x.url}/budgets`)).statusCode).toBe(403);
    expect((await api(x.chair.id, "POST", `${x.url}/budgets`, {})).statusCode).toBe(403);
    expect((await api(free.treasurer.id, "GET", `${x.url}/budgets`)).statusCode).toBe(404);
  });

  it("starts on the pack's categories, once per period", async () => {
    expect(
      ok<{ adoptingBody: string }>(await api(x.chair.id, "GET", `${x.url}/budget-settings`)),
    ).toEqual({ adoptingBody: "annual_meeting" });
    expect(
      refused(await api(x.treasurer.id, "POST", `${x.url}/budgets`, { mode: "accounts" })),
    ).toEqual([409, "budget_books_required"]);
    const body = { startsOn: `${LAST}-01-01`, endsOn: `${LAST}-12-31` };
    expect(
      (await api(x.treasurer.id, "POST", `${x.url}/budgets`, { ...body, endsOn: `${LAST}-12-30` }))
        .statusCode,
    ).toBe(400);
    budget = ok<Budget>(await api(x.treasurer.id, "POST", `${x.url}/budgets`, body), 201);
    expect(budget).toMatchObject({
      name: `Budget ${LAST}`,
      currency: "SEK",
      mode: "categories",
      outcomeFrom: "modules",
      method: "cash",
      fiscalYearId: null,
      versions: [{ number: 1, status: "draft", adoptedOn: null }],
    });
    draft = budget.versions[0]!.id;
    expect(refused(await api(x.treasurer.id, "POST", `${x.url}/budgets`, body))).toEqual([
      409,
      "budget_period_taken",
    ]);
    categories = ok<BudgetCategoryList>(
      await api(x.chair.id, "GET", `${x.url}/budget-categories`),
    ).items;
    expect(categories.length).toBeGreaterThan(5);
    expect(await auditActionsOf(t, budget.id)).toEqual(["budget.created"]);
  });

  it("each source and account is in one active category", async () => {
    const names = { sv: "Kiosk", en: "Kiosk", nb: "Kiosk" };
    const url = `${x.url}/budget-categories`;
    expect(
      refused(
        await api(x.treasurer.id, "POST", url, {
          kind: "income",
          names,
          sources: ["cash_desk_income"],
        }),
      ),
    ).toEqual([409, "budget_category_taken"]);
    expect(
      (await api(x.treasurer.id, "POST", url, { kind: "cost", names, sources: ["event_fees"] }))
        .statusCode,
    ).toBe(400);
    const own = ok<{ id: string }>(
      await api(x.treasurer.id, "POST", url, { kind: "income", names }),
      201,
    );
    const changed = await api(x.treasurer.id, "PATCH", `${url}/${own.id}`, { active: false });
    expect(ok<{ active: boolean }>(changed).active).toBe(false);
  });

  it("the treasurer and the team's keeper fill in lines", async () => {
    const saved = ok<SavedBudgetLines>(
      await lines(x.treasurer.id, draft, [
        { categoryId: category("fees_membership"), amountMinor: 120_000 },
        { groupId: x.section, categoryId: category("fees_membership"), amountMinor: 30_000 },
        { groupId: x.other, categoryId: category("cash_desk_costs"), amountMinor: 10_000 },
      ]),
    );
    expect(saved.lines).toHaveLength(3);
    const months = [600, ...Array.from({ length: 11 }, () => 400)];
    ok(
      await teamLines(x.keeper.id, x.team, draft, [
        { categoryId: category("cash_desk_income"), amountMinor: 5_000, months },
        { categoryId: category("cash_desk_costs"), amountMinor: 2_000 },
      ]),
    );
    const view = ok<GroupBudgetLines>(
      await api(x.keeper.id, "GET", `/groups/${x.team}/budget-versions/${draft}/lines`),
    );
    expect(view.lines.map((l) => l.amountMinor).sort()).toEqual([2_000, 5_000]);
    expect(view.lines.find((l) => l.amountMinor === 5_000)!.months).toEqual(months);
    expect(view.groups).toEqual([{ id: x.team, name: "F2017", locked: false }]);
    expect(view.items.length).toBeGreaterThan(5);
    // The draft is offered to the keeper, not to who only reads.
    const forKeeper = ok<GroupBudget>(await api(x.keeper.id, "GET", `/groups/${x.team}/budget`));
    expect(forKeeper).toMatchObject({ canManage: true, followUp: null });
    expect(forKeeper.drafts).toHaveLength(1);
    expect(ok<GroupBudget>(await api(x.coach.id, "GET", `/groups/${x.team}/budget`))).toMatchObject(
      { canManage: false, drafts: [] },
    );
  });

  it("whoever keeps a section fills in the lines below it, and reads them together", async () => {
    const keeper = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, keeper.id);
    await s.memberships.addToGroup(x.club.ctx, x.section, keeper.id, "team_manager");
    const line = { categoryId: category("cash_desk_costs"), amountMinor: 10_000 };
    ok(await teamLines(keeper.id, x.section, draft, [{ ...line, groupId: x.other }]));
    const view = ok<GroupBudgetLines>(
      await api(keeper.id, "GET", `/groups/${x.section}/budget-versions/${draft}/lines`),
    );
    expect(view.groups.map((g) => g.name).sort()).toEqual(["F2017", "Fotboll", "P2015"]);
    expect(view.lines).toHaveLength(4);
    // Nothing above it, nor the club's own.
    expect(view.lines.every((l) => l.groupId !== null)).toBe(true);
  });

  it("refuses another team's lines, wrong items and sums that do not agree", async () => {
    const line = { categoryId: category("cash_desk_costs"), amountMinor: 1 };
    expect((await teamLines(x.keeper.id, x.other, draft, [line])).statusCode).toBe(403);
    expect((await teamLines(x.coach.id, x.team, draft, [line])).statusCode).toBe(403);
    expect(
      refused(await teamLines(x.keeper.id, x.team, draft, [{ ...line, groupId: x.other }])),
    ).toEqual([400, "budget_line_invalid"]);
    for (const wrong of [
      { accountId: line.categoryId, amountMinor: 1 },
      { categoryId: x.team, amountMinor: 1 },
      { ...line, groupId: categories[0]!.id },
      { ...line, costCentreId: x.team },
    ]) {
      expect(refused(await lines(x.treasurer.id, draft, [wrong]))).toEqual([
        400,
        "budget_line_invalid",
      ]);
    }
    expect(refused(await lines(x.treasurer.id, draft, [line, line]))).toEqual([
      400,
      "budget_line_invalid",
    ]);
    for (const months of [[1], Array.from({ length: 12 }, () => 1)]) {
      expect(refused(await lines(x.treasurer.id, draft, [{ ...line, months }]))).toEqual([
        400,
        "budget_months_invalid",
      ]);
    }
  });

  it("accepted lines are the treasurer's only", async () => {
    const lock = (locked: boolean) =>
      api(x.treasurer.id, "PUT", `${x.url}/budget-versions/${draft}/group-lock`, {
        groupId: x.team,
        locked,
      });
    expect((await lock(true)).statusCode).toBe(204);
    const line = { categoryId: category("cash_desk_costs"), amountMinor: 2_500 };
    expect(refused(await teamLines(x.keeper.id, x.team, draft, [line]))).toEqual([
      409,
      "budget_group_locked",
    ]);
    // The treasurer still may, and the line stays accepted.
    const saved = ok<SavedBudgetLines>(
      await lines(x.treasurer.id, draft, [{ ...line, groupId: x.team }]),
    );
    expect(saved.lines[0]).toMatchObject({ amountMinor: 2_500, locked: true });
    expect((await lock(false)).statusCode).toBe(204);
    ok(await teamLines(x.keeper.id, x.team, draft, [{ ...line, amountMinor: 2_000 }]));
    expect(await auditActionsOf(t, x.team)).toEqual(
      expect.arrayContaining([
        "budget.lines.changed",
        "budget.lines.locked",
        "budget.lines.unlocked",
      ]),
    );
  });

  it("is proposed, adopted with a second factor and never changed again", async () => {
    const url = `${x.url}/budget-versions/${draft}`;
    expect(
      refused(
        await api(
          x.treasurer.id,
          "POST",
          `${url}/adoption`,
          { adoptedOn: `${LAST}-03-10` },
          { mfa: true },
        ),
      ),
    ).toEqual([409, "budget_not_proposed"]);
    const proposed = ok<BudgetVersion>(
      await api(x.treasurer.id, "POST", `${url}/proposal`, { note: "Styrelsens förslag" }),
    );
    expect(proposed).toMatchObject({ status: "proposed", note: "Styrelsens förslag" });
    expect(proposed.proposedBy?.id).toBe(x.treasurer.id);
    const line = { categoryId: category("cash_desk_costs"), amountMinor: 1, groupId: x.team };
    expect(refused(await lines(x.treasurer.id, draft, [line]))).toEqual([409, "budget_not_draft"]);
    const adoption = { adoptedOn: `${LAST}-03-10` };
    expect((await api(x.treasurer.id, "POST", `${url}/adoption`, adoption)).statusCode).toBe(403);
    expect(
      refused(
        await api(
          x.treasurer.id,
          "POST",
          `${url}/adoption`,
          { ...adoption, meeting: { kind: "event", id: x.team } },
          { mfa: true },
        ),
      ),
    ).toEqual([400, "adoption_reference_unknown"]);
    const adopted = ok<BudgetVersion>(
      await api(x.treasurer.id, "POST", `${url}/adoption`, adoption, { mfa: true }),
    );
    expect(adopted).toMatchObject({
      status: "adopted",
      adoptedOn: `${LAST}-03-10`,
      adoptedByBody: "annual_meeting",
    });
    expect(refused(await api(x.treasurer.id, "DELETE", url))).toEqual([409, "budget_not_draft"]);
    expect(
      refused(
        await api(x.treasurer.id, "PATCH", `${x.url}/budgets/${budget.id}`, {
          endsOn: `${LAST}-06-30`,
        }),
      ),
    ).toEqual([409, "budget_period_locked"]);
    for (const text of [
      "UPDATE budget_lines SET amount_minor = 1 WHERE version_id = $1",
      "DELETE FROM budget_lines WHERE version_id = $1",
      "UPDATE budget_versions SET adopted_on = '2020-01-01' WHERE id = $1",
      "UPDATE budget_versions SET status = 'draft' WHERE id = $1",
      "DELETE FROM budget_versions WHERE id = $1",
    ]) {
      await expect(admin(text, [draft]), text).rejects.toThrow();
    }
    expect(await auditActionsOf(t, draft)).toEqual(
      expect.arrayContaining(["budget.version.proposed", "budget.version.adopted"]),
    );
  });

  it("is followed by what the modules report, each amount once", async () => {
    const club = x.club.id;
    // An invoice: 600 membership for the club, 300 training for the team; two thirds paid.
    const plan = async (kind: string) =>
      (
        await admin<{ id: string }>(
          `INSERT INTO fee_plans (club_id, name, kind, amount_minor, currency, period_kind, due_days, membership_types, vat_code)
           VALUES ($1, $2, $2, 1000, 'SEK', 'calendar_year', 30, '{active}', 'se.exempt') RETURNING id`,
          [club, kind],
        )
      )[0]!.id;
    const [invoice] = await admin<{ id: string }>(
      `INSERT INTO fee_invoices (club_id, kind, number, payer_person_id, issue_date, due_date, currency, total_minor, status)
       VALUES ($1, 'invoice', 1, $2, '${LAST}-01-20', '${LAST}-02-20', 'SEK', 90000, 'partly_paid') RETURNING id`,
      [club, x.keeper.id],
    );
    for (const [kind, group, amount] of [
      ["membership", null, 60_000],
      ["training", x.team, 30_000],
    ] as const) {
      await admin(
        `INSERT INTO fee_invoice_lines (club_id, invoice_id, person_id, plan_id, group_id, description, base_minor, amount_minor, vat_code)
         VALUES ($1, $2, $3, $4, $5, 'x', $6, $6, 'se.exempt')`,
        [club, invoice!.id, x.keeper.id, await plan(kind), group, amount],
      );
    }
    await admin(
      `INSERT INTO fee_invoice_payments (club_id, invoice_id, amount_minor, paid_on, source)
       VALUES ($1, $2, 60000, '${LAST}-02-10', 'manual')`,
      [club, invoice!.id],
    );
    // The team's desk: 700 sold, 250 spent, 100 spent and taken back, 5000 moved in, 900 there from the start.
    const [desk] = await admin<{ id: string }>(
      `INSERT INTO cash_desks (club_id, group_id, name, holding, currency)
       VALUES ($1, $2, 'F2017', 'own_account', 'SEK') RETURNING id`,
      [club, x.team],
    );
    const entry = async (
      number: number,
      kind: string,
      amount: number,
      date: string,
      reverses: string | null = null,
    ) =>
      (
        await admin<{ id: string }>(
          `INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor, currency, text, receipt_status, reverses_entry_id)
           VALUES ($1, $2, $3, $4, $5, $6, 'SEK', 'x', 'not_needed', $7) RETURNING id`,
          [club, desk!.id, number, `${LAST}-${date}`, kind, amount, reverses],
        )
      )[0]!.id;
    await entry(1, "opening", 90_000, "01-01");
    await entry(2, "deposit", 70_000, "03-05");
    await entry(3, "cost", -25_000, "04-05");
    const mistake = await entry(4, "cost", -10_000, "04-06");
    await entry(5, "reversal", 10_000, "05-06", mistake);
    await entry(6, "transfer_in", 500_000, "06-06");
    // A paid claim of the other team, one to pay and one that waits.
    await admin(
      `INSERT INTO expense_claims (club_id, kind, claimant_person_id, group_id, amount_minor, currency, status, decided_at, decided_by_person_id, paid_on)
       VALUES ($1, 'mileage', $2, $3, 4000, 'SEK', 'paid', '${LAST}-08-15T10:00:00Z', $4, '${LAST}-09-01'),
         ($1, 'mileage', $2, $3, 8000, 'SEK', 'approved', '${LAST}-08-15T10:00:00Z', $4, NULL),
         ($1, 'mileage', $2, $3, 9000, 'SEK', 'submitted', NULL, NULL, NULL)`,
      [club, x.keeper.id, x.other, x.treasurer.id],
    );

    const all = await followUp(draft);
    expect(all.toDateThrough).toBe(`${LAST}-12-31`);
    expect(all.version.status).toBe("adopted");
    const of = (view: BudgetFollowUp, source: string) =>
      view.lines.find((l) => l.item?.categoryId === category(source));
    expect(of(all, "fees_membership")).toMatchObject({
      budgetMinor: 150_000,
      outcomeMinor: 40_000,
    });
    expect(of(all, "fees_training")).toMatchObject({ budgetMinor: 0, outcomeMinor: 20_000 });
    expect(of(all, "cash_desk_income")).toMatchObject({ budgetMinor: 5_000, outcomeMinor: 70_000 });
    expect(of(all, "cash_desk_costs")).toMatchObject({ budgetMinor: 12_000, outcomeMinor: 25_000 });
    expect(of(all, "claims")).toMatchObject({ outcomeMinor: 4_000 });
    expect(all.totals.income.outcomeMinor).toBe(130_000);
    expect(all.totals.cost.outcomeMinor).toBe(29_000);
    // The section has its teams' and its own; with the club itself they make the club.
    const section = await followUp(draft, `?groupId=${x.section}`);
    expect(section.totals.income).toMatchObject({ budgetMinor: 35_000, outcomeMinor: 90_000 });
    expect(section.totals.cost).toMatchObject({ budgetMinor: 12_000, outcomeMinor: 29_000 });
    expect(section.scope).toMatchObject({ groupId: x.section, name: "Fotboll" });
    const team = await followUp(draft, `?groupId=${x.team}`);
    expect(team.totals.income).toMatchObject({ budgetMinor: 5_000, outcomeMinor: 90_000 });
    expect(team.totals.cost).toMatchObject({ budgetMinor: 2_000, outcomeMinor: 25_000 });
    expect(
      (await api(x.chair.id, "GET", `${x.url}/budget-versions/${draft}/follow-up?groupId=${club}`))
        .statusCode,
    ).toBe(404);

    // Invoiced instead of paid: the whole invoice, in January.
    ok(await api(x.treasurer.id, "PATCH", `${x.url}/budgets/${budget.id}`, { method: "accrual" }));
    const accrual = await followUp(draft);
    expect(of(accrual, "fees_membership")).toMatchObject({ outcomeMinor: 60_000 });
    expect(accrual.totals.income.outcomeMinor).toBe(160_000);
    ok(await api(x.treasurer.id, "PATCH", `${x.url}/budgets/${budget.id}`, { method: "cash" }));
  });

  it("a revision keeps the first adopted version beside it", async () => {
    const url = `${x.url}/budgets/${budget.id}/versions`;
    const second = ok<BudgetVersion>(await api(x.treasurer.id, "POST", url, {}), 201);
    expect(second).toMatchObject({ number: 2, status: "draft" });
    expect(refused(await api(x.treasurer.id, "POST", url, {}))).toEqual([
      409,
      "budget_draft_exists",
    ]);
    const page = ok<BudgetLinePage>(
      await api(x.chair.id, "GET", `${x.url}/budget-versions/${second.id}/lines?limit=3`),
    );
    expect(page.items).toHaveLength(3);
    const rest = ok<BudgetLinePage>(
      await api(
        x.chair.id,
        "GET",
        `${x.url}/budget-versions/${second.id}/lines?limit=3&cursor=${page.nextCursor}`,
      ),
    );
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();
    // Null removes a line.
    const saved = ok<SavedBudgetLines>(
      await lines(x.treasurer.id, second.id, [
        { groupId: x.other, categoryId: category("cash_desk_costs"), amountMinor: null },
        { groupId: x.team, categoryId: category("cash_desk_costs"), amountMinor: 30_000 },
      ]),
    );
    expect(saved.removed).toBe(1);
    ok(await api(x.treasurer.id, "POST", `${x.url}/budget-versions/${second.id}/proposal`, {}));
    ok(
      await api(
        x.treasurer.id,
        "POST",
        `${x.url}/budget-versions/${second.id}/adoption`,
        { body: "board", adoptedOn: `${LAST}-09-01` },
        { mfa: true },
      ),
    );
    const list = ok<BudgetVersionList>(await api(x.chair.id, "GET", url)).items;
    expect(list.map((v) => [v.number, v.status])).toEqual([
      [2, "adopted"],
      [1, "superseded"],
    ]);
    const view = await followUp(second.id);
    expect(view.firstAdopted).toMatchObject({ number: 1 });
    expect(view.totals.cost).toMatchObject({ budgetMinor: 30_000, firstAdoptedMinor: 12_000 });
  });

  it("starts from last year's outcome, month by month, or from another version", async () => {
    const next = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-12-31`,
        startFrom: { kind: "outcome" },
      }),
      201,
    );
    const version = next.versions[0]!.id;
    const items = ok<BudgetLinePage>(
      await api(x.treasurer.id, "GET", `${x.url}/budget-versions/${version}/lines?limit=100`),
    ).items;
    const sold = items.find((l) => l.categoryId === category("cash_desk_income"))!;
    expect(sold).toMatchObject({ groupId: x.team, amountMinor: 70_000 });
    expect(sold.months).toEqual([0, 0, 70_000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(items.reduce((sum, l) => sum + l.amountMinor, 0)).toBe(130_000 + 29_000);
    // The only version, a draft: the budget goes with it.
    const deleted = await api(x.treasurer.id, "DELETE", `${x.url}/budget-versions/${version}`);
    expect(deleted.statusCode).toBe(204);
    expect((await api(x.treasurer.id, "GET", `${x.url}/budgets/${next.id}`)).statusCode).toBe(404);

    // Half a year from a year's version: the amounts, spread evenly again.
    const half = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        name: "Halvår",
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-06-30`,
        startFrom: { kind: "version", versionId: draft },
      }),
      201,
    );
    const copied = ok<BudgetLinePage>(
      await api(
        x.treasurer.id,
        "GET",
        `${x.url}/budget-versions/${half.versions[0]!.id}/lines?limit=100`,
      ),
    ).items;
    expect(copied).toHaveLength(5);
    expect(copied.every((l) => l.months === null && !l.locked)).toBe(true);
    // Its period may change while it is a draft; not onto another's.
    const moved = ok<Budget>(
      await api(x.treasurer.id, "PATCH", `${x.url}/budgets/${half.id}`, {
        endsOn: `${YEAR}-12-31`,
      }),
    );
    expect(moved.endsOn).toBe(`${YEAR}-12-31`);
    expect(
      refused(
        await api(x.treasurer.id, "PATCH", `${x.url}/budgets/${half.id}`, {
          startsOn: `${LAST}-01-01`,
          endsOn: `${LAST}-12-31`,
        }),
      ),
    ).toEqual([409, "budget_period_taken"]);
    // Adopted, it is the team's budget today.
    const url = `${x.url}/budget-versions/${half.versions[0]!.id}`;
    ok(await api(x.treasurer.id, "POST", `${url}/proposal`, {}));
    ok(
      await api(
        x.treasurer.id,
        "POST",
        `${url}/adoption`,
        { adoptedOn: `${YEAR}-01-01` },
        { mfa: true },
      ),
    );
    const team = ok<GroupBudget>(await api(x.coach.id, "GET", `/groups/${x.team}/budget`));
    expect(team.followUp).toMatchObject({ name: "Halvår", scope: { groupId: x.team } });
    expect(team.followUp!.totals.income.budgetMinor).toBe(5_000);
  });

  it("makes papers for the annual meeting's agenda items", async () => {
    const { event } = await s.events.createEvent(x.club.ctx, {
      title: "Årsmöte",
      audience: "club",
      startsAt: `${YEAR + 1}-03-10T17:00:00Z`,
      endsAt: `${YEAR + 1}-03-10T19:00:00Z`,
      publish: true,
    });
    const meeting = { kind: "event", id: event.id };
    const current = ok<{ items: Budget[] }>(
      await api(x.chair.id, "GET", `${x.url}/budgets`),
    ).items.find((b) => b.name === "Halvår")!;
    const url = `${x.url}/budget-versions/${current.versions[0]!.id}/papers`;
    const ask = (body: object) => api(x.treasurer.id, "POST", url, { meeting, ...body });
    expect(refused(await ask({ kinds: ["proposal"] }))).toEqual([
      409,
      "budget_agenda_item_missing",
    ]);
    const templates = ok<AgendaTemplateList>(
      await api(x.chair.id, "GET", `${x.url}/agenda-templates`),
    ).items;
    const annual = templates.find((x) => x.items.some((i) => i.key === "budget"))!;
    ok(
      await api(x.club.manager.id, "PUT", `/events/${event.id}/agenda`, {
        items: annual.items.map((i) => ({ title: i.title, key: i.key })),
      }),
    );
    expect(refused(await ask({ kinds: ["income_statement"] }))).toEqual([
      409,
      "budget_paper_unavailable",
    ]);
    const made = ok<BudgetPaperList>(
      await ask({ kinds: ["proposal", "follow_up"], includeTeams: true }),
      202,
    ).items;
    expect(made.map((p) => p.kind).sort()).toEqual(["follow_up", "proposal"]);
    expect(made.every((p) => p.renderedAt === null && p.meeting?.id === event.id)).toBe(true);
    const [stored] = await admin<{ content: { title: string; sections: unknown[] } }>(
      "SELECT content FROM budget_papers WHERE id = $1",
      [made.find((p) => p.kind === "follow_up")!.id],
    );
    expect(stored!.content).toMatchObject({ title: `Budget ${LAST}`, versionNumber: 2 });
    // The club, the section and both teams (P2015's claim, F2017's desk).
    expect(stored!.content.sections.length).toBeGreaterThanOrEqual(4);
    const attached = async () =>
      ok<Agenda>(await api(x.club.manager.id, "GET", `/events/${event.id}/agenda`)).items.flatMap(
        (i) => i.papers.map((d) => [i.key, d.id]),
      );
    const byKind = (list: BudgetPaperList["items"], kind: string) =>
      list.find((p) => p.kind === kind)!.documentId;
    expect(await attached()).toEqual(
      expect.arrayContaining([
        ["budget", byKind(made, "proposal")],
        ["annual_report", byKind(made, "follow_up")],
      ]),
    );
    // Again: the new proposal replaces the old one on the agenda.
    const again = ok<BudgetPaperList>(await ask({ kinds: ["proposal"] }), 202).items;
    const now = await attached();
    expect(now).toHaveLength(2);
    expect(now).toContainEqual(["budget", again[0]!.documentId]);
    const events = await admin(
      "SELECT 1 FROM outbox.events WHERE type = 'budget.papers.requested'",
    );
    expect(events).toHaveLength(2);
    expect(ok<BudgetPaperList>(await api(x.chair.id, "GET", url)).items).toHaveLength(3);
  });
});

describe("event fees and the meeting's decision", () => {
  let x: Club;
  let budget: Budget;
  let version: string;

  beforeAll(async () => {
    x = await build(["finance", "documents"]);
    budget = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${LAST}-01-01`,
        endsOn: `${LAST}-12-31`,
      }),
      201,
    );
    version = budget.versions[0]!.id;
  });

  const event = async (audience: "club" | "groups", groupIds: string[]) =>
    (
      await s.events.createEvent(x.club.ctx, {
        title: "Årsmöte",
        audience,
        ...(audience === "groups" ? { groupIds } : {}),
        startsAt: `${LAST}-03-10T17:00:00Z`,
        endsAt: `${LAST}-03-10T19:00:00Z`,
        publish: true,
      })
    ).event.id;

  it("event fees count in the month paid, less refunds; other payments do not", async () => {
    let receipt = 0;
    const pay = async (eventId: string, amount: number, paidAt: string, purpose: string) => {
      const [request] = await admin<{ id: string }>(
        `INSERT INTO payment_requests (club_id, purpose, resource_id, event_id, person_id, amount_minor, currency, description, status, paid_at)
         VALUES ($1, $5, uuidv7(), $2, $3, $4, 'SEK', 'x', 'paid', $6) RETURNING id`,
        [x.club.id, eventId, x.keeper.id, amount, purpose, paidAt],
      );
      return (
        await admin<{ id: string }>(
          `INSERT INTO payments (club_id, request_id, provider, method, status, amount_minor, currency, callback_token_hash, paid_at, receipt_number)
           VALUES ($1, $2::uuid, 'test.fake', 'fake', 'paid', $3, 'SEK', repeat(md5($2::uuid::text), 2), $4, $5) RETURNING id`,
          [x.club.id, request!.id, amount, paidAt, ++receipt],
        )
      )[0]!.id;
    };
    const cup = await event("groups", [x.team]);
    const both = await event("groups", [x.team, x.other]);
    const forAll = await event("club", []);
    // Half past midnight on the first of July in Sweden: July's.
    const paid = await pay(cup, 30_000, `${LAST}-06-30T22:30:00Z`, "event_registration");
    await pay(both, 7_000, `${LAST}-02-10T12:00:00Z`, "event_registration");
    await pay(forAll, 2_000, `${LAST}-02-11T12:00:00Z`, "event_registration");
    // The year before in Sweden's time as well; and an invoice's payment.
    await pay(cup, 1_000, `${LAST - 1}-12-31T22:30:00Z`, "event_registration");
    await pay(cup, 500, `${LAST}-04-01T12:00:00Z`, "invoice");
    await admin(
      `INSERT INTO payment_refunds (club_id, payment_id, amount_minor, status, reason, refunded_at)
       VALUES ($1, $2, 10000, 'refunded', 'x', '${LAST}-08-05T12:00:00Z'),
         ($1, $2, 3000, 'pending', 'x', NULL)`,
      [x.club.id, paid],
    );
    const followUp = async (query = "") =>
      ok<BudgetFollowUp>(
        await api(x.chair.id, "GET", `${x.url}/budget-versions/${version}/follow-up${query}`),
      ).totals.income.outcomeMinor;
    expect(await followUp()).toBe(29_000);
    // Only the event of one group is that group's.
    expect(await followUp(`?groupId=${x.team}`)).toBe(20_000);
    expect(await followUp(`?groupId=${x.other}`)).toBe(0);
    const next = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-12-31`,
        startFrom: { kind: "outcome" },
      }),
      201,
    );
    const filled = ok<BudgetLinePage>(
      await api(x.chair.id, "GET", `${x.url}/budget-versions/${next.versions[0]!.id}/lines`),
    ).items.find((l) => l.groupId === x.team)!;
    expect(filled.amountMinor).toBe(20_000);
    expect(filled.months).toEqual([0, 0, 0, 0, 0, 0, 30_000, -10_000, 0, 0, 0, 0]);
  });

  it("shows the editor's tree with each amount once and one unit's lines", async () => {
    const categories = ok<BudgetCategoryList>(
      await api(x.chair.id, "GET", `${x.url}/budget-categories`),
    ).items;
    const income = categories.find((c) => c.kind === "income")!.id;
    const cost = categories.find((c) => c.kind === "cost")!.id;
    ok(
      await api(x.treasurer.id, "PUT", `${x.url}/budget-versions/${version}/lines`, {
        lines: [
          { categoryId: income, amountMinor: 100_000 },
          { groupId: x.section, categoryId: cost, amountMinor: 3_000 },
          { groupId: x.team, categoryId: cost, amountMinor: 2_000 },
          { groupId: x.team, categoryId: income, amountMinor: 5_000 },
        ],
      }),
    );
    const sheet = async (query = "") =>
      ok<BudgetSheet>(
        await api(x.chair.id, "GET", `${x.url}/budget-versions/${version}/sheet${query}`),
      );
    const all = await sheet();
    expect(all.lines).toEqual([]);
    expect(all.totals).toEqual({ incomeMinor: 105_000, costMinor: 5_000 });
    expect(all.items.find((i) => i.categoryId === cost)!.amountMinor).toBe(5_000);
    const unit = (id: string | null) => all.units.find((u) => u.id === id)!;
    expect(all.units[0]).toMatchObject({ id: null, own: { incomeMinor: 100_000, costMinor: 0 } });
    expect(unit(x.section)).toMatchObject({
      parentId: null,
      own: { incomeMinor: 0, costMinor: 3_000 },
      total: { incomeMinor: 5_000, costMinor: 5_000 },
    });
    expect(unit(x.team)).toMatchObject({ parentId: x.section, lineCount: 2, locked: false });
    // A team without lines is there to fill in.
    expect(unit(x.other)).toMatchObject({ lineCount: 0 });
    expect((await sheet("?unit=club")).lines).toHaveLength(1);
    expect((await sheet(`?unit=${x.team}`)).lines.every((l) => l.groupId === x.team)).toBe(true);
    const url = `${x.url}/budget-versions/${version}/sheet`;
    expect((await api(x.chair.id, "GET", `${url}?unit=${x.club.id}`)).statusCode).toBe(404);
    expect((await api(x.keeper.id, "GET", url)).statusCode).toBe(403);
  });

  it("the meeting's decision and the adoption are recorded together, and stay linked", async () => {
    const meeting = await event("club", []);
    const agendaUrl = `/events/${meeting}/agenda`;
    const agenda = ok<Agenda>(
      await api(x.club.manager.id, "PUT", agendaUrl, {
        items: [
          { title: "Val av ordförande", decisions: ["Anna väljs."] },
          { title: "Budget", key: "budget", decisions: ["Föredras."] },
        ],
      }),
    );
    const item = agenda.items[1]!;
    ok(await api(x.treasurer.id, "POST", `${x.url}/budget-versions/${version}/proposal`, {}));
    const adopt = (personId: string, body: object) =>
      api(
        personId,
        "POST",
        `${x.url}/budget-versions/${version}/adoption`,
        { adoptedOn: `${LAST}-03-10`, ...body },
        { mfa: true },
      );
    const text = "Årsmötet fastställer budgeten.";
    // An item of another meeting; no meeting; a meeting the treasurer may not edit.
    const other = await event("club", []);
    expect(
      refused(
        await adopt(x.treasurer.id, {
          meeting: { kind: "event", id: other },
          decision: { agendaItemId: item.id, text },
        }),
      ),
    ).toEqual([400, "adoption_reference_unknown"]);
    expect(
      (await adopt(x.treasurer.id, { decision: { agendaItemId: item.id, text } })).statusCode,
    ).toBe(400);
    const teams = await event("groups", [x.team]);
    expect(
      (
        await adopt(x.treasurer.id, {
          meeting: { kind: "event", id: teams },
          decision: { agendaItemId: item.id, text },
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(403);

    const adopted = ok<BudgetVersion>(
      await adopt(x.treasurer.id, {
        meeting: { kind: "event", id: meeting },
        decision: { agendaItemId: item.id, text },
      }),
    );
    const read = async () => ok<Agenda>(await api(x.club.manager.id, "GET", agendaUrl)).items[1]!;
    const after = await read();
    expect(after.decisions.map((d) => d.text)).toEqual(["Föredras.", text]);
    expect(adopted).toMatchObject({
      status: "adopted",
      adoptedByBody: "annual_meeting",
      meeting: { kind: "event", id: meeting },
      decisionId: after.decisions[1]!.id,
    });
    expect(await auditActionsOf(t, meeting)).toContain("meeting.agenda.updated");

    // The secretary writes on: the decision is the same one, the link stays.
    ok(
      await api(x.club.manager.id, "PUT", agendaUrl, {
        items: [
          {
            id: item.id,
            title: "Budget",
            minutes: "Sara föredrog budgeten.",
            decisions: [text, "Avgifterna är oförändrade."],
          },
        ],
      }),
    );
    const versions = async () =>
      ok<BudgetVersionList>(await api(x.chair.id, "GET", `${x.url}/budgets/${budget.id}/versions`))
        .items[0]!;
    expect((await versions()).decisionId).toBe(adopted.decisionId);

    // An adoption can also name a decision that is there already.
    const second = ok<BudgetVersion>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets/${budget.id}/versions`, {}),
      201,
    ).id;
    ok(await api(x.treasurer.id, "POST", `${x.url}/budget-versions/${second}/proposal`, {}));
    const [, extra] = ok<Agenda>(await api(x.club.manager.id, "GET", agendaUrl)).items[0]!
      .decisions;
    const linked = ok<BudgetVersion>(
      await api(
        x.treasurer.id,
        "POST",
        `${x.url}/budget-versions/${second}/adoption`,
        { adoptedOn: `${LAST}-03-10`, decisionId: extra!.id },
        { mfa: true },
      ),
    );
    expect(linked).toMatchObject({
      decisionId: extra!.id,
      meeting: { kind: "event", id: meeting },
    });
  });
});

describe("a club with books", () => {
  let x: Club;
  let base: string;
  let yearId: string;
  let centre: string;
  const accounts = new Map<string, string>();

  const post = async (date: string, lines: [string, number, (string | null)?][]) => {
    const series = ok<VoucherSeriesList>(
      await api(x.treasurer.id, "GET", `${base}/fiscal-years/${yearId}/series`),
    ).items[0]!.id;
    const draft = ok<Voucher>(
      await api(x.treasurer.id, "POST", `${base}/vouchers`, {
        seriesId: series,
        date,
        text: "x",
        lines: lines.map(([number, amount, costCentreId]) => ({
          accountId: accounts.get(number)!,
          ...(amount >= 0 ? { debitMinor: amount } : { creditMinor: -amount }),
          ...(costCentreId ? { costCentreId } : {}),
        })),
      }),
      201,
    );
    ok(await api(x.treasurer.id, "POST", `${base}/vouchers/${draft.id}/post`));
  };

  beforeAll(async () => {
    x = await build(["finance", "accounting", "documents"]);
    base = `${x.url}/accounting`;
    const enabled = await api(
      x.treasurer.id,
      "POST",
      `${base}/enable`,
      {
        template: "se.sports_club",
        fiscalYear: {
          startsOn: `${LAST}-01-01`,
          endsOn: `${LAST}-12-31`,
          currency: "SEK",
          method: "accrual",
        },
      },
      { mfa: true },
    );
    expect(enabled.statusCode, enabled.body).toBe(201);
    yearId = ok<FiscalYearList>(await api(x.treasurer.id, "GET", `${base}/fiscal-years`)).items[0]!
      .id;
    for (const a of await admin<{ id: string; number: string }>(
      "SELECT id, number FROM accounting_accounts WHERE club_id = $1",
      [x.club.id],
    )) {
      accounts.set(a.number, a.id);
    }
  });

  it("is on accounts and cost centres, and equals the income statement", async () => {
    const budget = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${LAST}-01-01`,
        endsOn: `${LAST}-12-31`,
      }),
      201,
    );
    expect(budget).toMatchObject({ mode: "accounts", outcomeFrom: "books", fiscalYearId: yearId });
    const version = budget.versions[0]!.id;
    const [incomeNo, costNo] = (
      await admin<{ number: string }>(
        `SELECT min(number) AS number FROM accounting_accounts
         WHERE club_id = $1 AND kind IN ('income', 'expense') GROUP BY kind ORDER BY kind DESC`,
        [x.club.id],
      )
    ).map((r) => r.number) as [string, string];
    // The team has no cost centre yet: its keeper's first line makes it.
    ok(
      await api(x.keeper.id, "PUT", `/groups/${x.team}/budget-versions/${version}/lines`, {
        lines: [{ accountId: accounts.get(costNo), amountMinor: 40_000 }],
      }),
    );
    const centres = ok<AccountingObjectList>(
      await api(x.treasurer.id, "GET", `${base}/objects`),
    ).items;
    centre = centres.find((c) => c.groupId === x.team)!.id;
    ok(
      await api(x.treasurer.id, "PUT", `${x.url}/budget-versions/${version}/lines`, {
        lines: [
          { accountId: accounts.get(incomeNo), amountMinor: 100_000 },
          // The group's cost centre is the group's line.
          { costCentreId: centre, accountId: accounts.get(incomeNo), amountMinor: 7_000 },
        ],
      }),
    );
    expect(
      refused(
        await api(x.treasurer.id, "PUT", `${x.url}/budget-versions/${version}/lines`, {
          lines: [{ accountId: accounts.get("1930"), amountMinor: 1 }],
        }),
      ),
    ).toEqual([400, "budget_line_invalid"]);
    await post(`${LAST}-02-10`, [
      ["1930", 80_000],
      [incomeNo, -80_000],
    ]);
    await post(`${LAST}-03-10`, [
      ["1930", 5_000],
      [incomeNo, -5_000, centre],
    ]);
    await post(`${LAST}-03-11`, [
      [costNo, 12_000, centre],
      ["1930", -12_000],
    ]);

    const all = ok<BudgetFollowUp>(
      await api(x.chair.id, "GET", `${x.url}/budget-versions/${version}/follow-up`),
    );
    expect(all.totals.income).toMatchObject({ budgetMinor: 107_000, outcomeMinor: 85_000 });
    expect(all.totals.cost).toMatchObject({ budgetMinor: 40_000, outcomeMinor: 12_000 });
    const statement = ok<IncomeStatement>(
      await api(x.treasurer.id, "GET", `${base}/reports/income-statement?fiscalYearId=${yearId}`),
    );
    expect(all.totals.income.outcomeMinor! - all.totals.cost.outcomeMinor!).toBe(
      statement.resultMinor,
    );
    for (const query of [`groupId=${x.team}`, `costCentreId=${centre}`, `groupId=${x.section}`]) {
      const team = ok<BudgetFollowUp>(
        await api(x.chair.id, "GET", `${x.url}/budget-versions/${version}/follow-up?${query}`),
      );
      expect(team.totals.income, query).toMatchObject({ budgetMinor: 7_000, outcomeMinor: 5_000 });
      expect(team.totals.cost, query).toMatchObject({ budgetMinor: 40_000, outcomeMinor: 12_000 });
    }
    // Next year's from this year's outcome: per cost centre.
    const next = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-12-31`,
        startFrom: { kind: "outcome" },
      }),
      201,
    );
    const items = ok<BudgetLinePage>(
      await api(
        x.treasurer.id,
        "GET",
        `${x.url}/budget-versions/${next.versions[0]!.id}/lines?limit=100`,
      ),
    ).items;
    expect(items.map((l) => [l.groupId, l.amountMinor]).sort()).toEqual(
      [
        [null, 80_000],
        [x.team, 12_000],
        [x.team, 5_000],
      ].sort(),
    );
  });

  it("on categories, follows the accounts each collects", async () => {
    const budget = ok<Budget>(
      await api(x.treasurer.id, "POST", `${x.url}/budgets`, {
        startsOn: `${LAST}-01-01`,
        endsOn: `${LAST}-06-30`,
        mode: "categories",
      }),
      201,
    );
    expect(budget).toMatchObject({ mode: "categories", outcomeFrom: "books", fiscalYearId: null });
    const all = ok<BudgetFollowUp>(
      await api(x.chair.id, "GET", `${x.url}/budget-versions/${budget.versions[0]!.id}/follow-up`),
    );
    // Whatever no category collects is shown on a line of its own: nothing is lost.
    expect(all.totals.income.outcomeMinor).toBe(85_000);
    expect(all.totals.cost.outcomeMinor).toBe(12_000);
    const team = ok<BudgetFollowUp>(
      await api(
        x.chair.id,
        "GET",
        `${x.url}/budget-versions/${budget.versions[0]!.id}/follow-up?groupId=${x.team}`,
      ),
    );
    expect(team.totals.income.outcomeMinor).toBe(5_000);
    expect(
      (
        await api(
          x.chair.id,
          "GET",
          `${x.url}/budget-versions/${budget.versions[0]!.id}/follow-up?costCentreId=${centre}`,
        )
      ).statusCode,
    ).toBe(404);
  });

  it("makes the closed year's income statement and balance sheet for the meeting", async () => {
    const { event } = await s.events.createEvent(x.club.ctx, {
      title: "Årsmöte",
      audience: "club",
      startsAt: `${YEAR + 1}-03-10T17:00:00Z`,
      endsAt: `${YEAR + 1}-03-10T19:00:00Z`,
      publish: true,
    });
    ok(
      await api(x.club.manager.id, "PUT", `/events/${event.id}/agenda`, {
        items: [{ title: "Årsredovisning", key: "annual_report" }],
      }),
    );
    const budgets = ok<{ items: Budget[] }>(await api(x.chair.id, "GET", `${x.url}/budgets`)).items;
    const version = budgets.find((b) => b.startsOn === `${YEAR}-01-01`)!.versions[0]!.id;
    const ask = () =>
      api(x.treasurer.id, "POST", `${x.url}/budget-versions/${version}/papers`, {
        meeting: { kind: "event", id: event.id },
        kinds: ["income_statement", "balance_sheet"],
      });
    // Only of a year that is closed.
    expect(refused(await ask())).toEqual([409, "budget_paper_unavailable"]);
    await admin(
      "UPDATE accounting_fiscal_years SET status = 'closed', closed_at = now() WHERE id = $1",
      [yearId],
    );
    ok(await ask(), 202);
    const papers = await admin<{ kind: string; content: BudgetPaperContent }>(
      "SELECT kind, content FROM budget_papers WHERE budget_version_id = $1",
      [version],
    );
    const last = (kind: string, section: number) =>
      papers.find((p) => p.kind === kind)!.content.sections[section]!.rows.at(-1)!;
    expect(last("income_statement", 0)).toMatchObject({
      label: { key: "resultForYear" },
      values: [73_000],
    });
    expect(last("balance_sheet", 0)).toMatchObject({
      label: { key: "assetsTotal" },
      values: [0, 73_000],
    });
    expect(last("balance_sheet", 1)).toMatchObject({ values: [0, 73_000] });
  });
});
