// SPDX-License-Identifier: AGPL-3.0-only
// Scouting (P3.23 part C, ADR 0073; docs/seed-data.md): Sjöviks Scoutkår is
// a scout troop. Aron leads Spejarna, divided into three patrols (Sofie is
// in Räven), with five badges. All of Bävern have "Knopar"; Sofie has
// "Knopar" and "Elden", which her mother Camilla sees.

import type { TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

const BADGES = [
  ["Elden", "Gör upp eld med ett tändstift och släcker den efter sig."],
  ["Första hjälpen", "Lägger om ett sår och vet hur man larmar."],
  ["Knopar", "Råbandsknop, pålstek och dubbelt halvslag."],
  ["Naturen", "Känner igen tio träd och tio djurspår."],
  ["Simning", null],
] as const;
const PATROLS = ["Bävern", "Örnen", "Räven"] as const;
const DAY = 86_400_000;

export const badgesDemoStep: DemoStep = {
  name: "badges",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`badges seed: unknown key ${key}`);
      return found;
    };
    const s = env.services;
    const groupId = id("sjs-spejarna");
    const aron: TenantContext = {
      actorKind: "person",
      personId: id("aron"),
      clubId: id("sjs"),
      requestId: "seed:badges",
    };
    await s.activityProfiles.setDefault(aron, { key: "scout_troop" });

    const generated = core.generated.get("sjs-spejarna") ?? [];
    const patrols = [
      generated.slice(0, 5),
      generated.slice(5, 10),
      [...generated.slice(10), id("sofie")],
    ];
    const { others: roster } = await s.groupParts.parts(aron, groupId);
    await s.groupParts.put(aron, groupId, {
      parts: PATROLS.map((name, i) => ({
        name,
        membershipIds: roster
          .filter((m) => patrols[i]!.includes(m.personId))
          .map((m) => m.membershipId),
      })),
    });

    const badges = new Map<string, string>();
    for (const [name, description] of BADGES) {
      badges.set(name, (await s.badges.create(aron, { name, description })).id);
    }
    const give = (name: string, personIds: string[], daysAgo: number) =>
      s.badges.give(aron, groupId, {
        badgeId: badges.get(name)!,
        personIds,
        awardedOn: new Date(env.clock.now.getTime() - daysAgo * DAY).toISOString().slice(0, 10),
      });
    await give("Knopar", [...patrols[0]!, id("sofie")], 12);
    await give("Elden", [id("sofie"), ...patrols[1]!.slice(0, 2)], 5);
  },
};
