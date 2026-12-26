// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D; docs/seed-data.md): Sara's about the register,
// handled by the volunteer Selma, with access given for three days; Kari's,
// which nobody has taken; and one that was closed last month. Written
// through the service, so that what they say is sealed, and then moved back.
import { type ActorContext, sql } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const supportDemoStep: DemoStep = {
  name: "support",
  async run(env, _data, core) {
    const { support, encryption } = env.services;
    if (!encryption.available) {
      env.log?.("support: skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string, club: string) =>
      ({
        actorKind: "person",
        personId: id(person),
        requestId: "seed:demo",
        clubId: id(club),
      }) as const;
    const selma: ActorContext = {
      actorKind: "operator",
      personId: id("volunteer"),
      requestId: "seed:demo",
    };
    const back = (caseId: string, days: number) =>
      env.db.withSystem("seed:support", {}, async (tx) => {
        const by = sql`make_interval(days => ${days})`;
        await tx.execute(sql`
          UPDATE public.support_cases SET created_at = created_at - ${by},
            status_since = status_since - ${by}, closed_at = closed_at - ${by}
          WHERE id = ${caseId}::uuid`);
        await tx.execute(sql`
          UPDATE public.support_case_messages SET created_at = created_at - ${by}
          WHERE case_id = ${caseId}::uuid`);
      });
    const note = {
      reason: "Ärendet kom in till supporten",
      explanation: "Vi hjälper er med ert supportärende.",
    };

    const done = await support.create(as("sara", "svk"), {
      subject: "Hur byter vi föreningens logga?",
      body: "Vi hittar inte var man laddar upp en ny logga.",
      page: `/clubs/${id("svk")}/settings`,
    });
    await support.take(selma, done, note);
    await support.answer(selma, done, {
      ...note,
      body: "Den finns under Administration, Föreningens utseende. Säg till om det inte går!",
    });
    await support.close(selma, done, note);
    await back(done, 30);

    const open = await support.create(as("sara", "svk"), {
      subject: "En ledare ser inte sin grupp",
      body: "En av våra nya ledare säger att gruppen inte syns, men i registret ser allt rätt ut.",
      page: `/clubs/${id("svk")}/members`,
    });
    await support.take(selma, open, note);
    await support.answer(selma, open, {
      ...note,
      body: "Det kan bero på vilken roll personen har. Får vi titta på era roller och grupper? Då kan ni ge oss tillgång här under.",
    });
    await support.giveAccess(as("sara", "svk"), open, 72);
    await support.answerFromClub(as("sara", "svk"), open, "Ja, ni har tillgång i tre dagar nu.");
    await support.note(selma, open, "Titta på rollen Lagledare: läser den gruppens medlemmar?");

    await support.create(as("kari", "fil"), {
      subject: "Kalenderen viser feil tid",
      body: "Treningene vises en time for tidlig i kalenderen på telefonen.",
      page: "/schedule",
    });
  },
};
