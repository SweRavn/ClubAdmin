// SPDX-License-Identifier: AGPL-3.0-only
// Fee runs in a job and the export through the API (P3.10 part B, #29,
// #30): preview, confirm, send in batches. A run that breaks in the middle,
// is tried again or is worked on twice at once sends every invoice once and
// spends a credit once; what changed since the preview is shown again.

import type {
  FeeCreditPage,
  FeeInvoicePage,
  FeeInvoiceRun,
  FeePlan,
  FeeRunDraftPage,
} from "@laganda/shared";
import { localDate } from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { actor, buildClub, buildPerson } from "../../testing/builders.ts";
import { type ApiResponse, detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  THIS_YEAR,
} from "../../testing/money.ts";
import { FeeRunsService } from "./fee-runs.service.ts";
import type { FeesService } from "./fees.service.ts";

const c = useConcurrencyTest();
const today = () => localDate(new Date(), "Europe/Stockholm");
let jobs: FeeRunsService;

beforeAll(() => {
  // Two payers at a time, so that a few families make several batches.
  jobs = new FeeRunsService(c.t.db, c.s.fees, { batchPayers: 2 });
});

const json = <T>(res: ApiResponse, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};

/** Families with one child each in the team, besides the club's own family. */
async function families(x: MoneyClub, n: number): Promise<{ parent: string; child: string }[]> {
  const out = [];
  for (let i = 0; i < n; i++) {
    const parent = await buildPerson(c.s);
    const { child } = await c.s.guardianships.addChild(actor(parent.id), {
      givenName: `Barn${i}`,
      familyName: "Testsson",
      birthDate: `${THIS_YEAR - 9}-04-01`,
    });
    await c.s.memberships.addMember(x.club.ctx, child.id);
    await c.s.memberships.addToGroup(x.club.ctx, x.groupId, child.id);
    out.push({ parent: parent.id, child: child.id });
  }
  return out;
}

async function plan(x: MoneyClub, name: string, amountMinor: number): Promise<string> {
  const res = await c.api(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
    body: {
      name,
      kind: "other",
      targets: { groupIds: [x.groupId] },
      amountMinor,
      period: { kind: "dates", startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31` },
    },
  });
  return json<FeePlan>(res, 201).id;
}

const create = async (x: MoneyClub, planId: string, name = "Avgifter") =>
  json<FeeInvoiceRun>(
    await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/previews`, {
      body: { name, planIds: [planId], onDate: `${THIS_YEAR}-03-01` },
    }),
    202,
  );
const get = async (x: MoneyClub, id: string) =>
  json<FeeInvoiceRun>(await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}`));
const confirm = (x: MoneyClub, id: string) =>
  c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/${id}/confirmation`, { body: {} });
const work = (x: MoneyClub, id: string, service = jobs, last = false) =>
  service.runJob(x.club.id, id, last);

const invoices = async (x: MoneyClub) =>
  json<FeeInvoicePage>(await c.api(x.treasurer.id, "GET", `${x.url}/fee-invoices?limit=100`)).items;

/** A previewed run of a fee of the whole team. */
async function previewed(x: MoneyClub, amountMinor = 30_000) {
  const planId = await plan(x, `Avgift ${amountMinor}`, amountMinor);
  const run = await create(x, planId);
  await work(x, run.id);
  return { planId, runId: run.id };
}

/** What the runs' vouchers book as claims on the payers. */
const claimsOf = async (x: MoneyClub) =>
  Object.values(await accountsOf(c.t, x.club.id, ["fee_invoice_run"]))
    .filter((v) => v > 0)
    .reduce((a, b) => a + b, 0);

/** The fees service whose `n`th batch breaks after its invoices are written. */
function breaking(n: number): FeesService {
  let calls = 0;
  return Object.assign(Object.create(c.s.fees) as FeesService, {
    issueInTx: async (...args: Parameters<FeesService["issueInTx"]>) => {
      const result = await c.s.fees.issueInTx(...args);
      calls += 1;
      if (calls === n) throw new Error("the process went away");
      return result;
    },
  });
}

describe("a fee run in a job", () => {
  it("is computed, shown, confirmed and sent in batches", async () => {
    const x = await moneyClub(c);
    await families(x, 4);
    const lonely = await buildPerson(c.s, { birthDate: `${THIS_YEAR - 8}-02-01` });
    await c.s.memberships.addMember(x.club.ctx, lonely.id);
    await c.s.memberships.addToGroup(x.club.ctx, x.groupId, lonely.id);
    const planId = await plan(x, "Medlemsavgift", 30_000);
    const run = await create(x, planId);
    expect(run).toMatchObject({ status: "previewing", invoiceCount: 0, progress: 0 });
    // Nothing to confirm yet.
    expect(detailOf(await confirm(x, run.id))).toBe("fee_run_state");
    await work(x, run.id);
    expect(await get(x, run.id)).toMatchObject({
      status: "previewed",
      invoiceCount: 5,
      totalMinor: 150_000,
      progress: 0,
      errorCode: null,
      resumable: false,
    });
    expect(await invoices(x)).toEqual([]);

    // Two pages of drafts, each payer once, and the child nobody can pay for.
    const url = `${x.url}/invoice-runs/${run.id}/drafts`;
    const first = json<FeeRunDraftPage>(await c.api(x.treasurer.id, "GET", `${url}?limit=3`));
    const second = json<FeeRunDraftPage>(
      await c.api(x.treasurer.id, "GET", `${url}?limit=3&cursor=${first.nextCursor}`),
    );
    expect(first.items).toHaveLength(3);
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.payer?.id)).size).toBe(5);
    const without = json<FeeRunDraftPage>(
      await c.api(x.treasurer.id, "GET", `${url}?kind=without_payer`),
    );
    expect(without.items.map((i) => [i.payer, i.lines[0]!.person?.id])).toEqual([
      [null, lonely.id],
    ]);

    // Asked twice, it is confirmed once.
    expect(json<FeeInvoiceRun>(await confirm(x, run.id), 202).status).toBe("confirming");
    expect(json<FeeInvoiceRun>(await confirm(x, run.id), 202).status).toBe("confirming");
    expect(detailOf(await c.api(x.treasurer.id, "DELETE", `${x.url}/invoice-runs/${run.id}`))).toBe(
      "fee_run_state",
    );
    await work(x, run.id);
    expect(await get(x, run.id)).toMatchObject({
      status: "confirmed",
      invoiceCount: 5,
      progress: 5,
      totalMinor: 150_000,
    });
    const sent = await invoices(x);
    expect(sent).toHaveLength(5);
    expect(sent.map((i) => i.number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    // The books hold the claims once, and no draft is left.
    expect(await claimsOf(x)).toBe(150_000);
    const left = await c.t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM fee_run_drafts WHERE run_id = $1",
      [run.id],
    );
    expect(left.rows[0]!.n).toBe(0);
    const actions = await clubAuditOf(c.t, x.club.id);
    expect(actions.filter((a) => a.startsWith("fee.run."))).toEqual([
      "fee.run.queued",
      "fee.run.previewed",
      "fee.run.confirmed",
    ]);
    // Done: running the job again changes nothing.
    await work(x, run.id);
    expect(await invoices(x)).toHaveLength(5);
  });

  it("goes on after breaking in the middle: no payer twice, none forgotten, a credit spent once", async () => {
    const x = await moneyClub(c);
    await families(x, 5);
    // The club's own family paid 500 kr too much of an earlier invoice.
    const before = await previewed(x, 10_000);
    json(await confirm(x, before.runId), 202);
    await work(x, before.runId);
    for (const i of await invoices(x)) {
      json(
        await c.api(x.treasurer.id, "POST", `${x.url}/fee-invoices/${i.id}/payments`, {
          body: { amountMinor: i.totalMinor + 25_000, paidOn: today() },
        }),
        201,
      );
    }
    const credits = async () =>
      json<FeeCreditPage>(await c.api(x.treasurer.id, "GET", `${x.url}/fee-credits`)).items.reduce(
        (s, i) => s + i.remainingMinor,
        0,
      );
    expect(await credits()).toBe(6 * 25_000);

    const { runId } = await previewed(x, 40_000);
    json(await confirm(x, runId), 202);
    // The second batch is written, then the process goes away before it is committed.
    const flaky = new FeeRunsService(c.t.db, breaking(2), { batchPayers: 2 });
    await expect(work(x, runId, flaky)).rejects.toThrow("the process went away");
    expect(await get(x, runId)).toMatchObject({ status: "confirming", progress: 2 });
    expect(await credits()).toBe(4 * 25_000);
    // The last attempt breaks too: the run has failed, and can go on.
    const again = new FeeRunsService(c.t.db, breaking(1), { batchPayers: 2 });
    await expect(work(x, runId, again, true)).rejects.toThrow("the process went away");
    expect(await get(x, runId)).toMatchObject({
      status: "failed",
      errorCode: "fee_run_error",
      progress: 2,
      resumable: true,
    });
    // It cannot be thrown away: two families have their invoices.
    expect(detailOf(await c.api(x.treasurer.id, "DELETE", `${x.url}/invoice-runs/${runId}`))).toBe(
      "fee_run_state",
    );
    json(await confirm(x, runId), 202);
    // Two jobs at the same time.
    await Promise.all([work(x, runId), work(x, runId)]);
    expect(await get(x, runId)).toMatchObject({
      status: "confirmed",
      invoiceCount: 6,
      progress: 6,
    });
    const { rows } = await c.t.query<{ payers: number; invoices: number; paid: number }>(
      "admin",
      `SELECT count(DISTINCT payer_person_id)::int AS payers, count(*)::int AS invoices,
         sum(paid_minor)::int AS paid FROM fee_invoices WHERE run_id = $1`,
      [runId],
    );
    expect(rows[0]).toEqual({ payers: 6, invoices: 6, paid: 6 * 25_000 });
    expect(await credits()).toBe(0);
    const spent = await c.t.query<{ sum: number }>(
      "admin",
      `SELECT sum(amount_minor)::int AS sum FROM fee_invoice_payments
       WHERE club_id = $1 AND source = 'credit' AND amount_minor > 0`,
      [x.club.id],
    );
    expect(spent.rows[0]!.sum).toBe(6 * 25_000);
    // Numbers without gaps, and the claims once in the books.
    const numbers = await c.t.query<{ number: number }>(
      "admin",
      "SELECT number::int FROM fee_invoices WHERE club_id = $1 ORDER BY number",
      [x.club.id],
    );
    expect(numbers.rows.map((r) => r.number)).toEqual(numbers.rows.map((_, i) => i + 1));
    expect(await claimsOf(x)).toBe(6 * 10_000 + 6 * 40_000);
  });

  it("sends only what was shown: a change since the preview is shown again", async () => {
    const x = await moneyClub(c);
    await families(x, 1);
    const { runId } = await previewed(x);
    await families(x, 1);
    json(await confirm(x, runId), 202);
    await work(x, runId);
    expect(await get(x, runId)).toMatchObject({
      status: "previewed",
      errorCode: "fee_run_changed",
      invoiceCount: 3,
    });
    expect(await invoices(x)).toEqual([]);
    json(await confirm(x, runId), 202);
    await work(x, runId);
    expect(await get(x, runId)).toMatchObject({
      status: "confirmed",
      errorCode: null,
      progress: 3,
    });
  });

  it("two runs of the same fee sent at once invoice everyone once", async () => {
    const x = await moneyClub(c);
    await families(x, 4);
    const planId = await plan(x, "Avgift", 30_000);
    const runs = [await create(x, planId, "Ett"), await create(x, planId, "Två")];
    for (const r of runs) await work(x, r.id);
    for (const r of runs) json(await confirm(x, r.id), 202);
    await Promise.all(runs.map((r) => work(x, r.id)));
    const states = await Promise.all(runs.map((r) => get(x, r.id)));
    // The later one sends the rest, or is shown again when all of it was invoiced first.
    expect(states.some((s) => s.status === "confirmed")).toBe(true);
    const sent = await invoices(x);
    expect(sent).toHaveLength(5);
    expect(states.reduce((n, s) => n + (s.status === "confirmed" ? s.invoiceCount : 0), 0)).toBe(5);
    expect(await claimsOf(x)).toBe(150_000);
  });

  it("is thrown away before it is sent, and at most ten wait", async () => {
    const x = await moneyClub(c, { books: null });
    const planId = await plan(x, "Avgift", 30_000);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push((await create(x, planId, `Körning ${i}`)).id);
    const refused = await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/previews`, {
      body: { name: "En till", planIds: [planId], onDate: `${THIS_YEAR}-03-01` },
    });
    expect(detailOf(refused)).toBe("fee_runs_open");
    await work(x, ids[0]!);
    for (const id of ids.slice(0, 2)) {
      expect(
        (await c.api(x.treasurer.id, "DELETE", `${x.url}/invoice-runs/${id}`)).statusCode,
      ).toBe(204);
    }
    // The job of a run that is gone does nothing.
    await work(x, ids[1]!);
    expect((await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${ids[1]}`)).statusCode).toBe(
      404,
    );
    const open = json<{ items: FeeInvoiceRun[] }>(
      await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs?state=open`),
    );
    expect(open.items).toHaveLength(8);
    const sent = json<{ items: FeeInvoiceRun[] }>(
      await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs`),
    );
    expect(sent.items).toEqual([]);
  });

  it("is the treasurer's own club's only", async () => {
    const x = await moneyClub(c, { books: null });
    const { runId } = await previewed(x);
    const other = await buildClub(c.s);
    await subscribeToFeatures(c.t, [other.id], ["finance", "member_fees"]);
    for (const [method, path] of [
      ["GET", ""],
      ["GET", "/drafts"],
      ["POST", "/confirmation"],
      ["DELETE", ""],
    ] as const) {
      const as = async (id: string) =>
        (
          await c.api(id, method, `${x.url}/invoice-runs/${runId}${path}`, {
            ...(method === "POST" ? { body: {} } : {}),
          })
        ).statusCode;
      expect(await as(other.manager.id), `${method} ${path}`).toBe(404);
      expect(await as(x.coach.id), `${method} ${path}`).toBe(403);
    }
  });
});

describe("the export", () => {
  it("lists invoices and payments without names, neutralised and audited", async () => {
    const x = await moneyClub(c);
    const planId = await plan(x, "=HYPERLINK(evil)", 30_000);
    const run = await create(x, planId);
    await work(x, run.id);
    json(await confirm(x, run.id), 202);
    await work(x, run.id);
    const [invoice] = await invoices(x);
    json(
      await c.api(x.treasurer.id, "POST", `${x.url}/fee-invoices/${invoice!.id}/payments`, {
        body: { amountMinor: 10_000, paidOn: today() },
      }),
      201,
    );
    const url = (kind: string) =>
      `${x.url}/fees/export?kind=${kind}&from=${THIS_YEAR}-01-01&to=${THIS_YEAR}-12-31`;
    const file = await c.api(x.treasurer.id, "GET", url("invoices"));
    expect(file.statusCode, file.body).toBe(200);
    expect(file.body).toContain("'=HYPERLINK(evil)");
    expect(file.body).toContain("300.00");
    const payments = await c.api(x.treasurer.id, "GET", url("payments"));
    expect(payments.body).toContain("100.00");
    const { rows } = await c.t.query<{ given_name: string; family_name: string }>(
      "admin",
      "SELECT given_name, family_name FROM people WHERE id = ANY ($1)",
      [[x.parent.id, x.child.id]],
    );
    for (const r of rows) {
      expect(file.body + payments.body).not.toContain(r.given_name);
      expect(file.body + payments.body).not.toContain(r.family_name);
    }
    expect((await clubAuditOf(c.t, x.club.id)).filter((a) => a === "fee.exported")).toHaveLength(2);
    expect((await c.api(x.coach.id, "GET", url("invoices"))).statusCode).toBe(403);
    const long = `${x.url}/fees/export?kind=invoices&from=${THIS_YEAR - 3}-01-01&to=${THIS_YEAR}-12-31`;
    expect((await c.api(x.treasurer.id, "GET", long)).statusCode).toBe(400);
  });
});
