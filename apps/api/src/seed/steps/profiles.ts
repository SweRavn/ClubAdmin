// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles (P3.23, ADR 0073; docs/seed-data.md): SVK's groups play
// volleyball and FIL's handball by the club's own choice, IKN's two sections
// have one each and their teams get it from there. Göran has made the
// profile "Gåfotboll" for IKN, which no group has yet. P2012 is divided into
// two training groups, with Oskar and Liam in one each.

import type { TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const profilesDemoStep: DemoStep = {
  name: "profiles",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`profiles seed: unknown key ${key}`);
      return found;
    };
    const s = env.services;
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:profiles",
    });
    const goran = as("goran", "ikn");
    await s.activityProfiles.setDefault(as("anna", "svk"), { key: "volleyball" });
    await s.activityProfiles.setDefault(as("lars", "fil"), { key: "handball" });
    await s.groups.setProfile(goran, id("ikn-fotboll"), { profile: { key: "football" } });
    await s.groups.setProfile(goran, id("ikn-innebandy"), { profile: { key: "floorball" } });
    await s.activityProfiles.create(goran, {
      content: {
        family: "sport",
        name: "Gåfotboll",
        sport: "Gåfotboll",
        words: { member: { key: null, one: "Gångare", many: "Gångare" }, leader: null, part: null },
        kinds: [{ key: "own_fika", name: "Fikaturnering", base: "other" }],
        fields: [
          {
            key: "own_underlag",
            name: "Underlag",
            on: "activity",
            type: "choice",
            choices: [
              { key: "own_gras", name: "Gräs" },
              { key: "own_inne", name: "Inomhus" },
            ],
          },
          { key: "own_skor", name: "Har egna skor", on: "member", type: "yes_no" },
        ],
        tools: ["notes"],
      },
    });

    const { others: roster } = await s.groupParts.parts(goran, id("ikn-p2012"));
    const membership = (personId: string) => {
      const found = roster.find((m) => m.personId === personId);
      if (!found) throw new Error("profiles seed: not in P2012");
      return found.membershipId;
    };
    const generated = (core.generated.get("ikn-p2012") ?? []).map(membership);
    await s.groupParts.put(goran, id("ikn-p2012"), {
      parts: [
        { name: "Röda", membershipIds: [membership(id("oskar")), ...generated.slice(0, 3)] },
        { name: "Vita", membershipIds: [membership(id("liam")), ...generated.slice(3)] },
      ],
    });
  },
};
