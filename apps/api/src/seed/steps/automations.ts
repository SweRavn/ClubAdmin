// SPDX-License-Identifier: AGPL-3.0-only
// Demo automations (P3.18, ADR 0066; docs/seed-data.md), through the
// automations service and runner as the clubs would set them up:
// - the official applets are loaded (as the API does at start);
// - SVK (Sara) has "Välkommen till föreningen" installed with a short text
//   and the club's welcome folder ("Välkommen") attached; its run log shows
//   the latest joiners, each sent the letter;
// - IKN (Göran) has "Ny styrelseledamot" installed for Styrelsen, with the
//   registrar's role doing the task: Peter's addition to the board left a
//   task waiting for Karin and Peter a welcome with the code of conduct;
// - F2017 (Sara, who keeps its cash desk) has "Påminnelse om lagbidrag" for
//   the team alone, and IKN (Göran) "Påminnelse om bidragsansökan" for its
//   treasurer, two weeks before the last day for LOK-stöd (P3.10);
// - SVK's own applet "Påminnelse om medlemsavgift" is offered to the
//   catalogue and waits in the operator's review queue.
// The runs are added as the worker's automations handler adds them; the
// seed's earlier events are history, not news, so the handler skips them
// (their messages' events still reach the worker, which makes the notices).

import { sql, type TenantContext } from "@laganda/db";
import { type AppletManifest, uuidv7 } from "@laganda/shared";

import { AuthorizationCache, AuthorizationService } from "../../modules/authorization/index.ts";
import {
  appletsDir,
  AutomationsRunner,
  AutomationsService,
  clubHolds,
  groupScopeOf,
  loadOfficialApplets,
  readOfficialApplets,
} from "../../modules/automations/index.ts";
import type { ValkeyClient } from "../../platform/infra/valkey.ts";
import type { DemoStep } from "../environment.ts";
import { demoFile } from "./documents.ts";

const WELCOME_TEXT =
  "Välkommen till {club_name}, {person_givenName}!\n\n" +
  "Schemat, anmälningar och meddelanden från föreningen finns i appen. " +
  "I mappen Välkommen hittar du stadgarna och vår föräldrafolder.\n\n" +
  "Hör gärna av dig till kansliet om du undrar något.";

/** SVK's own applet: a reminder about the membership fee a week after joining. */
const FEE_REMINDER: AppletManifest = {
  schemaVersion: 1,
  key: "svk.fee-reminder",
  version: "1.0.0",
  name: {
    sv: "Påminnelse om medlemsavgift",
    en: "Membership fee reminder",
    nb: "Påminnelse om medlemskontingent",
  },
  description: {
    sv: "En vecka efter att någon gått med får hen en påminnelse om medlemsavgiften.",
    en: "A week after joining, the member is reminded about the membership fee.",
    nb: "En uke etter innmelding får medlemmet en påminnelse om kontingenten.",
  },
  trigger: { key: "member.joined" },
  parameters: [],
  conditions: [],
  steps: [
    { action: "wait", days: 7, at: "18:00" },
    {
      action: "message",
      to: "subject",
      title: {
        sv: "Medlemsavgiften i {club_name}",
        en: "The membership fee in {club_name}",
        nb: "Medlemskontingenten i {club_name}",
      },
      body: {
        sv: "Hej {person_givenName}! Glöm inte att betala medlemsavgiften. Fakturan finns under Avgifter och betalningar.",
        en: "Hi {person_givenName}! Remember to pay the membership fee. The invoice is under Fees and payments.",
        nb: "Hei {person_givenName}! Husk å betale kontingenten. Fakturaen finner du under Kontingent og betalinger.",
      },
    },
  ],
};

export const automationsDemoStep: DemoStep = {
  name: "automations",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`automations seed: no id for ${key}`);
      return value;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:automations",
    });
    const now = () => env.clock.now;
    // No Valkey in the seed: the cache loads from the database.
    const authorization = new AuthorizationService(
      env.db,
      new AuthorizationCache(null as unknown as ValkeyClient),
    );
    const automations = new AutomationsService(env.db, { now });
    const runner = new AutomationsRunner(env.db, {
      authorization,
      // Seed: every feature is entitled (the API checks the plan).
      entitlements: { has: () => Promise.resolve(true) },
      announcements: s.announcements,
      chat: s.chat,
      meetings: s.meetings,
      now,
    });
    const holds = async (ctx: TenantContext) => {
      const authz = await authorization.forPerson(
        (ctx.actorKind === "person" && ctx.personId) || "",
        "seed:automations",
      );
      return clubHolds(authz.actor, ctx.clubId);
    };

    const dir = appletsDir();
    if (!dir) throw new Error("automations seed: no applets directory");
    await loadOfficialApplets(env.db, readOfficialApplets(dir));

    // The seed's events so far are history: the automations handler skips them.
    await env.db.withSystem("seed:automations", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'automations' FROM outbox.events e WHERE e.status <> 'done'
        ON CONFLICT DO NOTHING`),
    );

    const latestVersion = async (ctx: TenantContext, key: string) => {
      const rows = await env.db.withTenant(ctx, (tx) =>
        tx.execute<{ id: string }>(sql`
          SELECT v.id FROM public.applet_versions v
          JOIN public.applets a ON a.id = v.applet_id
          WHERE a.key = ${key} ORDER BY v.created_at DESC LIMIT 1`),
      );
      const row = rows.rows[0];
      if (!row) throw new Error(`automations seed: no applet ${key}`);
      return row.id;
    };

    /** A run as the worker's handler adds it, then taken by the runner. */
    const run = async (
      ctx: TenantContext,
      installationId: string,
      occurrenceKey: string,
      personId: string,
      context: Record<string, string> = {},
    ) => {
      const runId = uuidv7();
      await env.db.withSystem("seed:automations", { clubId: ctx.clubId }, (tx) =>
        tx.execute(sql`
          INSERT INTO public.automation_runs (id, club_id, installation_id, occurrence_key,
            subject_type, subject_id, subject_person_id, context, next_step_at)
          VALUES (${runId}, ${ctx.clubId}, ${installationId}, ${occurrenceKey}, 'person',
            ${personId}, ${personId}, ${JSON.stringify(context)}::jsonb, ${now().toISOString()})`),
      );
      await runner.runOne(ctx.clubId, runId);
    };

    // --- SVK: the welcome letter ------------------------------------------------------
    const sara = as("sara", "svk");
    const welcome = await s.documents.createFolder(sara, { groupId: null }, { name: "Välkommen" });
    const statutes = await demoFile(env, sara, welcome, null, "Stadgar.pdf", [
      "Strandvikens Volleybollklubb - stadgar antagna vid arsmotet",
    ]);
    const leaflet = await demoFile(env, sara, welcome, null, "Föräldrafolder.pdf", [
      "Strandvikens Volleybollklubb - till dig som ar foralder",
    ]);
    const welcomeInstallation = await automations.install(sara, await holds(sara), {
      appletVersionId: await latestVersion(sara, "laganda.welcome-club"),
      parameters: { text: WELCOME_TEXT, documents: [statutes, leaflet], nextDay: false },
      enabled: true,
    });
    // The latest joiners (the run log shows them, newest first).
    const joiners = await env.db.withTenant(sara, (tx) =>
      tx.execute<{ id: string; person_id: string }>(sql`
        SELECT id, person_id FROM public.club_memberships
        WHERE club_id = ${sara.clubId} AND status = 'active'
        ORDER BY valid_from DESC, id DESC LIMIT 3`),
    );
    for (const m of joiners.rows.reverse()) {
      await run(sara, welcomeInstallation, `membership:${m.id}`, m.person_id);
    }

    // --- IKN: a new board member ------------------------------------------------------
    const goran = as("goran", "ikn");
    const board = id("ikn-styrelsen");
    const facts = await env.db.withTenant(goran, (tx) =>
      tx.execute<{ registrar: string; membership: string; conduct: string | null }>(sql`
        SELECT
          (SELECT id FROM public.roles WHERE club_id = ${goran.clubId} AND scope = 'club'
             AND template_key = 'registrar') AS registrar,
          (SELECT id FROM public.group_memberships WHERE group_id = ${board}
             AND person_id = ${id("peter")} ORDER BY created_at DESC LIMIT 1) AS membership,
          (SELECT id FROM public.documents WHERE club_id = ${goran.clubId}
             AND name = 'Uppförandekod.pdf' AND deleted_at IS NULL LIMIT 1) AS conduct`),
    );
    const f = facts.rows[0];
    if (!f?.registrar || !f.membership) throw new Error("automations seed: IKN's board facts");
    const boardInstallation = await automations.install(goran, await holds(goran), {
      appletVersionId: await latestVersion(goran, "laganda.new-board-member"),
      parameters: {
        board,
        registrar: f.registrar,
        documents: f.conduct ? [f.conduct] : [],
      },
      enabled: true,
    });
    await run(goran, boardInstallation, `group_membership:${f.membership}`, id("peter"), {
      groupId: board,
    });

    // --- F2017's contributions and IKN's grant (P3.10) --------------------------------
    const team = id("svk-f2017");
    const saraAuthz = await authorization.forPerson(id("sara"), "seed:automations");
    const [ref] = await authorization.groupRefs(saraAuthz, sara.clubId, [team]);
    await automations.install(
      sara,
      await holds(sara),
      {
        appletVersionId: await latestVersion(sara, "laganda.cash-desk-contribution-reminder"),
        parameters: { days: 7, before: true },
        enabled: true,
      },
      groupScopeOf(saraAuthz.actor, team, ref ?? null),
    );
    const treasurer = await env.db.withTenant(goran, (tx) =>
      tx.execute<{ id: string }>(sql`
        SELECT id FROM public.roles WHERE club_id = ${goran.clubId} AND scope = 'club'
          AND template_key = 'treasurer'`),
    );
    await automations.install(goran, await holds(goran), {
      appletVersionId: await latestVersion(goran, "laganda.grant-deadline-reminder"),
      parameters: { days: 14, applicant: treasurer.rows[0]!.id },
      enabled: true,
    });

    // --- SVK's own applet, offered to the catalogue -----------------------------------
    const own = await automations.createApplet(sara, await holds(sara), FEE_REMINDER);
    await automations.submit(sara, own);
  },
};
