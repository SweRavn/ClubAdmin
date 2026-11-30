// SPDX-License-Identifier: AGPL-3.0-only
// Demo clothing sizes and jersey numbers (P2.11, docs/seed-data.md): SVK
// F2017's players have sizes (confirmed two months ago, Alva's eight months
// ago) and jersey numbers (Elsa none yet); SVK checks the sizes this month
// and in six months, so Sara is asked about Alva's on "Storlekar"; Johan is
// the club's "Klädansvarig" and exports the club's sizes.

import { sql, type TenantContext } from "@clubadmin/db";

import type { DemoStep } from "../environment.ts";

const DAY_MS = 86_400_000;
const TOPS = ["128", "134", "134", "140", "128", "140", "134", "146", "134", "140"];
const SHOES = ["31", "32", "33", "32", "34", "33", "32", "35", "33", "34"];

export const sizesDemoStep: DemoStep = {
  name: "sizes",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id(club),
      requestId: "seed:demo",
    });
    const now = env.clock.now;
    const svk = id("svk");
    const f2017 = id("svk-f2017");
    const players = [
      id("alva"),
      id("elsa"),
      id("maja"),
      ...(core.generated.get("svk-f2017") ?? []),
    ];

    // The club asks this month and in six months (the demo shows the question).
    // In a month's last three days it asks this month and the next, so the
    // question is still there when the demo is used after midnight.
    const local = (date: Date, part: "month" | "day") =>
      Number(
        new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Europe/Stockholm",
          [part]: "numeric",
        }).format(date),
      );
    const month = local(now, "month");
    const monthEnds = local(new Date(now.getTime() + 3 * DAY_MS), "month") !== month;
    const other = monthEnds ? (month % 12) + 1 : ((month + 5) % 12) + 1;
    await s.clubs.updateSettings(as("sara", "svk"), {
      sizeCheckMonths: [month, other].sort((a, b) => a - b),
    });

    await env.db.withSystem("seed:sizes", { clubId: svk }, async (tx) => {
      for (const [i, personId] of players.entries()) {
        const confirmed = new Date(
          now.getTime() - (personId === id("alva") ? 240 : 60) * DAY_MS,
        ).toISOString();
        await tx.execute(sql`
          INSERT INTO public.person_clothing_sizes
            (person_id, top, bottom, shoe, confirmed_at, confirmed_by_person_id)
          VALUES (${personId}::uuid, ${TOPS[i % TOPS.length]!}, ${TOPS[i % TOPS.length]!},
            ${SHOES[i % SHOES.length]!}, ${confirmed}::timestamptz, ${personId}::uuid)
          ON CONFLICT (person_id) DO NOTHING`);
      }
      // Jersey numbers in the team; Elsa has none yet.
      for (const [i, personId] of players.entries()) {
        if (personId === id("elsa")) continue;
        await tx.execute(sql`
          UPDATE public.group_memberships SET jersey_number = ${i + 3}
          WHERE group_id = ${f2017}::uuid AND person_id = ${personId}::uuid
            AND valid_to IS NULL AND participates`);
      }
    });

    // Johan is the club's kit manager.
    const kit = (await s.clubRoles.rolesByIds(as("sara", "svk"), await kitRoleIds(env, svk)))[0];
    if (kit) await s.clubRoles.assignClubRole(as("sara", "svk"), id("johan"), kit.id);
  },
};

/** The club's template role "Klädansvarig" (kit_manager). */
async function kitRoleIds(env: Parameters<DemoStep["run"]>[0], clubId: string): Promise<string[]> {
  const { rows } = await env.db.withSystem("seed:sizes", { clubId }, (tx) =>
    tx.execute<{ id: string }>(sql`
      SELECT id FROM public.roles
      WHERE club_id = ${clubId}::uuid AND scope = 'club' AND template_key = 'kit_manager'`),
  );
  return rows.map((r) => r.id);
}
