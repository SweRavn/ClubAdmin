// SPDX-License-Identifier: AGPL-3.0-only
// Demo sections and collections (P3.20, ADR 0069; docs/seed-data.md),
// through the groups, memberships, chat and cash desks services as the
// personas would use them:
// - SVK: Anna (club manager) creates "Volleybollsektionen" (Mats owns it)
//   and its subsection "Volleyboll ungdom", and moves Herr senior under the
//   section and F2017 and Minivolley under the subsection, so the teams'
//   cost centres get the sections' as parents. Mats (other leader) and Anna
//   are the section's two officials, its direct members. The section's
//   channel reaches every member of the teams below it, with a few
//   messages; Sara opens the section's own cash desk and moves 500 kr from
//   F2017's desk to it. The collection "Ungdomslag" by the rule "teams born
//   18 years ago or later" (F2017 today; a new youth team the day it is made).
// - IKN keeps its two sport sections without a collection; FIL, LBTK and
//   ESK stay flat (clubs without sections see no change).
// After the cash desks step (F2017's desk).

import { sql, type TenantContext } from "@clubadmin/db";

import type { ChatResource } from "../../modules/authorization/index.ts";
import { CashDesksService } from "../../modules/cash-desks/index.ts";
import { FeesService } from "../../modules/fees/index.ts";
import type { DemoStep } from "../environment.ts";
import { demoPayments } from "./payments.ts";

export const sectionsDemoStep: DemoStep = {
  name: "sections",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`sections seed: no id for ${key}`);
      return value;
    };
    const as = (persona: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id("svk"),
      requestId: "seed:sections",
    });
    const anna = as("anna");

    // The tree: the section, its subsection, and the teams moved in.
    const section = await s.groups.createGroup(anna, {
      name: "Volleybollsektionen",
      kind: "section",
      sport: "volleyball",
      // Leaders add the section's own members; people join its teams.
      admissionMode: "closed",
    });
    core.ids.set("svk-section", section.id);
    await s.groups.addOwner(anna, section.id, id("mats"), "club_manager");
    const youth = await s.groups.createGroup(as("mats"), {
      name: "Volleyboll ungdom",
      kind: "section",
      sport: "volleyball",
      admissionMode: "closed",
      parentGroupId: section.id,
    });
    core.ids.set("svk-section-youth", youth.id);
    await s.groups.moveGroup(anna, id("svk-herr"), { parentGroupId: section.id });
    await s.groups.moveGroup(anna, id("svk-f2017"), { parentGroupId: youth.id });
    await s.groups.moveGroup(anna, id("svk-minivolley"), { parentGroupId: youth.id });

    // The section's two officials, its direct members.
    await s.memberships.addGroupMember(anna, section.id, id("mats"), "other_leader");
    await s.memberships.addGroupMember(anna, section.id, id("anna"), "member");

    // The section's channel: everyone below it (synced as the worker would).
    const channel = await env.db.withSystem("seed:sections", { clubId: id("svk") }, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`SELECT app.chat_sync_group(${section.id}::uuid) AS id`,
      );
      return rows[0]!.id;
    });
    const resource: ChatResource = {
      kind: "chat",
      clubId: id("svk"),
      chatId: channel,
      chatKind: "channel",
      visibility: "closed",
      archived: false,
      createdByPersonId: null,
      defaultForGroupId: section.id,
      groups: [{ clubId: id("svk"), groupId: section.id, ancestorIds: [] }],
      membership: "active",
      wardMembers: [],
      hasChildren: false,
    };
    const welcome = await s.chat.send(as("mats"), resource, {
      body: "Välkomna till sektionens kanal! Här samlar vi det som gäller alla våra lag.",
    });
    await s.chat.send(as("erik"), resource, {
      body: "Tack Mats! F2017 hjälper gärna till på sektionens avslutning.",
      replyToId: welcome.id,
    });
    await s.chat.send(as("sara"), resource, {
      body: "Sektionen har nu en egen kassa; lagkassorna är kvar hos lagen.",
    });

    // The section's own cash desk, with a transfer from F2017's desk.
    const payments = demoPayments(env);
    const fees = new FeesService(env.db, { accounting: s.accounting, payments });
    const desks = new CashDesksService(env.db, {
      accounting: s.accounting,
      payments,
      documents: s.documents,
      fees,
    });
    const sara = as("sara");
    const sectionDesk = await desks.createDesk(sara, {
      groupId: section.id,
      holding: "club_account",
    });
    const f2017Desk = await env.db.withSystem(
      "seed:sections",
      { clubId: id("svk") },
      async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`SELECT id FROM public.cash_desks WHERE group_id = ${id("svk-f2017")}::uuid`,
        );
        return rows[0]!.id;
      },
    );
    await desks.transfer(sara, {
      fromDeskId: f2017Desk,
      toDeskId: sectionDesk.id,
      amountMinor: 50_000,
      date: env.clock.day("-2d"),
      text: "F2017:s del av sektionens avslutning",
    });

    // The collection "Ungdomslag": teams born 18 years ago or later, by rule.
    const collection = await s.groups.createGroup(anna, {
      name: "Ungdomslag",
      kind: "collection",
      admissionMode: "closed",
    });
    core.ids.set("svk-youth-teams", collection.id);
    await s.groups.putCollection(anna, collection.id, {
      rule: { kinds: ["team"], birthYearFrom: env.clock.year(18) },
    });
  },
};
