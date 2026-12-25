// SPDX-License-Identifier: AGPL-3.0-only
// Demo team cash desks (P3.8; docs/seed-data.md), through the cash desks
// service as the treasurers and keepers would use them:
// - SVK F2017: Sara (treasurer) created it, kept in an own bank account
//   (1931, a sub-account of 1930) with 4 200 kr from the start of the
//   season, shared with the families; Sara keeps it, Erik (head coach) and
//   Johan (a club role "Läser lagkassan") read it. The cup prize of
//   Vårcupen (1 500 kr), the cup fee (2 400 kr, with a receipt photo), the
//   end-of-term dinner (1 100 kr, explained instead of a receipt) and the
//   kiosk takings (1 850 kr). The contribution "Cup i Göteborg" (300 kr):
//   Anna paid for Elsa and Sara for Alva (fake provider), Maja's share
//   (Erik pays) is open and overdue, and one share was cancelled with a
//   reason. The two paid shares (600 kr) are held in the club's account.
//   Entries are posted in series K with F2017's cost centre (SVK keeps its
//   books here); the contributions in series B.
// - IKN P2012: Peter (treasurer) created it in the club's account; Ahmed
//   keeps it (a club role "Kassaansvarig"), with two deposits and a cost
//   last month, reconciled by Peter through the end of last month.
// - FIL J2014: Kari keeps it as a till, in NOK, with one deposit.
// After the fees step (the fee payers) and the payments step (the fake
// provider in SVK).

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@laganda/db";

import { CashDesksService } from "../../modules/cash-desks/index.ts";
import { FeesService } from "../../modules/fees/index.ts";
import { demoDataDir } from "../demodata.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";
import { demoPayments } from "./payments.ts";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A receipt photo in a desk's receipt folder, as scanned and clean (the seed runs no worker). */
export async function receiptFile(
  env: SeedEnvironment,
  ctx: TenantContext,
  folderId: string,
  name: string,
  data: Buffer,
): Promise<string> {
  const clubId = ctx.clubId;
  const personId = ctx.actorKind === "person" ? ctx.personId : null;
  return env.db.withTenant(ctx, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.documents (club_id, folder_id, group_id, name, created_by_person_id)
      VALUES (${clubId}, ${folderId}, NULL, ${name}, ${personId}) RETURNING id`);
    const documentId = rows[0]!.id;
    const { rows: version } = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.document_versions (club_id, document_id, group_id, number, object_key,
        file_name, size, content_type, status, uploaded_by_person_id, uploaded_at, scanned_at)
      VALUES (${clubId}, ${documentId}, NULL, 1, 'pending/' || ${documentId}::text || '/1',
        ${name}, ${data.length}, 'image/jpeg', 'clean', ${personId}, now(), now())
      RETURNING id`);
    const versionId = version[0]!.id;
    const key = `documents/${clubId}/${documentId}/${versionId}`;
    await tx.execute(sql`
      UPDATE public.document_versions SET object_key = ${key} WHERE id = ${versionId}::uuid`);
    await tx.execute(sql`
      UPDATE public.documents SET current_version_id = ${versionId}, published_at = now()
      WHERE id = ${documentId}::uuid`);
    if (env.storage) await env.storage.putObject(key, data, "image/jpeg");
    return documentId;
  });
}

export const cashDesksDemoStep: DemoStep = {
  name: "cash-desks",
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
      requestId: "seed:cash-desks",
    });
    const payments = demoPayments(env);
    const fees = new FeesService(env.db, { accounting: s.accounting, payments });
    fees.registerWithPayments();
    const desks = new CashDesksService(env.db, {
      accounting: s.accounting,
      payments,
      documents: s.documents,
      fees,
    });
    desks.registerWithPayments();

    const now = env.clock.now.getTime();
    const today = iso(now);
    const year = new Date(now).getUTCFullYear();
    const autumn = today.slice(5, 7) >= "08";
    const seasonStart = `${autumn ? year : year - 1}-08-01`;
    /** n days ago, never before the season started. */
    const ago = (n: number) => {
      const day = iso(now - n * DAY);
      return day < seasonStart ? seasonStart : day;
    };
    const categoryOf = async (ctx: TenantContext, key: string) => {
      const found = (await desks.categories(ctx)).find((c) => c.packKey === key);
      if (!found) throw new Error(`cash desks seed: no category ${key}`);
      return found.id;
    };

    // --- SVK F2017 ------------------------------------------------------------------------
    const sara = as("sara", "svk");
    const f2017 = id("svk-f2017");
    // Johan (assistant coach) reads the desk through a club role; before the
    // desk, so its receipt folder's audience includes the role.
    const readers = await s.clubRoles.createRole(sara, {
      scope: "group",
      names: { sv: "Läser lagkassan", en: "Reads the cash desk", nb: "Leser lagkassen" },
      permissions: ["group.cash_desk.read"],
    });
    await s.memberships.addGroupMember(sara, f2017, id("johan"), "member", {
      role: { id: readers.id, participates: false },
    });
    await s.accounting.createAccount(sara, {
      number: "1931",
      name: "Bankkonto lagkassa F2017",
      kind: "asset",
    });
    const svkDesk = await desks.createDesk(sara, {
      groupId: f2017,
      holding: "own_account",
      assetAccountNumber: "1931",
      openingBalanceMinor: 420_000,
      openingDate: seasonStart,
      sharesSummary: true,
    });
    const record = (
      ctx: TenantContext,
      deskId: string,
      entry: Parameters<CashDesksService["recordEntry"]>[2],
    ) => desks.recordEntry(ctx, deskId, entry);
    await record(sara, svkDesk.id, {
      kind: "deposit",
      date: ago(40),
      amountMinor: 150_000,
      categoryId: await categoryOf(sara, "income.cups"),
      text: "Prispengar, andra plats i Vårcupen",
      payee: "Vårcupen i Strandvik",
    });
    const receipt = await receiptFile(
      env,
      sara,
      svkDesk.receiptFolderId!,
      "Kvitto Vårcupen.jpg",
      readFileSync(join(demoDataDir(), "receipts", "cup-fee.jpg")),
    );
    await record(sara, svkDesk.id, {
      kind: "cost",
      date: ago(38),
      amountMinor: 240_000,
      categoryId: await categoryOf(sara, "cost.cups"),
      text: "Anmälningsavgift Vårcupen",
      payee: "Vårcupen i Strandvik",
      receiptDocumentIds: [receipt],
    });
    await record(sara, svkDesk.id, {
      kind: "cost",
      date: ago(20),
      amountMinor: 110_000,
      categoryId: await categoryOf(sara, "cost.activities"),
      text: "Avslutningsmiddag för terminen",
      payee: "Pizzeria Hamnen",
      explanation:
        "Middag för spelarna och ledarna efter terminens sista träning. Kvittot kom bort; beloppet stämmer med kortbetalningen.",
    });
    await record(sara, svkDesk.id, {
      kind: "deposit",
      date: ago(6),
      amountMinor: 185_000,
      categoryId: await categoryOf(sara, "income.sales"),
      text: "Kioskförsäljning på lördagens seriematch",
    });

    // The contribution: Erik pays Maja's share; a generated player's family
    // (recorded by the club) has its share cancelled.
    await fees.setPayer(as("erik", "svk"), id("maja"), id("erik"));
    const player = core.generated.get("svk-f2017")?.[0];
    if (!player) throw new Error("cash desks seed: no generated F2017 player");
    const parent = env.generator.person("SE");
    // Anna (registrar) recorded the parent from the paper form.
    await s.guardianships.recordGuardian(
      as("anna", "svk"),
      {
        wardPersonId: player,
        guardian: { person: { givenName: parent.givenName, familyName: parent.familyName } },
        kind: "parent",
      },
      { id: parent.id },
    );
    const cup = await desks.contribute(sara, svkDesk.id, {
      title: "Cup i Göteborg",
      description: "Resa och boende för cupen i Göteborg.",
      amountMinor: 30_000,
      dueDate: ago(3),
      confirm: true,
    });
    if (!cup.contributionId) throw new Error("cash desks seed: the contribution was not made");
    const { shares } = await desks.contribution(sara, svkDesk.id, cup.contributionId);
    const shareOf = (personId: string) => {
      const found = shares.find((x) => x.personId === personId);
      if (!found) throw new Error("cash desks seed: no share");
      return found;
    };
    for (const [payer, child] of [
      ["anna", "elsa"],
      ["sara", "alva"],
    ] as const) {
      const ctx = as(payer, "svk");
      const started = await payments.start(ctx, shareOf(id(child)).paymentRequestId, {
        method: "fake",
      });
      await payments.refreshForPayer(ctx, started.payment!.id);
    }
    await desks.cancel(sara, svkDesk.id, cup.contributionId, {
      shareId: shareOf(player).id,
      reason: "Följer inte med på cupen",
    });

    // --- IKN P2012 ------------------------------------------------------------------------
    const peter = as("peter", "ikn");
    const goran = as("goran", "ikn");
    const p2012 = id("ikn-p2012");
    const keepers = await s.clubRoles.createRole(goran, {
      scope: "group",
      names: { sv: "Kassaansvarig", en: "Cash desk keeper", nb: "Kasseansvarlig" },
      permissions: ["group.cash_desk.manage", "group.cash_desk.read"],
    });
    await s.memberships.addGroupMember(goran, p2012, id("ahmed"), "member", {
      role: { id: keepers.id, participates: false },
    });
    const iknDesk = await desks.createDesk(peter, { groupId: p2012, holding: "club_account" });
    const ahmed = as("ahmed", "ikn");
    const first = new Date(now);
    const lastMonthEnd = iso(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 0));
    const lastMonth = (day: number) => `${lastMonthEnd.slice(0, 8)}${String(day).padStart(2, "0")}`;
    await record(ahmed, iknDesk.id, {
      kind: "deposit",
      date: lastMonth(5),
      amountMinor: 240_000,
      categoryId: await categoryOf(ahmed, "income.sales"),
      text: "Lottförsäljning",
    });
    await record(ahmed, iknDesk.id, {
      kind: "deposit",
      date: lastMonth(12),
      amountMinor: 300_000,
      categoryId: await categoryOf(ahmed, "income.sponsors"),
      text: "Sponsring till nya matchställ",
      payee: "Norrbacka Bygg AB",
    });
    await record(ahmed, iknDesk.id, {
      kind: "cost",
      date: lastMonth(20),
      amountMinor: 90_000,
      categoryId: await categoryOf(ahmed, "cost.referees"),
      text: "Domararvoden, hemmamatcher",
      explanation: "Domarna fick kontant betalt vid matcherna mot kvittens på domarlistan.",
    });
    await desks.reconcile(peter, iknDesk.id, {
      throughDate: lastMonthEnd,
      statementMinor: 450_000,
      note: "Stämmer mot föreningens kontoutdrag.",
    });

    // --- FIL J2014 ------------------------------------------------------------------------
    const kari = as("kari", "fil");
    const filDesk = await desks.createDesk(kari, { groupId: id("fil-j2014"), holding: "cash" });
    await record(kari, filDesk.id, {
      kind: "deposit",
      date: ago(9),
      amountMinor: 120_000,
      categoryId: await categoryOf(kari, "income.sales"),
      text: "Kioskinntekter fra hjemmekampen",
    });
  },
};
