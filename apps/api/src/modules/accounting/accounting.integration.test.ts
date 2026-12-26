// SPDX-License-Identifier: AGPL-3.0-only
// Bookkeeping (P3.5 part A) through the API: turning it on with a chart
// template (step-up), fiscal years (adjacent only), the chart, drafts that
// are posted with the series' next number and never change afterwards
// (also not directly in the database), reversal, the auditor who reads but
// never writes, tenant isolation and `postInTx` for other modules.

import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  AccountingObject,
  AccountingObjectList,
  AccountingSettings,
  BalanceSheet,
  ExchangeRate,
  FiscalYear,
  FiscalYearAdoption,
  FiscalYearAdoptionList,
  FiscalYearList,
  IncomeStatement,
  Journal,
  Ledger,
  LedgerAccount,
  LedgerAccountPage,
  Reopening,
  ReopeningList,
  SieImportReport,
  TrialBalance,
  VatReport,
  Voucher,
  VoucherPage,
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
import { AccountingService } from "./accounting.service.ts";
import { decodePc8 } from "./sie.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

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
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

const YEAR = new Date().getUTCFullYear();
let club: BuiltClub;
let other: BuiltClub;
let treasurer: BuiltPerson;
let auditor: BuiltPerson;
let member: BuiltPerson;
let base: string;
let yearId: string;
let nextYearId: string;
let seriesA: string;
let bank: string;
let fees: string;
let firstVoucher: string;

const line = (accountId: string, amount: number) =>
  amount >= 0 ? { accountId, debitMinor: amount } : { accountId, creditMinor: -amount };

/** Recorded SWEA observations (SEK per unit), served on localhost: never the network. */
const OBSERVATIONS: Record<string, { date: string; value: number }[]> = {
  SEKEURPMI: [
    { date: `${YEAR - 5}-12-30`, value: 10 },
    { date: `${YEAR + 1}-02-03`, value: 11.5 },
    { date: `${YEAR + 1}-06-30`, value: 12 },
  ],
  SEKNOKPMI: [{ date: `${YEAR + 1}-02-03`, value: 0.95 }],
};
let swea: Server;
let sweaRequests = 0;

beforeAll(async () => {
  swea = createServer((req, res) => {
    sweaRequests += 1;
    const [, series = "", from = "", to = ""] =
      /^\/v1\/Observations\/([A-Z]+)\/([\d-]+)\/([\d-]+)$/.exec(req.url ?? "") ?? [];
    const rows = OBSERVATIONS[series];
    if (!rows) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify(rows.filter((r) => r.date >= from && r.date <= to)));
  });
  await new Promise<void>((resolve) => swea.listen(0, "127.0.0.1", resolve));
  const address = swea.address();
  const port = typeof address === "object" && address ? address.port : 0;
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    RIKSBANK_API_URL: `http://127.0.0.1:${port}/v1`,
    ...NO_RATE_LIMITS,
  });
  club = await buildClub(s);
  other = await buildClub(s);
  await subscribeToFeatures(t, [club.id, other.id], ["accounting"]);
  treasurer = await buildPerson(s);
  auditor = await buildPerson(s);
  member = await buildPerson(s);
  for (const p of [treasurer, auditor, member]) await s.memberships.addMember(club.ctx, p.id);
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  await s.roles.assignRole(club.ctx, auditor.id, "auditor");
  base = `/clubs/${club.id}/accounting`;
});
afterAll(async () => {
  await app?.close();
  await new Promise((resolve) => swea?.close(resolve));
  await t?.drop();
});

describe("turning bookkeeping on", () => {
  it("shows it off with the country's templates", async () => {
    const res = await api(treasurer.id, "GET", `${base}/settings`);
    expect(res.statusCode).toBe(200);
    const settings = res.json<AccountingSettings>();
    expect(settings).toMatchObject({ enabled: false, template: null, lockRule: "adoption" });
    expect(settings.country.code).toBe("SE");
    expect(settings.country.bookCurrencies).toContain("SEK");
    expect(settings.country.templates.map((x) => x.key)).toContain("se.sports_club");
  });

  it("needs step-up, a known template and an allowed currency", async () => {
    const body = {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${YEAR}-01-01`,
        endsOn: `${YEAR}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    };
    const noMfa = await api(treasurer.id, "POST", `${base}/enable`, body);
    expect(noMfa.statusCode).toBe(403);
    const unknown = await api(
      treasurer.id,
      "POST",
      `${base}/enable`,
      { ...body, template: "no.sports_club" },
      { mfa: true },
    );
    expect([unknown.statusCode, detail(unknown)]).toEqual([400, "accounting_template_unknown"]);
    const nok = await api(
      treasurer.id,
      "POST",
      `${base}/enable`,
      { ...body, fiscalYear: { ...body.fiscalYear, currency: "NOK" } },
      { mfa: true },
    );
    expect([nok.statusCode, detail(nok)]).toEqual([400, "accounting_currency_not_allowed"]);
    const member403 = await api(member.id, "POST", `${base}/enable`, body, { mfa: true });
    expect(member403.statusCode).toBe(403);

    const res = await api(treasurer.id, "POST", `${base}/enable`, body, { mfa: true });
    expect(res.statusCode).toBe(201);
    const year = res.json<FiscalYear>();
    expect(year).toMatchObject({ status: "open", currency: "SEK", hasPostedVouchers: false });
    yearId = year.id;
    const again = await api(treasurer.id, "POST", `${base}/enable`, body, { mfa: true });
    expect([again.statusCode, detail(again)]).toEqual([409, "accounting_on_already"]);
    expect(await auditActionsOf(t, club.id)).toContain("accounting.enabled");
  });

  it("copies the template's chart in the club's language and the series", async () => {
    const res = await api(auditor.id, "GET", `${base}/accounts`);
    expect(res.statusCode).toBe(200);
    const { items } = res.json<LedgerAccountPage>();
    expect(items.length).toBeGreaterThan(50);
    expect(items.map((a) => a.number)).toEqual([...items.map((a) => a.number)].sort());
    const byNumber = new Map(items.map((a) => [a.number, a]));
    expect(byNumber.get("1930")?.kind).toBe("asset");
    expect(byNumber.get("3010")?.kind).toBe("income");
    bank = byNumber.get("1930")!.id;
    fees = byNumber.get("3010")!.id;
    const series = await api(auditor.id, "GET", `${base}/fiscal-years/${yearId}/series`);
    const codes = series.json<VoucherSeriesList>().items.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["A", "B", "C", "D", "K"]));
    seriesA = series.json<VoucherSeriesList>().items.find((x) => x.code === "A")!.id;
  });
});

describe("fiscal years", () => {
  it("only adds an adjacent year", async () => {
    const gap = await api(treasurer.id, "POST", `${base}/fiscal-years`, {
      startsOn: `${YEAR + 1}-02-01`,
      endsOn: `${YEAR + 2}-01-31`,
      currency: "SEK",
      method: "cash",
    });
    expect([gap.statusCode, detail(gap)]).toEqual([409, "fiscal_year_not_adjacent"]);
    const next = await api(treasurer.id, "POST", `${base}/fiscal-years`, {
      startsOn: `${YEAR + 1}-01-01`,
      endsOn: `${YEAR + 1}-12-31`,
      currency: "EUR",
      method: "accrual",
    });
    expect(next.statusCode).toBe(201);
    nextYearId = next.json<FiscalYear>().id;
    const list = await api(auditor.id, "GET", `${base}/fiscal-years`);
    expect(list.json<FiscalYearList>().items.map((y) => y.currency)).toEqual(
      expect.arrayContaining(["SEK", "EUR"]),
    );
  });
});

describe("vouchers", () => {
  it("posts a balanced draft with the series' next number", async () => {
    const draft = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date: `${YEAR}-03-15`,
      text: "Medlemsavgifter",
      counterpartName: "Bankgiro",
      lines: [line(bank, 50_000), line(fees, -50_000)],
    });
    expect(draft.statusCode).toBe(201);
    const v = draft.json<Voucher>();
    expect(v).toMatchObject({ status: "draft", number: null, balanced: true, totalMinor: 50_000 });
    expect(v.counterpart).toEqual({ kind: "name", name: "Bankgiro" });
    const posted = await api(treasurer.id, "POST", `${base}/vouchers/${v.id}/post`);
    expect(posted.statusCode).toBe(200);
    expect(posted.json<Voucher>()).toMatchObject({ status: "posted", number: 1 });
    firstVoucher = v.id;

    const second = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date: `${YEAR}-03-16`,
      text: "Avgift",
      counterpartPersonId: member.id,
      lines: [line(bank, 10_000), line(fees, -10_000)],
    });
    const secondPosted = await api(
      treasurer.id,
      "POST",
      `${base}/vouchers/${second.json<Voucher>().id}/post`,
    );
    expect(secondPosted.json<Voucher>()).toMatchObject({ number: 2 });
    expect(secondPosted.json<Voucher>().counterpart).toMatchObject({ kind: "person" });
    expect(await auditActionsOf(t, v.id)).toEqual([
      "accounting.voucher.created",
      "accounting.voucher.posted",
    ]);
  });

  it("never posts an unbalanced draft or a date outside the open years", async () => {
    const draft = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date: `${YEAR}-04-01`,
      text: "Fel",
      lines: [line(bank, 100), line(fees, -90)],
    });
    expect(draft.json<Voucher>().balanced).toBe(false);
    const res = await api(
      treasurer.id,
      "POST",
      `${base}/vouchers/${draft.json<Voucher>().id}/post`,
    );
    expect([res.statusCode, detail(res)]).toEqual([400, "voucher_unbalanced"]);
    const deleted = await api(
      treasurer.id,
      "DELETE",
      `${base}/vouchers/${draft.json<Voucher>().id}`,
    );
    expect(deleted.statusCode).toBe(204);
    const outside = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date: `${YEAR - 1}-12-31`,
      text: "Fel år",
      lines: [line(bank, 100), line(fees, -100)],
    });
    expect(outside.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("keeps a posted voucher as it is, also in the database", async () => {
    const put = await api(treasurer.id, "PUT", `${base}/vouchers/${firstVoucher}`, {
      seriesId: seriesA,
      date: `${YEAR}-03-15`,
      text: "Ändrad",
      lines: [line(bank, 1), line(fees, -1)],
    });
    expect([put.statusCode, detail(put)]).toEqual([409, "voucher_posted"]);
    const del = await api(treasurer.id, "DELETE", `${base}/vouchers/${firstVoucher}`);
    expect([del.statusCode, detail(del)]).toEqual([409, "voucher_posted"]);
    // The trigger refuses it even for the database owner.
    await expect(
      t.query("admin", "UPDATE public.accounting_vouchers SET text = 'x' WHERE id = $1", [
        firstVoucher,
      ]),
    ).rejects.toThrow();
    await expect(
      t.query(
        "admin",
        "UPDATE public.accounting_voucher_lines SET amount_minor = 1 WHERE voucher_id = $1",
        [firstVoucher],
      ),
    ).rejects.toThrow();
  });

  it("corrects by reversal, once", async () => {
    const res = await api(treasurer.id, "POST", `${base}/vouchers/${firstVoucher}/reverse`, {
      date: `${YEAR}-05-01`,
    });
    expect(res.statusCode).toBe(201);
    const reversal = res.json<Voucher>();
    expect(reversal).toMatchObject({ status: "draft", reversesVoucherId: firstVoucher });
    expect(reversal.lines.map((l) => [l.debitMinor, l.creditMinor])).toEqual([
      [0, 50_000],
      [50_000, 0],
    ]);
    await api(treasurer.id, "POST", `${base}/vouchers/${reversal.id}/post`);
    const original = await api(auditor.id, "GET", `${base}/vouchers/${firstVoucher}`);
    expect(original.json<Voucher>().reversedByVoucherId).toBe(reversal.id);
    const again = await api(treasurer.id, "POST", `${base}/vouchers/${firstVoucher}/reverse`, {});
    expect([again.statusCode, detail(again)]).toEqual([409, "voucher_reversed_already"]);
  });

  it("lists the year's vouchers, newest first", async () => {
    const res = await api(auditor.id, "GET", `${base}/vouchers?fiscalYearId=${yearId}`);
    expect(res.statusCode).toBe(200);
    const { items } = res.json<VoucherPage>();
    expect(items.length).toBe(3);
    expect(items[0]!.date >= items[1]!.date).toBe(true);
  });

  it("refuses an unknown attachment", async () => {
    const res = await api(treasurer.id, "POST", `${base}/vouchers/${firstVoucher}/attachments`, {
      documentId: "01900000-0000-7000-8000-000000000000",
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("the chart", () => {
  it("adds an account and never deletes one in use", async () => {
    const created = await api(treasurer.id, "POST", `${base}/accounts`, {
      number: "3011",
      name: "Medlemsavgifter ungdom",
      kind: "income",
    });
    expect(created.statusCode).toBe(201);
    const taken = await api(treasurer.id, "POST", `${base}/accounts`, {
      number: "3011",
      name: "Dubblett",
      kind: "income",
    });
    expect([taken.statusCode, detail(taken)]).toEqual([409, "account_number_taken"]);
    const used = await api(treasurer.id, "DELETE", `${base}/accounts/${bank}`);
    expect([used.statusCode, detail(used)]).toEqual([409, "account_in_use"]);
    const unused = await api(
      treasurer.id,
      "DELETE",
      `${base}/accounts/${created.json<{ id: string }>().id}`,
    );
    expect(unused.statusCode).toBe(204);
  });

  it("takes an account's kind from its number, and finds accounts by number or name", async () => {
    const add = (number: string, name: string) =>
      api(treasurer.id, "POST", `${base}/accounts`, { number, name });
    const cost = await add("4145", "Domarkurser_50 %");
    expect(cost.statusCode, cost.body).toBe(201);
    expect(cost.json<LedgerAccount>()).toMatchObject({ kind: "expense", active: true });
    expect((await add("2068", "Fond")).json<LedgerAccount>().kind).toBe("equity");
    const unknown = await add("9000", "Internt");
    expect([unknown.statusCode, detail(unknown)]).toEqual([400, "account_kind_unknown"]);
    const find = async (q: string) =>
      (await api(auditor.id, "GET", `${base}/accounts?q=${encodeURIComponent(q)}`))
        .json<LedgerAccountPage>()
        .items.map((a) => a.number);
    expect(await find("414")).toEqual(["4140", "4145"]);
    expect(await find("DOMARKURSER_50 %")).toEqual(["4145"]);
    expect(await find("%")).not.toContain("4140");
    for (const number of ["4145", "2068"]) {
      const id = (
        await api(auditor.id, "GET", `${base}/accounts?q=${number}`)
      ).json<LedgerAccountPage>().items[0]!.id;
      expect((await api(treasurer.id, "DELETE", `${base}/accounts/${id}`)).statusCode).toBe(204);
    }
  });

  it("keeps the accounts that the posting rules name", async () => {
    const role = (await api(auditor.id, "GET", `${base}/accounts?q=3030`)).json<LedgerAccountPage>()
      .items[0]!;
    for (const res of [
      await api(treasurer.id, "PATCH", `${base}/accounts/${role.id}`, { active: false }),
      await api(treasurer.id, "DELETE", `${base}/accounts/${role.id}`),
    ]) {
      expect([res.statusCode, detail(res)]).toEqual([409, "account_in_use"]);
    }
    const renamed = await api(treasurer.id, "PATCH", `${base}/accounts/${role.id}`, {
      name: role.name,
    });
    expect(renamed.statusCode).toBe(200);
  });
});

describe("access", () => {
  it("lets the auditor read but never write", async () => {
    expect(
      (await api(auditor.id, "GET", `${base}/vouchers?fiscalYearId=${yearId}`)).statusCode,
    ).toBe(200);
    const write = await api(auditor.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date: `${YEAR}-06-01`,
      text: "Nej",
      lines: [line(bank, 1), line(fees, -1)],
    });
    expect(write.statusCode).toBe(403);
    expect((await api(member.id, "GET", `${base}/settings`)).statusCode).toBe(403);
  });

  it("hides the books from another club's treasurer", async () => {
    const theirs = await buildPerson(s);
    await s.memberships.addMember(other.ctx, theirs.id);
    await s.roles.assignRole(other.ctx, theirs.id, "treasurer");
    const res = await api(theirs.id, "GET", `${base}/vouchers/${firstVoucher}`);
    expect(res.statusCode).toBe(404);
    const own = await api(
      theirs.id,
      "GET",
      `/clubs/${other.id}/accounting/vouchers/${firstVoucher}`,
    );
    // Their own club's books are off; the voucher is never reached.
    expect([own.statusCode, detail(own)]).toEqual([409, "accounting_off"]);
  });
});

describe("posting from other modules", () => {
  it("does nothing when the books are off and posts once per source", async () => {
    const accounting = new AccountingService(t.db);
    const input = {
      source: "test",
      sourceId: "01900000-0000-7000-8000-000000000001",
      date: `${YEAR}-07-01`,
      seriesCode: "C",
      text: "Avgift",
      lines: [
        { role: "bank" as const, amountMinor: 2_500 },
        { role: "event_fees" as const, amountMinor: -2_500 },
      ],
    };
    expect(await t.db.withTenant(other.ctx, (tx) => accounting.postInTx(tx, input))).toBeNull();
    const id = await t.db.withTenant(club.ctx, (tx) => accounting.postInTx(tx, input));
    expect(id).toBeTruthy();
    const again = await t.db.withTenant(club.ctx, (tx) => accounting.postInTx(tx, input));
    expect(again).toBe(id);
    const res = await api(auditor.id, "GET", `${base}/vouchers/${id}`);
    expect(res.json<Voucher>()).toMatchObject({
      status: "posted",
      number: 1,
      series: { code: "C" },
      source: "test",
    });
    expect(res.json<Voucher>().lines.map((l) => l.account.number)).toEqual(["1930", "3030"]);
  });
});

describe("dimensions", () => {
  it("keeps cost centres for groups and projects, codes unique per dimension", async () => {
    const team = await s.groups.createGroup(club.ctx, { name: "P2014", kind: "team" });
    const theirs = await s.groups.createGroup(other.ctx, { name: "F2014", kind: "team" });
    const created = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "cost_centre",
      code: "P2014",
      name: "Pojkar 2014",
      groupId: team.id,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json<AccountingObject>()).toMatchObject({ groupId: team.id, active: true });
    const taken = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "cost_centre",
      code: "P2014",
      name: "Dubblett",
    });
    expect([taken.statusCode, detail(taken)]).toEqual([409, "accounting_object_code_taken"]);
    const foreign = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "cost_centre",
      code: "F2014",
      name: "Fel klubb",
      groupId: theirs.id,
    });
    expect([foreign.statusCode, detail(foreign)]).toEqual([400, "accounting_reference_unknown"]);
    const wrong = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "project",
      code: "X",
      name: "Fel",
      groupId: team.id,
    });
    expect(wrong.statusCode).toBe(400);
    const project = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "project",
      code: "CUP",
      name: "Cupen",
    });
    const changed = await api(
      treasurer.id,
      "PATCH",
      `${base}/objects/${project.json<AccountingObject>().id}`,
      { active: false },
    );
    expect(changed.json<AccountingObject>().active).toBe(false);
    const list = await api(auditor.id, "GET", `${base}/objects`);
    expect(list.json<AccountingObjectList>().items.map((o) => o.code)).toEqual(["P2014", "CUP"]);
  });

  it("creates the groups' missing cost centres as the postings do, in the tree", async () => {
    const make = (name: string, parentGroupId?: string) =>
      s.groups.createGroup(club.ctx, {
        name,
        kind: parentGroupId ? "team" : "section",
        ...(parentGroupId ? { parentGroupId } : {}),
      });
    const section = await make("Beach");
    const [first, second, third] = [
      await make("Beach A", section.id),
      await make("Beach B", section.id),
      await make("Beach C", section.id),
    ];
    // One made by hand before the section's: it is hung under it.
    const byHand = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "cost_centre",
      code: "BEACHA",
      name: "Beach A",
      groupId: first.id,
    });
    expect(byHand.json<AccountingObject>().parentId).toBeNull();
    const create = (groupIds: string[], personId = treasurer.id) =>
      api(personId, "POST", `${base}/group-cost-centres`, { groupIds });
    const res = await create([second.id, first.id]);
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<AccountingObjectList>().items;
    expect(made.map((o) => o.name).sort()).toEqual(["Beach", "Beach B"]);
    const code = (id: string) => `G${id.replaceAll("-", "").slice(-12)}`;
    const top = made.find((o) => o.groupId === section.id)!;
    expect(made.find((o) => o.groupId === second.id)).toMatchObject({
      code: code(second.id),
      parentId: top.id,
    });
    const later = await api(treasurer.id, "POST", `${base}/objects`, {
      dimension: "cost_centre",
      code: "BEACHC",
      name: "Beach C",
      groupId: third.id,
    });
    expect(later.json<AccountingObject>().parentId).toBe(top.id);
    const all = (await api(auditor.id, "GET", `${base}/objects`)).json<AccountingObjectList>()
      .items;
    expect(all.find((o) => o.groupId === first.id)?.parentId).toBe(top.id);
    // Again: nothing more to make; a posting finds the same one.
    expect((await create([second.id])).json<AccountingObjectList>().items).toEqual([]);
    const accounting = new AccountingService(t.db);
    expect(
      await t.db.withTenant(club.ctx, (tx) => accounting.costCentreForGroupInTx(tx, second.id)),
    ).toBe(made.find((o) => o.groupId === second.id)!.id);

    const theirs = await s.groups.createGroup(other.ctx, { name: "Beach", kind: "team" });
    const foreign = await create([theirs.id]);
    expect([foreign.statusCode, detail(foreign)]).toEqual([400, "accounting_reference_unknown"]);
    expect((await create([second.id], auditor.id)).statusCode).toBe(403);
  });
});

describe("locking and closing", () => {
  const draft = (date: string) =>
    api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesA,
      date,
      text: "Utkast",
      lines: [line(bank, 100), line(fees, -100)],
    });

  it("locks a period with a second factor, never over drafts", async () => {
    const url = `${base}/fiscal-years/${yearId}/lock`;
    expect((await api(treasurer.id, "PUT", url, { through: `${YEAR}-03-31` })).statusCode).toBe(
      403,
    );
    const pending = (await draft(`${YEAR}-02-01`)).json<Voucher>();
    const blocked = await api(
      treasurer.id,
      "PUT",
      url,
      { through: `${YEAR}-03-31` },
      { mfa: true },
    );
    expect([blocked.statusCode, detail(blocked)]).toEqual([409, "fiscal_year_has_drafts"]);
    await api(treasurer.id, "DELETE", `${base}/vouchers/${pending.id}`);
    const locked = await api(treasurer.id, "PUT", url, { through: `${YEAR}-03-31` }, { mfa: true });
    expect(locked.json<FiscalYear>().lockedThrough).toBe(`${YEAR}-03-31`);
    const late = (await draft(`${YEAR}-03-20`)).json<Voucher>();
    const post = await api(treasurer.id, "POST", `${base}/vouchers/${late.id}/post`);
    expect([post.statusCode, detail(post)]).toEqual([409, "accounting_period_locked"]);
    await api(treasurer.id, "DELETE", `${base}/vouchers/${late.id}`);
    expect(await auditActionsOf(t, yearId)).toContain("accounting.year.locked");
  });

  it("closes the year in its book currency, with no drafts left", async () => {
    const url = `${base}/fiscal-years/${yearId}/close`;
    expect((await api(treasurer.id, "POST", url)).statusCode).toBe(403);
    const currency = await api(treasurer.id, "POST", url, undefined, { mfa: true });
    expect([currency.statusCode, detail(currency)]).toEqual([400, "exchange_rate_missing"]);
    await api(treasurer.id, "PATCH", `${base}/fiscal-years/${nextYearId}`, { currency: "SEK" });
    const pending = (await draft(`${YEAR}-06-01`)).json<Voucher>();
    const drafts = await api(treasurer.id, "POST", url, undefined, { mfa: true });
    expect([drafts.statusCode, detail(drafts)]).toEqual([409, "fiscal_year_has_drafts"]);
    await api(treasurer.id, "DELETE", `${base}/vouchers/${pending.id}`);

    const closed = await api(treasurer.id, "POST", url, undefined, { mfa: true });
    expect(closed.statusCode).toBe(200);
    expect(closed.json<FiscalYear>()).toMatchObject({ status: "closed" });
    // The result (fees 100 + 25 kr) moves to equity: 8999 against 2069, and
    // the next year opens with the bank and the result of earlier years.
    expect(await openingBalances(nextYearId)).toEqual({ "1930": 12_500, "2067": -12_500 });
    const late = await draft(`${YEAR}-12-01`);
    expect([late.statusCode, detail(late)]).toEqual([409, "fiscal_year_not_open"]);
  });

  it("reopens a closed year before the adoption, reversing the closing", async () => {
    const url = `${base}/fiscal-years/${yearId}/reopen`;
    const reopened = await api(treasurer.id, "POST", url, undefined, { mfa: true });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json<FiscalYear>().status).toBe("open");
    expect(await openingBalances(nextYearId)).toEqual({});
    const { rows } = await t.query<{ source: string | null; reverses: string | null }>(
      "admin",
      `SELECT source, reverses_voucher_id AS reverses FROM accounting_vouchers
       WHERE fiscal_year_id = $1 AND date = $2 ORDER BY id`,
      [yearId, `${YEAR}-12-31`],
    );
    expect(rows.map((r) => [r.source, r.reverses !== null])).toEqual([
      ["accounting.closing", false],
      [null, true],
    ]);
    // Closed again: a new closing voucher, the same opening balances.
    const again = await api(
      treasurer.id,
      "POST",
      `${base}/fiscal-years/${yearId}/close`,
      undefined,
      { mfa: true },
    );
    expect(again.statusCode).toBe(200);
    expect(await openingBalances(nextYearId)).toEqual({ "1930": 12_500, "2067": -12_500 });
    expect(await auditActionsOf(t, yearId)).toEqual(
      expect.arrayContaining(["accounting.year.closed", "accounting.year.reopened"]),
    );
  });

  it("leaves a year locked by closing to the signed reopening", async () => {
    await api(
      treasurer.id,
      "PATCH",
      `${base}/settings/locking`,
      { lockRule: "closing" },
      { mfa: true },
    );
    const res = await api(
      treasurer.id,
      "POST",
      `${base}/fiscal-years/${yearId}/reopen`,
      undefined,
      { mfa: true },
    );
    expect([res.statusCode, detail(res)]).toEqual([409, "fiscal_year_reopen_needs_signatures"]);
  });
});

async function openingBalances(fiscalYearId: string): Promise<Record<string, number>> {
  const { rows } = await t.query<{ number: string; amount: string }>(
    "admin",
    `SELECT a.number, o.amount_minor::text AS amount FROM accounting_opening_balances o
     JOIN accounting_accounts a ON a.id = o.account_id WHERE o.fiscal_year_id = $1
     ORDER BY a.number`,
    [fiscalYearId],
  );
  return Object.fromEntries(rows.map((r) => [r.number, Number(r.amount)]));
}

describe("reports", () => {
  let reports: string;
  beforeAll(() => {
    reports = `${base}/reports`;
  });

  it("balances the trial balance and leaves the closing out of the income statement", async () => {
    const res = await api(auditor.id, "GET", `${reports}/trial-balance?fiscalYearId=${yearId}`);
    expect(res.statusCode).toBe(200);
    const tb = res.json<TrialBalance>();
    expect(tb.debitMinor).toBe(tb.creditMinor);
    const closing = Object.fromEntries(tb.rows.map((r) => [r.account.number, r.closingMinor]));
    expect(closing).toMatchObject({
      "1930": 12_500,
      "3010": -10_000,
      "3030": -2_500,
      "8999": 12_500,
      "2069": -12_500,
    });

    const is = (
      await api(auditor.id, "GET", `${reports}/income-statement?fiscalYearId=${yearId}`)
    ).json<IncomeStatement>();
    expect(is.resultMinor).toBe(12_500);
    expect(is.comparison).toBeNull();
    expect(is.sections.flatMap((s) => s.accounts.map((a) => a.account.number))).toEqual([
      "3010",
      "3030",
    ]);
    expect(is.sections[0]).toMatchObject({ key: "income", totalMinor: 12_500 });
  });

  it("shows the balance sheet against the opening balances, and the next year compared", async () => {
    const bs = (
      await api(auditor.id, "GET", `${reports}/balance-sheet?fiscalYearId=${yearId}`)
    ).json<BalanceSheet>();
    expect(bs).toMatchObject({ assetsMinor: 12_500, equityLiabilitiesMinor: 12_500 });
    expect(bs.yearResultMinor).toBe(0);
    const next = (
      await api(auditor.id, "GET", `${reports}/balance-sheet?fiscalYearId=${nextYearId}`)
    ).json<BalanceSheet>();
    const equity = next.sections.find((s) => s.key === "equity");
    expect(
      equity?.accounts.map((a) => [a.account.number, a.amountMinor, a.comparisonMinor]),
    ).toEqual([["2067", 12_500, 12_500]]);
    const nextIs = (
      await api(auditor.id, "GET", `${reports}/income-statement?fiscalYearId=${nextYearId}`)
    ).json<IncomeStatement>();
    expect(nextIs.comparison).toEqual({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
    expect(nextIs).toMatchObject({ resultMinor: 0, comparisonResultMinor: 12_500 });
  });

  it("pages the journal in registration order and the ledger with its running balance", async () => {
    const first = (
      await api(auditor.id, "GET", `${reports}/journal?fiscalYearId=${yearId}&limit=3`)
    ).json<Journal>();
    expect(first.items.map((v) => `${v.series}${v.number}`)).toEqual(["A1", "A2", "A3"]);
    expect(first.nextCursor).toBe(first.items[2]?.voucherId);
    const rest = (
      await api(
        auditor.id,
        "GET",
        `${reports}/journal?fiscalYearId=${yearId}&limit=100&cursor=${first.nextCursor}`,
      )
    ).json<Journal>();
    expect(rest.items.map((v) => `${v.series}${v.number}`)).toEqual(["C1", "Y1", "Y2", "Y3"]);
    expect(rest.nextCursor).toBeNull();

    const url = `${reports}/ledger?fiscalYearId=${yearId}&accountId=${bank}`;
    const page = (await api(auditor.id, "GET", `${url}&limit=2`)).json<Ledger>();
    expect(page.items.map((l) => l.balanceMinor)).toEqual([50_000, 60_000]);
    const next = (
      await api(auditor.id, "GET", `${url}&limit=2&cursor=${page.nextCursor}`)
    ).json<Ledger>();
    expect(next.openingMinor).toBe(60_000);
    expect(next.items.map((l) => l.balanceMinor)).toEqual([10_000, 12_500]);
    expect(next.nextCursor).toBeNull();
  });

  it("filters by dimension and exports CSV, for readers only", async () => {
    const { items } = (
      await api(auditor.id, "GET", `${base}/objects`)
    ).json<AccountingObjectList>();
    const filtered = (
      await api(
        auditor.id,
        "GET",
        `${reports}/trial-balance?fiscalYearId=${yearId}&costCentreId=${items[0]!.id}`,
      )
    ).json<TrialBalance>();
    expect(filtered.rows).toEqual([]);
    const csv = await api(
      auditor.id,
      "GET",
      `${reports}/export?report=trial-balance&fiscalYearId=${yearId}`,
    );
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\r\n")).toContain(
      `1930,${closingName(csv.body)},0.00,625.00,500.00,125.00,SEK`,
    );
    const ledgerCsv = await api(
      auditor.id,
      "GET",
      `${reports}/export?report=ledger&fiscalYearId=${yearId}&accountId=${bank}`,
    );
    expect(ledgerCsv.body.trim().split("\r\n")).toHaveLength(5);
    const outside = await api(
      auditor.id,
      "GET",
      `${reports}/trial-balance?fiscalYearId=${yearId}&from=${YEAR - 1}-12-01`,
    );
    expect(outside.statusCode).toBe(400);
    expect(
      (await api(member.id, "GET", `${reports}/trial-balance?fiscalYearId=${yearId}`)).statusCode,
    ).toBe(403);
  });
});

describe("VAT", () => {
  let number: Map<string, string>;
  let seriesNext: string;
  const q1 = () => `fiscalYearId=${nextYearId}&from=${YEAR + 1}-01-01&to=${YEAR + 1}-03-31`;

  beforeAll(async () => {
    const { items } = (
      await api(auditor.id, "GET", `${base}/accounts?limit=500`)
    ).json<LedgerAccountPage>();
    number = new Map(items.map((a) => [a.number, a.id]));
    const cost = items.find((a) => a.kind === "expense" && a.number.startsWith("5"));
    number.set("cost", cost!.id);
    seriesNext = (await api(auditor.id, "GET", `${base}/fiscal-years/${nextYearId}/series`))
      .json<VoucherSeriesList>()
      .items.find((x) => x.code === "A")!.id;
  });

  const post = async (date: string, lines: object[]) => {
    const draft = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: seriesNext,
      date,
      text: "Moms",
      lines,
    });
    expect(draft.statusCode).toBe(201);
    await api(treasurer.id, "POST", `${base}/vouchers/${draft.json<Voucher>().id}/post`);
  };

  it("reports a period's VAT per code and box of the return", async () => {
    const off = await api(auditor.id, "GET", `${base}/reports/vat?${q1()}`);
    expect([off.statusCode, detail(off)]).toEqual([409, "accounting_vat_off"]);
    const on = await api(treasurer.id, "PATCH", `${base}/settings`, { vatEnabled: true });
    expect(on.statusCode).toBe(204);
    // A sale of 100 kr + 25 % VAT and a purchase of 40 kr + 10 kr VAT
    // (input VAT without a code: every input code shares box 48).
    await post(`${YEAR + 1}-02-10`, [
      line(number.get("1930")!, 12_500),
      { ...line(number.get("3010")!, -10_000), vatCode: "se.out25" },
      line(number.get("2610")!, -2_500),
    ]);
    await post(`${YEAR + 1}-02-20`, [
      { ...line(number.get("cost")!, 4_000), vatCode: "se.in25" },
      line(number.get("2640")!, 1_000),
      line(number.get("1930")!, -5_000),
    ]);
    const res = await api(auditor.id, "GET", `${base}/reports/vat?${q1()}`);
    expect(res.statusCode).toBe(200);
    const vat = res.json<VatReport>();
    expect(vat).toMatchObject({
      outputMinor: 2_500,
      inputMinor: 1_000,
      netMinor: 1_500,
      unassignedMinor: 0,
    });
    expect(vat.boxes).toEqual([
      { box: "05", amountMinor: 10_000 },
      { box: "10", amountMinor: 2_500 },
      { box: "48", amountMinor: 1_000 },
    ]);
    expect(vat.codes.find((c) => c.code === "se.out25")).toMatchObject({
      baseMinor: 10_000,
      vatMinor: 2_500,
    });
    expect(vat.codes.find((c) => c.code === "se.in25")).toMatchObject({ baseMinor: 4_000 });
    const csv = await api(auditor.id, "GET", `${base}/reports/export?report=vat&${q1()}`);
    expect(csv.body.split("\r\n")).toContain("net,,,,15.00,,SEK");
  });

  it("drafts the settlement once, which the report leaves out", async () => {
    const url = `${base}/fiscal-years/${nextYearId}/vat-settlement`;
    const body = { from: `${YEAR + 1}-01-01`, to: `${YEAR + 1}-03-31` };
    expect((await api(auditor.id, "POST", url, body)).statusCode).toBe(403);
    const res = await api(treasurer.id, "POST", url, body);
    expect(res.statusCode).toBe(201);
    const v = res.json<Voucher>();
    expect(v).toMatchObject({
      status: "draft",
      date: `${YEAR + 1}-03-31`,
      source: "accounting.vat_settlement",
      balanced: true,
    });
    expect(v.lines.map((l) => [l.account.number, l.debitMinor, l.creditMinor])).toEqual([
      ["2610", 2_500, 0],
      ["2640", 0, 1_000],
      ["2650", 0, 1_500],
    ]);
    const again = await api(treasurer.id, "POST", url, body);
    expect([again.statusCode, detail(again)]).toEqual([409, "vat_settlement_exists"]);
    await api(treasurer.id, "POST", `${base}/vouchers/${v.id}/post`);
    const after = (await api(auditor.id, "GET", `${base}/reports/vat?${q1()}`)).json<VatReport>();
    expect(after.netMinor).toBe(1_500);
    const empty = await api(treasurer.id, "POST", url, {
      from: `${YEAR + 1}-04-01`,
      to: `${YEAR + 1}-06-30`,
    });
    expect([empty.statusCode, detail(empty)]).toEqual([409, "vat_settlement_empty"]);
  });
});

describe("exchange rates", () => {
  it("gives the Riksbank's rate of the latest banking day, cross rates through SEK", async () => {
    const before = sweaRequests;
    const url = `/exchange-rates?currency=EUR&date=${YEAR + 1}-02-05`;
    const res = await api(member.id, "GET", url);
    expect(res.statusCode).toBe(200);
    expect(res.json<ExchangeRate>()).toEqual({
      from: "EUR",
      to: "SEK",
      date: `${YEAR + 1}-02-05`,
      rate: "11.5",
      observedOn: `${YEAR + 1}-02-03`,
      source: "riksbank",
    });
    await api(member.id, "GET", url);
    expect(sweaRequests - before).toBe(1);
    const cross = await api(member.id, "GET", `${url}&in=NOK`);
    expect(cross.json<ExchangeRate>().rate).toBe("12.1052631579");
    const unknown = await api(member.id, "GET", `/exchange-rates?currency=XXX&date=${YEAR}-01-05`);
    expect([unknown.statusCode, detail(unknown)]).toEqual([400, "exchange_rate_missing"]);
  });

  it("fills in the rate of a line in another currency, a rate by hand wins", async () => {
    const series = (await api(auditor.id, "GET", `${base}/fiscal-years/${nextYearId}/series`))
      .json<VoucherSeriesList>()
      .items.find((x) => x.code === "A")!.id;
    const res = await api(treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: series,
      date: `${YEAR + 1}-02-05`,
      text: "Domare",
      lines: [
        { ...line(bank, 11_500), foreign: { amountMinor: 1_000, currency: "EUR" } },
        {
          ...line(fees, -11_600),
          foreign: {
            amountMinor: 1_000,
            currency: "EUR",
            rate: "11.6",
            rateDate: `${YEAR + 1}-02-05`,
          },
        },
        line(bank, 100),
      ],
    });
    expect(res.statusCode).toBe(201);
    const v = res.json<Voucher>();
    expect(v.lines.map((l) => l.foreign)).toEqual([
      {
        amountMinor: 1_000,
        currency: "EUR",
        rate: "11.5",
        rateDate: `${YEAR + 1}-02-03`,
        rateSource: "riksbank",
      },
      {
        amountMinor: -1_000,
        currency: "EUR",
        rate: "11.6",
        rateDate: `${YEAR + 1}-02-05`,
        rateSource: "manual",
      },
      null,
    ]);
    await api(treasurer.id, "DELETE", `${base}/vouchers/${v.id}`);
  });

  it("keeps a currency account in its currency and revalues it at the rate of a date", async () => {
    const account = await api(treasurer.id, "POST", `${base}/accounts`, {
      number: "1931",
      name: "Bank EUR",
      kind: "asset",
      currency: "EUR",
    });
    expect(account.statusCode).toBe(201);
    const euros = account.json<{ id: string }>().id;
    const series = (await api(auditor.id, "GET", `${base}/fiscal-years/${nextYearId}/series`))
      .json<VoucherSeriesList>()
      .items.find((x) => x.code === "A")!.id;
    const voucher = (lines: object[]) =>
      api(treasurer.id, "POST", `${base}/vouchers`, {
        seriesId: series,
        date: `${YEAR + 1}-02-05`,
        text: "Cupintäkt",
        lines,
      });
    const plain = await voucher([line(euros, 11_500), line(fees, -11_500)]);
    expect([plain.statusCode, detail(plain)]).toEqual([400, "account_currency_mismatch"]);
    const draft = await voucher([
      { ...line(euros, 11_500), foreign: { amountMinor: 1_000, currency: "EUR" } },
      line(fees, -11_500),
    ]);
    expect(draft.statusCode).toBe(201);
    await api(treasurer.id, "POST", `${base}/vouchers/${draft.json<Voucher>().id}/post`);

    const url = `${base}/fiscal-years/${nextYearId}/revaluation`;
    const body = { date: `${YEAR + 1}-06-30` };
    expect((await api(auditor.id, "POST", url, body)).statusCode).toBe(403);
    const res = await api(treasurer.id, "POST", url, body);
    expect(res.statusCode).toBe(201);
    // 10 EUR booked at 11.50, worth 12.00 on 30 June: 5 kr exchange gain.
    const v = res.json<Voucher>();
    expect(v).toMatchObject({ status: "draft", source: "accounting.revaluation", balanced: true });
    expect(v.lines.map((l) => [l.account.number, l.debitMinor, l.creditMinor])).toEqual([
      ["1931", 500, 0],
      ["3960", 0, 500],
    ]);
    const again = await api(treasurer.id, "POST", url, body);
    expect([again.statusCode, detail(again)]).toEqual([409, "revaluation_exists"]);
    await api(treasurer.id, "DELETE", `${base}/vouchers/${v.id}`);
  });

  it("opens a next year in another book currency at the closing day's rate", async () => {
    const third = await buildClub(s);
    await subscribeToFeatures(t, [third.id], ["accounting"]);
    const keeper = await buildPerson(s);
    await s.memberships.addMember(third.ctx, keeper.id);
    await s.roles.assignRole(third.ctx, keeper.id, "treasurer");
    const books = `/clubs/${third.id}/accounting`;
    const enabled = await api(
      keeper.id,
      "POST",
      `${books}/enable`,
      {
        template: "se.sports_club",
        fiscalYear: {
          startsOn: `${YEAR - 5}-01-01`,
          endsOn: `${YEAR - 5}-12-31`,
          currency: "SEK",
          method: "cash",
        },
      },
      { mfa: true },
    );
    expect(enabled.statusCode).toBe(201);
    const years = (await api(keeper.id, "GET", `${books}/fiscal-years`)).json<FiscalYearList>();
    const first = years.items[0]!.id;
    const { items } = (await api(keeper.id, "GET", `${books}/accounts`)).json<LedgerAccountPage>();
    const id = (n: string) => items.find((a) => a.number === n)!.id;
    const series = (await api(keeper.id, "GET", `${books}/fiscal-years/${first}/series`))
      .json<VoucherSeriesList>()
      .items.find((x) => x.code === "A")!.id;
    const draft = await api(keeper.id, "POST", `${books}/vouchers`, {
      seriesId: series,
      date: `${YEAR - 5}-06-01`,
      text: "Avgifter",
      lines: [line(id("1930"), 10_000), line(id("3010"), -10_000)],
    });
    await api(keeper.id, "POST", `${books}/vouchers/${draft.json<Voucher>().id}/post`);
    const next = await api(keeper.id, "POST", `${books}/fiscal-years`, {
      startsOn: `${YEAR - 4}-01-01`,
      endsOn: `${YEAR - 4}-12-31`,
      currency: "EUR",
      method: "cash",
    });
    const closed = await api(keeper.id, "POST", `${books}/fiscal-years/${first}/close`, undefined, {
      mfa: true,
    });
    expect(closed.statusCode).toBe(200);
    // 100 kr at 10 SEK per EUR: 10 EUR in the bank and in retained result.
    expect(await openingBalances(next.json<FiscalYear>().id)).toEqual({
      "1930": 1_000,
      "2067": -1_000,
    });
  });
});

/** A new club with books from the template and its first year; its treasurer. */
async function newBooks(startsOn: string, endsOn: string) {
  const books = await buildClub(s);
  await subscribeToFeatures(t, [books.id], ["accounting"]);
  const keeper = await buildPerson(s);
  await s.memberships.addMember(books.ctx, keeper.id);
  await s.roles.assignRole(books.ctx, keeper.id, "treasurer");
  const url = `/clubs/${books.id}/accounting`;
  const enabled = await api(
    keeper.id,
    "POST",
    `${url}/enable`,
    {
      template: "se.sports_club",
      fiscalYear: { startsOn, endsOn, currency: "SEK", method: "cash" },
    },
    { mfa: true },
  );
  expect(enabled.statusCode).toBe(201);
  const year = (await api(keeper.id, "GET", `${url}/fiscal-years`)).json<FiscalYearList>()
    .items[0]!;
  return { url, keeper, yearId: year.id, club: books };
}

const closingOf = (tb: TrialBalance) =>
  Object.fromEntries(
    tb.rows.filter((r) => r.closingMinor !== 0).map((r) => [r.account.number, r.closingMinor]),
  );

describe("SIE 4", () => {
  let exported: Buffer;

  it("exports the year with a second factor, never a counterpart", async () => {
    const url = `${base}/fiscal-years/${yearId}/sie`;
    expect((await api(treasurer.id, "GET", url)).statusCode).toBe(403);
    expect((await api(auditor.id, "GET", url, undefined, { mfa: true })).statusCode).toBe(403);
    const res = await api(treasurer.id, "GET", url, undefined, { mfa: true });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("IBM437");
    exported = res.rawPayload;
    const text = decodePc8(exported);
    expect(text).toMatch(/^#FLAGGA 0\r\n#FORMAT PC8\r\n#SIETYP 4\r\n/);
    expect(text).toContain(`#RAR 0 ${YEAR}0101 ${YEAR}1231`);
    expect(text).toContain("#KTYP 1930 T");
    expect(text).toMatch(/#VER A 1 \d{8} "Medlemsavgifter" \d{8}/);
    expect(text).not.toContain("Bankgiro");
    expect(await auditActionsOf(t, yearId)).toContain("accounting.sie.exported");
  });

  it("imports the file into another club's empty year: the same books", async () => {
    const copy = await newBooks(`${YEAR}-01-01`, `${YEAR}-12-31`);
    const body = { fiscalYearId: copy.yearId, content: exported.toString("base64") };
    const noMfa = await api(copy.keeper.id, "POST", `${copy.url}/sie-import`, body);
    expect(noMfa.statusCode).toBe(403);
    const dry = await api(copy.keeper.id, "POST", `${copy.url}/sie-import`, body, { mfa: true });
    expect(dry.statusCode).toBe(200);
    const report = dry.json<SieImportReport>();
    expect(report).toMatchObject({ dryRun: true, applied: false, errors: [], renumbered: 0 });
    expect(report.vouchers).toBeGreaterThan(4);
    const source = (
      await api(auditor.id, "GET", `${base}/reports/trial-balance?fiscalYearId=${yearId}`)
    ).json<TrialBalance>();
    const before = (
      await api(
        copy.keeper.id,
        "GET",
        `${copy.url}/reports/trial-balance?fiscalYearId=${copy.yearId}`,
      )
    ).json<TrialBalance>();
    expect(before.rows).toEqual([]);

    const applied = await api(
      copy.keeper.id,
      "POST",
      `${copy.url}/sie-import`,
      { ...body, dryRun: false },
      { mfa: true },
    );
    expect(applied.json<SieImportReport>()).toMatchObject({ applied: true, errors: [] });
    const after = (
      await api(
        copy.keeper.id,
        "GET",
        `${copy.url}/reports/trial-balance?fiscalYearId=${copy.yearId}`,
      )
    ).json<TrialBalance>();
    expect(closingOf(after)).toEqual(closingOf(source));
    const again = await api(copy.keeper.id, "POST", `${copy.url}/sie-import`, body, { mfa: true });
    expect(again.json<SieImportReport>().errors).toContainEqual({
      line: 0,
      code: "sie_year_not_empty",
    });
  });

  it("imports a file from another program: chart, objects, opening balances, vouchers", async () => {
    const other = await newBooks("2025-01-01", "2025-12-31");
    const content = readFileSync(new URL("./fixtures/other-system.se", import.meta.url)).toString(
      "base64",
    );
    const res = await api(
      other.keeper.id,
      "POST",
      `${other.url}/sie-import`,
      { fiscalYearId: other.yearId, content, dryRun: false },
      { mfa: true },
    );
    expect(res.statusCode).toBe(200);
    const report = res.json<SieImportReport>();
    expect(report).toMatchObject({
      applied: true,
      errors: [],
      program: "Exempelbokföring",
      objects: { added: 3 },
      openingBalances: 3,
      vouchers: 4,
      lines: 9,
    });
    expect(report.warnings.map((w) => w.code)).toEqual(["sie_dimension_ignored"]);
    const tb = (
      await api(
        other.keeper.id,
        "GET",
        `${other.url}/reports/trial-balance?fiscalYearId=${other.yearId}`,
      )
    ).json<TrialBalance>();
    expect(closingOf(tb)).toMatchObject({
      "1910": 50_000,
      "1930": 1_800_040,
      "2067": -1_550_000,
      "3010": -300_000,
      "3990": -120_000,
      "5010": 125_000,
      "8310": -5_040,
    });
    expect(tb.debitMinor).toBe(tb.creditMinor);
  });

  it("refuses a file that does not fit the year, applying nothing", async () => {
    const other = await newBooks("2024-01-01", "2024-12-31");
    const content = Buffer.from(
      [
        "#RAR 0 20240101 20241231",
        '#KONTO 1930 "Bank"',
        '#VER A 1 20240105 "Obalanserad"',
        "{",
        "#TRANS 1930 {} 100.00",
        "#TRANS 9999 {} -90.00",
        "}",
      ].join("\r\n"),
    ).toString("base64");
    const res = await api(
      other.keeper.id,
      "POST",
      `${other.url}/sie-import`,
      { fiscalYearId: other.yearId, content, dryRun: false },
      { mfa: true },
    );
    const report = res.json<SieImportReport>();
    expect(report.applied).toBe(false);
    expect(report.errors).toEqual([
      { line: 3, code: "sie_unknown_account" },
      { line: 3, code: "sie_voucher_unbalanced" },
    ]);
  });
});

/** The bank account's name as the CSV writes it. */
function closingName(body: string): string {
  return (
    body
      .split("\r\n")
      .find((l) => l.startsWith("1930,"))
      ?.split(",")[1] ?? ""
  );
}

describe("adoption and reopening with signatures", () => {
  const Y = YEAR - 3;
  let url: string;
  let keeper: BuiltPerson;
  let books: string;
  let chair: BuiltPerson;
  let revisor: BuiltPerson;
  let bystander: BuiltPerson;
  let reopeningId: string;

  const close = () =>
    api(keeper.id, "POST", `${url}/fiscal-years/${books}/close`, undefined, { mfa: true });
  const adopt = (body: Record<string, unknown>) =>
    api(keeper.id, "POST", `${url}/fiscal-years/${books}/adoption`, body, { mfa: true });
  const ask = (signers: string[], person = keeper.id) =>
    api(
      person,
      "POST",
      `${url}/fiscal-years/${books}/reopenings`,
      { reason: "Fel i öppningsbalansen för banken", signers },
      { mfa: true },
    );
  const sign = (person: string, reopening: string, decision: "approve" | "refuse") =>
    api(person, "POST", `${url}/reopenings/${reopening}/signatures`, { decision }, { mfa: true });
  const yearStatus = async () =>
    (await api(keeper.id, "GET", `${url}/fiscal-years`))
      .json<FiscalYearList>()
      .items.find((y) => y.id === books)?.status;

  beforeAll(async () => {
    const made = await newBooks(`${Y}-01-01`, `${Y}-12-31`);
    url = made.url;
    keeper = made.keeper;
    books = made.yearId;
    const ctx = made.club.ctx;
    chair = await buildPerson(s);
    revisor = await buildPerson(s);
    bystander = await buildPerson(s);
    for (const p of [chair, revisor, bystander]) await s.memberships.addMember(ctx, p.id);
    await s.roles.assignRole(ctx, chair.id, "chair");
    await s.roles.assignRole(ctx, revisor.id, "auditor");
  });

  it("adopts a closed year by the annual meeting and locks it", async () => {
    expect((await adopt({ body: "annual_meeting", adoptedOn: `${Y + 1}-03-15` })).statusCode).toBe(
      409,
    );
    expect((await close()).statusCode).toBe(200);
    const noMfa = await api(keeper.id, "POST", `${url}/fiscal-years/${books}/adoption`, {
      body: "annual_meeting",
      adoptedOn: `${Y + 1}-03-15`,
    });
    expect(noMfa.statusCode).toBe(403);
    const early = await adopt({ body: "annual_meeting", adoptedOn: `${Y}-12-31` });
    expect([early.statusCode, detail(early)]).toEqual([400, "adoption_before_year_end"]);
    const unknown = await adopt({
      body: "annual_meeting",
      adoptedOn: `${Y + 1}-03-15`,
      minutesDocumentId: "0190f0f0-0000-7000-8000-000000000000",
    });
    expect([unknown.statusCode, detail(unknown)]).toEqual([400, "adoption_reference_unknown"]);
    const adopted = await adopt({
      body: "annual_meeting",
      adoptedOn: `${Y + 1}-03-15`,
      discharge: "granted",
    });
    expect(adopted.statusCode).toBe(201);
    expect(adopted.json<FiscalYearAdoption>()).toMatchObject({
      body: "annual_meeting",
      discharge: "granted",
      supersededAt: null,
      recordedBy: { id: keeper.id },
    });
    expect(await yearStatus()).toBe("adopted");
    const twice = await adopt({ body: "annual_meeting", adoptedOn: `${Y + 1}-03-16` });
    expect([twice.statusCode, detail(twice)]).toEqual([409, "fiscal_year_adopted"]);
    const alone = await api(keeper.id, "POST", `${url}/fiscal-years/${books}/reopen`, undefined, {
      mfa: true,
    });
    expect([alone.statusCode, detail(alone)]).toEqual([409, "fiscal_year_reopen_needs_signatures"]);
  });

  it("asks for a reopening only with enough signers who may sign, one an auditor", async () => {
    const few = await ask([chair.id]);
    expect([few.statusCode, detail(few)]).toEqual([400, "reopening_signers_invalid"]);
    const outsider = await ask([chair.id, bystander.id]);
    expect([outsider.statusCode, detail(outsider)]).toEqual([400, "reopening_signers_invalid"]);
    // The club has an auditor and requires one: the chair and the treasurer are not enough.
    const noAuditor = await ask([chair.id, chair.id]);
    expect([noAuditor.statusCode, detail(noAuditor)]).toEqual([400, "reopening_signers_invalid"]);
    expect((await ask([chair.id, revisor.id], chair.id)).statusCode).toBe(403);

    const asked = await ask([chair.id, revisor.id]);
    expect(asked.statusCode).toBe(201);
    const r = asked.json<Reopening>();
    reopeningId = r.id;
    expect(r).toMatchObject({
      status: "pending",
      requiredSignatures: 3,
      requiresAuditor: true,
      approvals: 1,
      canSign: false,
    });
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.signatures.map((x) => [x.role, x.decision, x.mine])).toEqual([
      ["treasurer", "approve", true],
      ["chair", null, false],
      ["auditor", null, false],
    ]);
    const again = await ask([chair.id, revisor.id]);
    expect([again.statusCode, detail(again)]).toEqual([409, "reopening_pending"]);
  });

  it("lists the request under /me for its signers only", async () => {
    const mine = (await api(revisor.id, "GET", "/me/reopening-requests")).json<{
      items: { reopeningId: string; role: string }[];
    }>();
    expect(mine.items).toEqual([expect.objectContaining({ reopeningId, role: "auditor" })]);
    const none = (await api(bystander.id, "GET", "/me/reopening-requests")).json<{
      items: unknown[];
    }>();
    expect(none.items).toEqual([]);
    const seen = (
      await api(revisor.id, "GET", `${url}/reopenings/${reopeningId}`)
    ).json<Reopening>();
    expect(seen.canSign).toBe(true);
  });

  it("reopens the year when the last required signer approves", async () => {
    const noMfa = await api(revisor.id, "POST", `${url}/reopenings/${reopeningId}/signatures`, {
      decision: "approve",
    });
    expect(noMfa.statusCode).toBe(403);
    const first = await sign(revisor.id, reopeningId, "approve");
    expect(first.statusCode).toBe(201);
    expect(first.json<Reopening>()).toMatchObject({ status: "pending", approvals: 2 });
    const twice = await sign(revisor.id, reopeningId, "approve");
    expect([twice.statusCode, detail(twice)]).toEqual([409, "already_signed"]);
    expect((await sign(bystander.id, reopeningId, "approve")).statusCode).toBe(403);

    const last = await sign(chair.id, reopeningId, "approve");
    expect(last.json<Reopening>()).toMatchObject({ status: "reopened", approvals: 3 });
    expect(await yearStatus()).toBe("open");
    const adoptions = (
      await api(keeper.id, "GET", `${url}/fiscal-years/${books}/adoptions`)
    ).json<FiscalYearAdoptionList>();
    expect(adoptions.items).toHaveLength(1);
    expect(adoptions.items[0]?.supersededAt).not.toBeNull();
    expect(await auditActionsOf(t, reopeningId)).toEqual(
      expect.arrayContaining(["accounting.reopening.requested", "accounting.reopening.signed"]),
    );
    expect(await auditActionsOf(t, books)).toEqual(
      expect.arrayContaining(["accounting.year.adopted", "accounting.year.reopened"]),
    );
    const { rows } = await t.query<{ type: string }>(
      "admin",
      `SELECT type FROM outbox.events WHERE payload->>'reopeningId' = $1 ORDER BY id`,
      [reopeningId],
    );
    expect(rows.map((r) => r.type)).toEqual([
      "accounting.reopening.requested",
      "accounting.reopening.decided",
    ]);
  });

  it("ends a request on a refusal, a withdrawal or its expiry", async () => {
    expect((await close()).statusCode).toBe(200);
    expect((await adopt({ body: "annual_meeting", adoptedOn: `${Y + 1}-04-01` })).statusCode).toBe(
      201,
    );
    const refused = (await ask([chair.id, revisor.id])).json<Reopening>();
    const no = await sign(chair.id, refused.id, "refuse");
    expect(no.json<Reopening>().status).toBe("refused");
    expect(await yearStatus()).toBe("adopted");
    expect((await sign(revisor.id, refused.id, "approve")).statusCode).toBe(409);

    const withdrawn = (await ask([chair.id, revisor.id])).json<Reopening>();
    const back = await api(
      keeper.id,
      "POST",
      `${url}/reopenings/${withdrawn.id}/withdraw`,
      undefined,
      {
        mfa: true,
      },
    );
    expect(back.json<Reopening>().status).toBe("withdrawn");

    const late = (await ask([chair.id, revisor.id])).json<Reopening>();
    await t.query(
      "admin",
      `UPDATE accounting_year_reopenings SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [late.id],
    );
    const expired = await sign(chair.id, late.id, "approve");
    expect([expired.statusCode, detail(expired)]).toEqual([409, "reopening_not_pending"]);
    const list = (
      await api(revisor.id, "GET", `${url}/fiscal-years/${books}/reopenings`)
    ).json<ReopeningList>();
    expect(list.items.map((x) => x.status)).toEqual([
      "pending",
      "withdrawn",
      "refused",
      "reopened",
    ]);
    expect(
      (await api(revisor.id, "GET", "/me/reopening-requests")).json<{ items: unknown[] }>().items,
    ).toEqual([]);
  });
});

describe("monthly sums (P3.10, ADR 0076)", () => {
  it("equal the voucher lines after everything above: postings, reversals, closings, SIE imports", async () => {
    const { rows } = await t.query<{ years: number; sums: number; wrong: number }>(
      "admin",
      `SELECT count(*)::integer AS years,
         (SELECT count(*)::integer FROM public.accounting_period_sums) AS sums,
         coalesce(sum(app.accounting_period_sums_mismatches(id)), 0)::integer AS wrong
       FROM public.accounting_fiscal_years`,
    );
    expect(rows[0]!.years).toBeGreaterThan(3);
    expect(rows[0]!.sums).toBeGreaterThan(10);
    expect(rows[0]!.wrong).toBe(0);
  });
});
