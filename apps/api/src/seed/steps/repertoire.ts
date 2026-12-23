// SPDX-License-Identifier: AGPL-3.0-only
// Music (P3.23 part B, ADR 0073; docs/seed-data.md): Strandvikens
// Musikförening is a choir club. Britt leads Strandkören, whose four voices
// she has divided (Aron sings bass), with six works, five of them with sheet
// music in the choir's folder. The summer concert in two weeks has four of
// them in order, and most sopranos and few altos have said that they come.

import type { TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";
import { demoFile } from "./documents.ts";

/** Fixed IDs the request budgets and the e2e tests find. */
export const DEMO_CONCERT_ID = "0199a000-0000-7000-8023-000000000001";

const DAY = 86_400_000;

/** Title, composer, arranger, minutes, and whether there is sheet music. */
const WORKS = [
  ["Uti vår hage", null, "Hugo Alfvén", 3, true],
  ["Aftonen", "Hugo Alfvén", null, 4, true],
  ["Ave verum corpus", "Wolfgang Amadeus Mozart", null, 4, true],
  ["Locus iste", "Anton Bruckner", null, 3, true],
  ["Och jungfrun hon går i ringen", null, "Hugo Alfvén", 2, true],
  ["Den blomstertid nu kommer", null, null, 3, false],
] as const;

/** Singers, those who come, and those who do not; the rest have not answered. */
const VOICES = [
  ["Sopran", 8, 6, 1],
  ["Alt", 7, 2, 2],
  ["Tenor", 5, 4, 0],
  ["Bas", 6, 5, 1],
] as const;

export const repertoireDemoStep: DemoStep = {
  name: "repertoire",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`repertoire seed: unknown key ${key}`);
      return found;
    };
    const s = env.services;
    const groupId = id("smf-strandkoren");
    const as = (personId: string): TenantContext => ({
      actorKind: "person",
      personId,
      clubId: id("smf"),
      requestId: "seed:repertoire",
    });
    const britt = as(id("britt"));
    const context = {
      tenant: britt,
      reader: { personId: id("britt"), manages: "all" as const },
    };
    await s.activityProfiles.setDefault(britt, { key: "choir" });

    const singers = [...(core.generated.get("smf-strandkoren") ?? []), id("aron")];
    const { others: roster } = await s.groupParts.parts(britt, groupId);
    let next = 0;
    const voices = VOICES.map(([name, count, coming, not]) => {
      const people = singers.slice(next, next + count);
      next += count;
      return { name, people, coming, not };
    });
    await s.groupParts.put(britt, groupId, {
      parts: voices.map((v) => ({
        name: v.name,
        membershipIds: roster
          .filter((m) => v.people.includes(m.personId))
          .map((m) => m.membershipId),
      })),
    });

    const folder = await s.documents.createFolder(britt, { groupId }, { name: "Noter" });
    const works: string[] = [];
    for (const [title, composer, arranger, minutes, sheet] of WORKS) {
      const documentIds = sheet
        ? [await demoFile(env, britt, folder, groupId, `${title}.pdf`, [title])]
        : [];
      const work = await s.repertoire.create(context, groupId, {
        title,
        composer,
        arranger,
        minutes,
        notes: null,
        documentIds,
      });
      works.push(work.id);
    }

    const day = env.clock.now.getTime() - (env.clock.now.getTime() % DAY) + 14 * DAY;
    const at = (hour: number) => new Date(day + hour * 3_600_000).toISOString();
    await s.activities.createActivity(
      britt,
      groupId,
      {
        kind: "other",
        profileKind: "concert",
        title: "Sommarkonsert",
        startsAt: at(16),
        endsAt: at(18),
        locationText: "Strandvikens kyrka",
        responseMode: "requested",
      },
      { id: DEMO_CONCERT_ID },
    );
    const order = [
      { workId: works[0]!, note: null },
      { workId: works[1]!, note: "A cappella" },
      { workId: works[3]!, note: null },
      { workId: works[5]!, note: "Publiken sjunger med" },
    ];
    await s.repertoire.setActivityWorks(context, DEMO_CONCERT_ID, [groupId], { items: order });
    for (const voice of voices) {
      for (const [i, person] of voice.people.slice(0, voice.coming + voice.not).entries()) {
        await s.attendance.respond(as(person), DEMO_CONCERT_ID, person, {
          status: i < voice.coming ? "attending" : "not_attending",
        });
      }
    }
  },
};
