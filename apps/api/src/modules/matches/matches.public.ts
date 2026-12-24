// SPDX-License-Identifier: AGPL-3.0-only
// What a team shows of its matches on the club's public page (P3.11, ADR
// 0077): the results of those that are over. Never who played or scored.
import { sql } from "@laganda/db";
import { HOME_AWAY, type HomeAway, type SideScore, z } from "@laganda/shared";

import type {
  PublicContentProvider,
  PublicMarkSource,
} from "../../platform/domain/public-content.ts";

export interface PublicResultRow {
  on: string;
  opponent: string | null;
  homeAway: HomeAway | null;
  competition: string | null;
  result: SideScore & { sets: SideScore | null };
}
const sides = { own: z.number(), opponent: z.number() };
export const RESULTS_PUBLIC_CONTENT: PublicContentProvider<PublicResultRow[] | null> = {
  item: "results",
  select: (scope) =>
    sql`app.public_results(${scope.clubId}::uuid, ${scope.groupSlug}::text, ${scope.limit}::int)`,
  schema: z
    .array(
      z
        .object({
          on: z.string(),
          opponent: z.string().nullable(),
          homeAway: z.enum(HOME_AWAY).nullable(),
          competition: z.string().nullable(),
          result: z.object({ ...sides, sets: z.object(sides).strict().nullable() }).strict(),
        })
        .strict(),
    )
    .nullable(),
};

/** A result is shown with the others unless the team hides it. */
export const RESULTS_MARK_SOURCE: PublicMarkSource = {
  async groupsOf(tx, clubId, sourceId) {
    const { rows } = await tx.execute<{ group_id: string }>(sql`
      SELECT group_id FROM public.match_records
      WHERE activity_id = ${sourceId} AND club_id = ${clubId}`);
    return rows.length > 0 ? rows.map((r) => r.group_id) : null;
  },
};
