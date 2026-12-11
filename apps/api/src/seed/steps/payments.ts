// SPDX-License-Identifier: AGPL-3.0-only
// Demo payments (P3.6, ADR 0064; docs/seed-data.md), through the payments
// service as the members would have paid: Anna enabled the fake payment
// provider for SVK (Swish stays off: the club has no certificate), Erik set
// Höstcupen's price to 150 kr, so every confirmed place got a request.
// Sara paid for Alva (a receipt, booked on series B since SVK keeps its
// books here), Erik's request for Maja is open, and one generated player's
// payment was declined (the fake provider declines numbers ending in 13).
// FIL takes no payments. After the bookkeeping step, so the payment is
// posted.

import { audit, sql, type TenantContext } from "@clubadmin/db";

import { PaymentsService } from "../../modules/payments/index.ts";
import { PluginRegistry, PluginsService } from "../../modules/plugins/index.ts";
import { bundledPlugins } from "../../plugins.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";

const FAKE = "dev.clubadmin.fake-payments";

/** The payments service as the API builds it, with the bundled plugins (also for the fees step). */
export function demoPayments(env: SeedEnvironment): PaymentsService {
  const s = env.services;
  const registry = new PluginRegistry(bundledPlugins(false));
  const plugins = new PluginsService(env.db, {
    registry,
    clubs: s.clubs,
    encryption: s.encryption,
  });
  return new PaymentsService(env.db, {
    plugins,
    registry,
    accounting: s.accounting,
    publicApiUrl: "https://api.clubadmin.localhost",
  });
}

export const paymentsDemoStep: DemoStep = {
  name: "payments",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const svk = id("svk");
    const as = (personId: string): TenantContext => ({
      actorKind: "person",
      personId,
      clubId: svk,
      requestId: "seed:payments",
    });

    await env.db.withTenant({ ...as(id("anna")), seedTime: env.clock.at("-7d") }, async (tx) => {
      await tx.execute(sql`
        INSERT INTO public.club_plugins (club_id, plugin_id, enabled)
        VALUES (${svk}, ${FAKE}, true)`);
      await audit.record(tx, {
        action: "plugin.enabled",
        resourceType: "club",
        resourceId: svk,
        changedFields: [FAKE],
      });
    });

    const payments = demoPayments(env);
    // Confirmed places with a fee get their requests, here and in later steps.
    s.events.setFeeHandler(payments.eventFees());

    const cup = await env.db.withTenant(as(id("erik")), async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        SELECT id FROM public.events
        WHERE club_id = ${svk} AND title = 'Höstcupen i Strandviken'`);
      return rows.rows[0]?.id;
    });
    if (!cup) throw new Error("payments seed: no Höstcupen");
    await s.events.updateEvent(as(id("erik")), cup, { priceMinor: 15_000, priceText: null });

    const requests = await env.db.withTenant(as(id("erik")), async (tx) => {
      const rows = await tx.execute<{ id: string; person_id: string }>(sql`
        SELECT id, person_id FROM public.payment_requests
        WHERE club_id = ${svk} AND event_id = ${cup} AND status = 'open'
        ORDER BY id`);
      return rows.rows;
    });
    const requestOf = (personId: string) => {
      const found = requests.find((r) => r.person_id === personId);
      if (!found) throw new Error("payments seed: no request for a confirmed place");
      return found.id;
    };

    // Sara pays for Alva: paid at the first status check, with a receipt.
    const sara = as(id("sara"));
    const alva = await payments.start(sara, requestOf(id("alva")), { method: "fake" });
    await payments.refreshForPayer(sara, alva.payment!.id);

    // A generated player tried with a number the fake provider declines.
    const player = requests
      .map((r) => r.person_id)
      .find((p) => (core.generated.get("svk-f2017") ?? []).includes(p));
    if (player) {
      const self = as(player);
      const tried = await payments.start(self, requestOf(player), {
        method: "fake",
        payerPhone: "070-123 45 13",
      });
      await payments.refreshForPayer(self, tried.payment!.id);
    }
  },
};
