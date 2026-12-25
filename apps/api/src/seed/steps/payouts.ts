// SPDX-License-Identifier: AGPL-3.0-only
// Demo claims paid out and duties bought out (P3.9;
// docs/seed-data.md), through the services as the people would do it:
// - IKN (no bookkeeping, no payments): Anna has an account for payouts and
//   her approved mileage claim waits: Peter pays it by hand. Ahmed offers
//   P2012's shifts for 300 kr and has marked one generated player's shift
//   bought out in cash.
// - SVK (books, the fake payment provider): Erik's claim for F2017's balls
//   (649 kr, with a receipt) charged to the team's cash desk, and Johan's
//   for the club (180 kr, explained), both approved by Sara and in her
//   batch UB-1: the payment file is made, the bank has not paid. F2017 has
//   two shifts per player this season, 250 kr to buy one out: Anna bought
//   out one of Elsa's (paid, receipt), Erik's for Maja is not paid.
// - FIL (books in NOK): Lars's claim for J2014's cones (349 kr), approved
//   and paid by Kari's batch.
// After the cash desks, the fees and the duties. All numbers are made up.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@laganda/db";

import { CashDesksService } from "../../modules/cash-desks/index.ts";
import { DutyBuyoutsService } from "../../modules/duty-buyouts/index.ts";
import { ExpensesService, PayoutsService } from "../../modules/expenses/index.ts";
import { FeesService } from "../../modules/fees/index.ts";
import { PluginRegistry, PluginsService } from "../../modules/plugins/index.ts";
import { bundledPlugins } from "../../plugins.ts";
import { demoDataDir } from "../demodata.ts";
import type { DemoStep } from "../environment.ts";
import { receiptFile } from "./cash-desks.ts";
import { demoPayments } from "./payments.ts";

const DAY = 86_400_000;

export const payoutsDemoStep: DemoStep = {
  name: "payouts",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:payouts",
    });
    const { accounting, clubs, documents, duties } = s;
    const payments = demoPayments(env);
    const fees = new FeesService(env.db, { accounting, payments });
    fees.registerWithPayments();
    const cashDesks = new CashDesksService(env.db, { accounting, payments, documents, fees });
    const expenses = new ExpensesService(env.db, {
      carpools: s.carpools,
      clubs,
      entitlements: { has: () => Promise.resolve(true) },
      cashDesks,
      documents,
      accounting,
    });
    const registry = new PluginRegistry(bundledPlugins(false));
    const payouts = new PayoutsService(env.db, {
      accounting,
      cashDesks,
      clubs,
      fees,
      people: s.people,
      plugins: new PluginsService(env.db, { registry, clubs, encryption: s.encryption }),
      registry,
      encryption: s.encryption,
    });
    const buyouts = new DutyBuyoutsService(env.db, {
      accounting,
      cashDesks,
      clubs,
      duties,
      fees,
      payments,
    });
    buyouts.registerWithPayments();

    const now = env.clock.now.getTime();
    /** n days ago in UTC: never today, whose date depends on the time zone. */
    const ago = (n: number) => new Date(now - n * DAY).toISOString().slice(0, 10);
    const categoryOf = async (ctx: TenantContext, key: string) => {
      const found = (await cashDesks.categories(ctx)).find((c) => c.packKey === key);
      if (!found) throw new Error(`payouts seed: no category ${key}`);
      return found.id;
    };
    const wholeClub = { club: true as const, groupIds: [], ownedGroupIds: [] };
    const seasonOf = async (ctx: TenantContext) => {
      const rows = await env.db.withTenant(ctx, (tx) =>
        tx.execute<{ id: string }>(sql`
          SELECT id FROM public.seasons
          WHERE club_id = app.current_club_id() AND starts_on <= ${ago(0)}::date
            AND ends_on >= ${ago(0)}::date
          ORDER BY starts_on DESC LIMIT 1`),
      );
      const season = rows.rows[0]?.id;
      if (!season) throw new Error("payouts seed: no season");
      return season;
    };

    // --- IKN ------------------------------------------------------------------------------
    await payouts.putAccount(as("anna", "ikn"), {
      kind: "se_account",
      number: "9150-1200048",
      holder: "Anna Lindqvist",
    });
    const ahmed = as("ahmed", "ikn");
    const iknSeason = await seasonOf(ahmed);
    await duties.putQuota(ahmed, id("ikn-p2012"), {
      seasonId: iknSeason,
      shiftsPerPlayer: 2,
      buyoutPriceMinor: 30_000,
    });
    const iknPlayer = core.generated.get("ikn-p2012")?.[0];
    if (!iknPlayer) throw new Error("payouts seed: no generated P2012 player");
    await buyouts.mark(ahmed, id("ikn-p2012"), {
      seasonId: iknSeason,
      countsForPersonId: iknPlayer,
      shares: 1,
      amountMinor: 30_000,
      paidOn: ago(4),
      received: "cash",
    });

    // --- SVK ------------------------------------------------------------------------------
    const sara = as("sara", "svk");
    const erik = as("erik", "svk");
    const johan = as("johan", "svk");
    const f2017 = id("svk-f2017");
    await payouts.putAccount(erik, {
      kind: "se_account",
      number: "9150-2300038",
      holder: "Erik Johansson",
    });
    await payouts.putAccount(johan, {
      kind: "se_account",
      number: "9150-3400036",
      holder: "Johan Nilsson",
    });
    // The claims' receipt folder, as the first upload makes it (the seed may run without storage).
    const folderId = await env.db.withTenant(sara, async (tx) => {
      const { rows: roles } = await tx.execute<{ id: string }>(sql`
        SELECT DISTINCT r.id FROM public.roles r
        JOIN public.role_permissions p ON p.club_id = r.club_id AND p.role_id = r.id
        WHERE r.club_id = app.current_club_id() AND r.archived_at IS NULL AND r.scope = 'club'
          AND p.permission IN ('club.expenses.attest', 'club.expenses.pay', 'club.accounting.read')
        ORDER BY r.id`);
      const folder = await documents.createReceiptFolderInTx(tx, sara.clubId, {
        name: "Utlägg – kvitton",
        audience: roles.map((r) => ({ kind: "club_role" as const, roleId: r.id })),
        by: null,
      });
      await tx.execute(sql`
        INSERT INTO public.expense_settings (club_id, receipt_folder_id)
        VALUES (${sara.clubId}::uuid, ${folder}::uuid)`);
      return folder;
    });
    const receipt = await receiptFile(
      env,
      erik,
      folderId,
      "Kvitto bollar.jpg",
      readFileSync(join(demoDataDir(), "receipts", "balls.jpg")),
    );
    const balls = await expenses.createClaim(erik, {
      kind: "purchase",
      clubId: id("svk"),
      groupId: f2017,
      lines: [
        {
          spentOn: ago(12),
          description: "Tre volleybollar till träningen",
          amountMinor: 64_900,
          categoryId: await categoryOf(erik, "cost.material"),
        },
      ],
      receiptDocumentIds: [receipt],
    });
    const coffee = await expenses.createClaim(johan, {
      kind: "purchase",
      clubId: id("svk"),
      groupId: null,
      lines: [
        {
          spentOn: ago(11),
          description: "Kaffe till årsmötet",
          amountMinor: 18_000,
          categoryId: await categoryOf(johan, "cost.activities"),
        },
      ],
      explanation: "Föreningens fikakassa hos bageriet lämnar inga kvitton.",
    });
    await expenses.decide(sara, wholeClub, balls.id, {
      decision: "approve",
      chargeCashDesk: true,
    });
    await expenses.decide(sara, wholeClub, coffee.id, { decision: "approve" });
    const { batch } = await payouts.createBatch(sara, {
      method: "bank_file",
      claimIds: [balls.id, coffee.id],
      confirm: true,
    });
    if (!batch) throw new Error("payouts seed: UB-1 was not made");
    await payouts.file(sara, batch.id);

    const svkSeason = await seasonOf(erik);
    await duties.putQuota(erik, f2017, {
      seasonId: svkSeason,
      shiftsPerPlayer: 2,
      buyoutPriceMinor: 25_000,
    });
    const anna = as("anna", "svk");
    const buyOut = (ctx: TenantContext, child: string) =>
      buyouts.buyOut(ctx, new Set([id(child)]), {
        groupId: f2017,
        seasonId: svkSeason,
        countsForPersonId: id(child),
        shares: 1,
        amountMinor: 25_000,
      });
    const elsas = await buyOut(anna, "elsa");
    const started = await payments.start(anna, elsas.paymentRequestId!, { method: "fake" });
    await payments.refreshForPayer(anna, started.payment!.id);
    await buyOut(erik, "maja");

    // --- FIL ------------------------------------------------------------------------------
    const kari = as("kari", "fil");
    const lars = as("lars", "fil");
    await payouts.putAccount(lars, {
      kind: "no_account",
      number: "8601.22.10037",
      holder: "Lars Haugen",
    });
    const cones = await expenses.createClaim(lars, {
      kind: "purchase",
      clubId: id("fil"),
      groupId: id("fil-j2014"),
      lines: [
        {
          spentOn: ago(14),
          description: "Kjegler til treningen",
          amountMinor: 34_900,
          categoryId: await categoryOf(lars, "cost.material"),
        },
      ],
      explanation: "Kvitteringen ble borte. Beløpet stemmer med kortbetalingen.",
    });
    await expenses.decide(kari, wholeClub, cones.id, { decision: "approve" });
    const filBatch = await payouts.createBatch(kari, {
      method: "bank_file",
      claimIds: [cones.id],
      confirm: true,
    });
    if (!filBatch.batch) throw new Error("payouts seed: FIL's batch was not made");
    await payouts.markPaid(kari, filBatch.batch.id, { paidOn: env.clock.day("now") });

    // The events are history, not news (as the other steps').
    await env.db.withSystem("seed:payouts", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'notifications' FROM outbox.events e WHERE e.status <> 'done'
        ON CONFLICT DO NOTHING`),
    );
  },
};
