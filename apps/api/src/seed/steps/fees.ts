// SPDX-License-Identifier: AGPL-3.0-only
// Demo member fees (P3.7; docs/seed-data.md), through the fees service as
// the treasurers would raise them:
// - SVK (Sara, cash method, bank giro, OCR references): membership fees for
//   the year (300 kr active, 150 kr supporting, 0 honorary), invoiced six
//   weeks ago, and F2017's training fee for this half year (1 200 kr, 20 %
//   off for a sibling), invoiced ten days ago. Anna paid her membership
//   fee with the fake provider; Elsa's training fee is invoiced to her and
//   open (Playwright pays it). Erik's membership invoice for
//   himself and Maja is overdue with one reminder. Johan's was credited and
//   issued again. Sara registered Mikael's bank giro payment by hand, 50 kr
//   too much, kept as a credit. The generated F2017 players have no guardian who pays: the run lists them.
//   Leaders see whether their players have paid.
// - FIL (Kari, accrual method, a Norwegian account, KID references): the
//   membership fee in NOK; Lars's invoice was paid by bank transfer.
// After the payments step: SVK takes payments with the fake provider.

import { sql, type TenantContext } from "@laganda/db";

import { FeesService } from "../../modules/fees/index.ts";
import type { DemoStep } from "../environment.ts";
import { demoPayments } from "./payments.ts";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const feesDemoStep: DemoStep = {
  name: "fees",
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
      requestId: "seed:fees",
    });
    const payments = demoPayments(env);
    const fees = new FeesService(env.db, { accounting: s.accounting, payments });
    fees.registerWithPayments();

    const now = env.clock.now.getTime();
    const year = new Date(now).getUTCFullYear();
    const autumn = new Date(now).getUTCMonth() >= 6;
    const today = iso(now);

    const invoiceOf = async (ctx: TenantContext, payer: string, runId: string) => {
      const rows = await env.db.withTenant(ctx, (tx) =>
        tx.execute<{ id: string; total_minor: string; payment_request_id: string | null }>(sql`
          SELECT id, total_minor::text AS total_minor, payment_request_id
          FROM public.fee_invoices
          WHERE run_id = ${runId} AND payer_person_id = ${id(payer)} AND kind = 'invoice'`),
      );
      const row = rows.rows[0];
      if (!row) throw new Error(`fees seed: no invoice for ${payer}`);
      return row;
    };

    // --- SVK ---------------------------------------------------------------------------
    const sara = as("sara", "svk");
    await fees.saveSettings(sara, {
      bankAccount: { kind: "bankgiro", number: "5050-1055" },
      reminderFeeMinor: null,
      terms: "Medlemsavgiften betalas senast på förfallodagen. Frågor: kassören.",
      leaderView: true,
    });
    const membershipFee = (
      name: string,
      type: "active" | "supporting" | "honorary",
      amount: number,
    ) =>
      fees.createPlan(sara, {
        name,
        kind: "membership",
        targets: { membershipTypes: [type], groupIds: [] },
        period: { kind: "calendar_year" },
        amountMinor: amount,
      });
    const active = await membershipFee(`Medlemsavgift ${year}`, "active", 30_000);
    const supporting = await membershipFee(`Stödmedlem ${year}`, "supporting", 15_000);
    const honorary = await membershipFee(`Hedersmedlem ${year}`, "honorary", 0);
    const half = autumn
      ? {
          name: `Träningsavgift F2017 HT ${year}`,
          startsOn: `${year}-07-01`,
          endsOn: `${year}-12-31`,
        }
      : {
          name: `Träningsavgift F2017 VT ${year}`,
          startsOn: `${year}-01-01`,
          endsOn: `${year}-06-30`,
        };
    const training = await fees.createPlan(sara, {
      name: half.name,
      kind: "training",
      targets: { membershipTypes: [], groupIds: [id("svk-f2017")] },
      period: { kind: "dates", startsOn: half.startsOn, endsOn: half.endsOn },
      amountMinor: 120_000,
      siblingDiscountPercent: 20,
    });

    // Elsa's fees go to Anna (both parents are full guardians).
    await fees.setPayer(as("anna", "svk"), id("elsa"), id("anna"));

    const membershipPlans = [active.id, supporting.id, honorary.id];
    const membershipRun = await fees.run(sara, {
      name: `Medlemsavgifter ${year}`,
      planIds: membershipPlans,
      onDate: today,
      issueDate: iso(now - 45 * DAY),
      confirm: true,
    });
    const trainingRun = await fees.run(sara, {
      name: half.name,
      planIds: [training.id],
      onDate: today,
      issueDate: iso(now - 10 * DAY),
      confirm: true,
    });
    if (!membershipRun.runId || !trainingRun.runId)
      throw new Error("fees seed: a run was not written");

    // Anna paid her membership fee with the fake provider (Swish in real life).
    const anna = as("anna", "svk");
    const annaInvoice = await invoiceOf(sara, "anna", membershipRun.runId);
    if (!annaInvoice.payment_request_id) throw new Error("fees seed: no payment request");
    const started = await payments.start(anna, annaInvoice.payment_request_id, { method: "fake" });
    await payments.refreshForPayer(anna, started.payment!.id);

    // Sara registered Mikael's bank giro payment (supporting member): 50 kr
    // too much, kept as a credit for his next invoice (P3.9).
    const mikaelInvoice = await invoiceOf(sara, "mikael", membershipRun.runId);
    await fees.registerPayment(sara, mikaelInvoice.id, {
      amountMinor: Number(mikaelInvoice.total_minor) + 5_000,
      paidOn: iso(now - 3 * DAY),
    });

    // Erik's invoice (himself and Maja) is overdue: one reminder.
    const erikInvoice = await invoiceOf(sara, "erik", membershipRun.runId);
    await fees.remind(sara, { invoiceIds: [erikInvoice.id], send: true });

    // Johan's invoice went out with the wrong date: credited and issued again.
    const johanInvoice = await invoiceOf(sara, "johan", membershipRun.runId);
    await fees.credit(sara, johanInvoice.id, { reason: "Fel fakturadatum" });
    await fees.run(sara, {
      name: `Medlemsavgifter ${year}, rättelse`,
      planIds: membershipPlans,
      onDate: today,
      confirm: true,
    });

    // --- FIL ---------------------------------------------------------------------------
    const kari = as("kari", "fil");
    await fees.saveSettings(kari, {
      bankAccount: { kind: "no_account", number: "8601.11.17947" },
      reminderFeeMinor: null,
      terms: null,
    });
    const kontingent = await fees.createPlan(kari, {
      name: `Medlemskontingent ${year}`,
      kind: "membership",
      targets: { membershipTypes: ["active"], groupIds: [] },
      period: { kind: "calendar_year" },
      amountMinor: 40_000,
    });
    const filRun = await fees.run(kari, {
      name: `Kontingent ${year}`,
      planIds: [kontingent.id],
      onDate: today,
      confirm: true,
    });
    if (!filRun.runId) throw new Error("fees seed: FIL's run was not written");
    const larsInvoice = await invoiceOf(kari, "lars", filRun.runId);
    await fees.registerPayment(kari, larsInvoice.id, {
      amountMinor: Number(larsInvoice.total_minor),
      paidOn: today,
    });
  },
};
