// SPDX-License-Identifier: AGPL-3.0-only
// Public club pages (P3.11, ADR 0077; docs/seed-data.md):
// - SVK's page is on, in the bold theme and blue and yellow, and its teams may
//   show their squads. F2017 shows its squad: Elsa and Maja have a guardian's
//   yes, Alva has none and is not there. Herr senior shows leaders, squad and
//   coming matches; Johan is named among them. The club's contacts name Anna.
// - IKN's page is on with squads of adults only, so P2012 shows its results
//   and training times and never its players. Oskar said yes to his name; no
//   guardian has yet.
// - FIL has chosen its look and not turned the page on: only the preview.

import type { TenantContext } from "@laganda/db";
import type { ConsentPurpose } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

export const publicPagesDemoStep: DemoStep = {
  name: "public-pages",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`public pages seed: unknown key ${key}`);
      return found;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:public-pages",
    });
    const s = env.services;
    const give = (
      club: string,
      giver: string,
      person: string,
      purpose: ConsentPurpose,
      caller: "self" | "guardian",
    ) =>
      s.consents.give(as(giver, club), caller, id(person), purpose, { textVersion: "default:1" });

    await give("svk", "anna", "elsa", "name_publication", "guardian");
    await give("svk", "erik", "maja", "name_publication", "guardian");
    await give("svk", "johan", "johan", "name_publication", "self");
    await give("svk", "johan", "johan", "contact_publication", "self");
    await give("svk", "anna", "anna", "contact_publication", "self");
    await give("ikn", "oskar", "oskar", "name_publication", "self");
    await give("ikn", "ahmed", "ahmed", "contact_publication", "self");

    const role = async (context: TenantContext, key: string) =>
      (await s.clubRoles.rolesOfClub(context)).find((r) => r.templateKey === key)!.id;

    const anna = as("anna", "svk");
    await s.publicSite.update(anna, {
      theme: "bold",
      primaryColour: "#0b4f9c",
      accentColour: "#ffd200",
      about:
        "Vi är volleybollklubben vid havet. Hos oss spelar barn från sju år, och vuxna som vill fortsätta eller börja om.\n\nKom och prova: de första tre gångerna är gratis.",
      blocks: [
        { key: "about", shown: true },
        { key: "open_places", shown: true },
        { key: "groups", shown: true },
        { key: "events", shown: true },
        { key: "documents", shown: true },
        { key: "contacts", shown: true },
      ],
      groupItems: ["leaders", "squad", "results", "upcoming", "training_times"],
      squads: "all",
    });
    await s.publicSite.createContact(anna, {
      roleId: await role(anna, "chair"),
      email: "ordforande@strandviken.example",
      position: 1,
    });
    await s.publicSite.createContact(anna, {
      label: "Kansli",
      email: "kansli@strandviken.example",
      phone: "0123-456 78",
      position: 2,
    });
    const counts = { counts: false };
    await s.publicSite.updateGroupPage(
      as("erik", "svk"),
      id("svk-f2017"),
      {
        items: ["squad", "upcoming"],
        introduction: "Vi tränar två gånger i veckan och har roligt tillsammans.",
      },
      counts,
    );
    await s.publicSite.updateGroupPage(
      anna,
      id("svk-herr"),
      { items: ["leaders", "squad", "results", "upcoming", "training_times"] },
      counts,
    );
    await s.publicSite.turn(anna, true);

    const karin = as("karin", "ikn");
    await s.publicSite.update(karin, {
      theme: "clear",
      primaryColour: "#1b7f3b",
      about: "Fotboll och innebandy i Norrbacka, för alla åldrar.",
      groupItems: ["leaders", "squad", "results", "upcoming", "training_times"],
      squads: "adults",
    });
    await s.publicSite.createContact(karin, {
      roleId: await role(karin, "club_manager"),
      email: "info@norrbacka.example",
    });
    await s.publicSite.updateGroupPage(
      as("ahmed", "ikn"),
      id("ikn-p2012"),
      { shows: "times", items: ["leaders", "results", "upcoming", "training_times"] },
      counts,
    );
    await s.publicSite.turn(karin, true);

    await s.publicSite.update(as("lars", "fil"), {
      theme: "classic",
      primaryColour: "#8c1d40",
      about: "Håndball for hele bygda.",
    });
  },
};
