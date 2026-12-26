// SPDX-License-Identifier: AGPL-3.0-only
// A club with money for integration tests (P3.9): a team with a leader who
// keeps its cash desk, a coach, a parent with a child in the team, two
// treasurers (one pays the other's claims), the fake payment provider, the
// club's bank giro and books, and what its vouchers add up to per account.

import type { TestDatabase } from "@laganda/db/testing";
import { expect } from "vitest";

import { subscribeToFeatures } from "./billing.ts";
import { actor, buildClub, buildPerson, type BuiltClub, type BuiltPerson } from "./builders.ts";
import type { ApiResponse, Method } from "./concurrency.ts";
import type { CoreServices } from "./services.ts";

export interface MoneyTest {
  t: TestDatabase;
  s: CoreServices;
  api(
    personId: string | null,
    method: Method,
    url: string,
    options?: { body?: unknown; mfa?: boolean },
  ): Promise<ApiResponse>;
}

export interface MoneyClub {
  club: BuiltClub;
  /** `/clubs/{id}` */
  url: string;
  groupId: string;
  keeper: BuiltPerson;
  coach: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  treasurer: BuiltPerson;
  other: BuiltPerson;
}

export const THIS_YEAR = new Date().getUTCFullYear();

export async function moneyClub(
  c: MoneyTest,
  options: { books?: "accrual" | "cash" | null } = {},
): Promise<MoneyClub> {
  const { s } = c;
  const club = await buildClub(s);
  await subscribeToFeatures(c.t, [club.id], ["finance", "payments", "accounting", "member_fees"]);
  const url = `/clubs/${club.id}`;
  const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn?: "team_manager" | "head_coach") => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    if (fn) await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return person;
  };
  const keeper = await join("team_manager");
  const coach = await join("head_coach");
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Elsa",
    familyName: parent.familyName,
    birthDate: `${THIS_YEAR - 9}-03-01`,
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group.id, child.id);
  const treasurer = await join();
  const other = await join();
  for (const p of [treasurer, other]) await s.roles.assignRole(club.ctx, p.id, "treasurer");
  const ok = (res: ApiResponse, status: number) => {
    expect(res.statusCode, res.body).toBe(status);
  };
  ok(
    await c.api(club.manager.id, "PUT", `${url}/plugins/dev.laganda.fake-payments`, {
      body: { enabled: true },
      mfa: true,
    }),
    204,
  );
  ok(
    await c.api(treasurer.id, "PUT", `${url}/fee-settings`, {
      mfa: true,
      body: {
        bankAccount: { kind: "bankgiro", number: "5050-1055" },
        reminderFeeMinor: null,
        terms: null,
      },
    }),
    200,
  );
  if (options.books !== null) {
    ok(
      await c.api(treasurer.id, "POST", `${url}/accounting/enable`, {
        mfa: true,
        body: {
          template: "se.sports_club",
          fiscalYear: {
            startsOn: `${THIS_YEAR}-01-01`,
            endsOn: `${THIS_YEAR}-12-31`,
            currency: "SEK",
            method: options.books ?? "accrual",
          },
        },
      }),
      201,
    );
  }
  return { club, url, groupId: group.id, keeper, coach, parent, child, treasurer, other };
}

/** Everything audited in a club, by action. */
export async function clubAuditOf(t: TestDatabase, clubId: string): Promise<string[]> {
  const { rows } = await t.query<{ action: string }>(
    "admin",
    "SELECT action FROM audit.events WHERE club_id = $1 ORDER BY created_at, id",
    [clubId],
  );
  return rows.map((r) => r.action);
}

/** What the vouchers of these sources add up to per account (debit positive). */
export async function accountsOf(
  t: TestDatabase,
  clubId: string,
  sources: readonly string[],
): Promise<Record<string, number>> {
  const { rows } = await t.query<{ number: string; sum: number }>(
    "admin",
    `SELECT a.number, sum(l.amount_minor)::int AS sum
       FROM accounting_voucher_lines l
       JOIN accounting_vouchers v ON v.id = l.voucher_id
       JOIN accounting_accounts a ON a.id = l.account_id
      WHERE v.club_id = $1 AND v.source = ANY ($2)
      GROUP BY a.number HAVING sum(l.amount_minor) <> 0 ORDER BY a.number`,
    [clubId, sources],
  );
  return Object.fromEntries(rows.map((r) => [r.number, r.sum]));
}

/** A project or a cost centre added to the club's books; its ID. */
export async function addObject(
  c: MoneyTest,
  x: MoneyClub,
  dimension: "project" | "cost_centre",
  code: string,
  name: string,
): Promise<string> {
  const res = await c.api(x.treasurer.id, "POST", `${x.url}/accounting/objects`, {
    body: { dimension, code, name },
    mfa: true,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}

/** The vouchers' lines of these sources as "account amount cost centre project" (names). */
export async function bookedOn(
  t: TestDatabase,
  clubId: string,
  sources: readonly string[],
): Promise<string[]> {
  const { rows } = await t.query<{ line: string }>(
    "admin",
    `SELECT concat_ws(' ', a.number, l.amount_minor, coalesce(o.name, '-'), coalesce(p.name, '-')) AS line
       FROM accounting_voucher_lines l
       JOIN accounting_vouchers v ON v.id = l.voucher_id
       JOIN accounting_accounts a ON a.id = l.account_id
       LEFT JOIN accounting_objects o ON o.id = l.cost_centre_id
       LEFT JOIN accounting_objects p ON p.id = l.project_id
      WHERE v.club_id = $1 AND v.source = ANY ($2)
      ORDER BY v.created_at, v.id, a.number, l.amount_minor`,
    [clubId, sources],
  );
  return rows.map((r) => r.line);
}

/** A purchase claim with an explanation instead of a receipt; its ID. */
export async function claimPurchase(
  c: MoneyTest,
  x: MoneyClub,
  personId: string,
  options: { amountMinor?: number; group?: boolean; projectId?: string } = {},
): Promise<string> {
  const claimable = await c.api(
    personId,
    "GET",
    `/me/expense-claims/claimable?clubId=${x.club.id}`,
  );
  expect(claimable.statusCode, claimable.body).toBe(200);
  const { categories } = claimable.json<{ categories: { id: string }[] }>();
  const res = await c.api(personId, "POST", "/me/expense-claims", {
    body: {
      kind: "purchase",
      clubId: x.club.id,
      ...(options.group === false ? {} : { groupId: x.groupId }),
      lines: [
        {
          spentOn: `${THIS_YEAR}-01-01`,
          description: "Bollar",
          amountMinor: options.amountMinor ?? 64_900,
          categoryId: categories[0]!.id,
        },
      ],
      explanation: "Kvittot försvann",
      ...(options.projectId ? { projectId: options.projectId } : {}),
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}

export async function approve(
  c: MoneyTest,
  x: MoneyClub,
  claimId: string,
  by: string,
  body: Record<string, unknown> = {},
): Promise<void> {
  const res = await c.api(by, "POST", `${x.url}/expense-claims/${claimId}/decision`, {
    body: { decision: "approve", ...body },
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
}

/** A bank giro number that passes the check: synthetic. */
export const BANKGIRO = "5050-1055";

export async function putAccount(
  c: MoneyTest,
  x: MoneyClub,
  personId: string,
  number = BANKGIRO,
  holder = "Bo Testsson",
): Promise<ApiResponse> {
  return c.api(personId, "PUT", `/me/payout-accounts/${x.club.id}`, {
    body: { kind: "bankgiro", number, holder },
    mfa: true,
  });
}

/** Pays a request with the fake provider. */
export async function payRequest(
  c: MoneyTest,
  x: MoneyClub,
  personId: string,
  requestId: string,
): Promise<string> {
  const paymentId = await startPayment(c, x, personId, requestId);
  const done = await c.api(personId, "POST", `${x.url}/payments/${paymentId}/refresh`, {
    body: {},
  });
  expect(done.statusCode, done.body).toBe(200);
  return paymentId;
}

export async function startPayment(
  c: MoneyTest,
  x: MoneyClub,
  personId: string,
  requestId: string,
): Promise<string> {
  const started = await c.api(personId, "POST", `${x.url}/payment-requests/${requestId}/payments`, {
    body: { method: "fake" },
  });
  expect(started.statusCode, started.body).toBe(201);
  return started.json<{ payment: { id: string } }>().payment.id;
}

/** A season around today in which duties can be bought out for `priceMinor`; its ID. */
export async function buyoutSeason(
  c: MoneyTest,
  x: MoneyClub,
  terms: { priceMinor: number; toCashDesk?: boolean; shares?: number },
): Promise<string> {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const season = await c.s.groups.createSeason(x.club.ctx, {
    name: "Säsong",
    startsOn: day(-30),
    endsOn: day(300),
  });
  const quota = await c.api(x.coach.id, "PUT", `${x.url}/groups/${x.groupId}/duty-quotas`, {
    body: {
      seasonId: season.id,
      shiftsPerPlayer: terms.shares ?? 3,
      buyoutPriceMinor: terms.priceMinor,
      buyoutUntilDays: 7,
      buyoutToCashDesk: terms.toCashDesk ?? false,
    },
  });
  expect(quota.statusCode, quota.body).toBeLessThan(300);
  return season.id;
}
