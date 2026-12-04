// SPDX-License-Identifier: AGPL-3.0-only
// Demo dietary needs (P3.4, ADR 0062; docs/seed-data.md), set through the
// dietary service with the consent given: Sara records that Alva is
// vegetarian, Erik that Maja is gluten-free with a severe milk allergy, and
// Oskar (14, his own login) his severe nut allergy with a note. Elsa has
// none yet (Anna records hers in the Playwright test). Höstcupen serves food
// (the events step), so Erik sees the cup's kitchen list and F2017's counts.

import type { ActorContext } from "@clubadmin/db";

import type { DemoStep } from "../environment.ts";

export const dietaryDemoStep: DemoStep = {
  name: "dietary",
  async run(env, _data, core) {
    const s = env.services;
    // Sealed with the field-encryption key: without one there is nothing to seal.
    if (!s.encryption.available) {
      env.log?.("dietary: skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string): ActorContext => ({
      actorKind: "person",
      personId: id(person),
      requestId: "seed:demo",
    });
    await s.dietary.set(as("sara"), id("alva"), { choices: ["vegetarian"], consent: true });
    await s.dietary.set(as("erik"), id("maja"), {
      choices: ["gluten_free", "milk_allergy"],
      severe: ["milk_allergy"],
      consent: true,
    });
    await s.dietary.set(as("oskar"), id("oskar"), {
      choices: ["nut_allergy"],
      severe: ["nut_allergy"],
      note: "Adrenalinpenna i väskan",
      consent: true,
    });
  },
};
