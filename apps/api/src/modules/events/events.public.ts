// SPDX-License-Identifier: AGPL-3.0-only
// Coming events on the club's public page (P3.11, ADR 0077): only those that
// are marked, never who has signed up.
import { sql } from "@laganda/db";
import { z } from "@laganda/shared";

import type {
  PublicContentProvider,
  PublicMarkSource,
} from "../../platform/domain/public-content.ts";

export interface PublicEventRow {
  id: string;
  title: string;
  on: string;
  startsAt?: string;
  endsAt?: string;
  place?: string | null;
  description?: string | null;
  priceText?: string | null;
  signUpUntil?: string | null;
}
export const EVENTS_PUBLIC_CONTENT: PublicContentProvider<PublicEventRow[]> = {
  item: "events",
  select: (scope) =>
    sql`app.public_events(${scope.clubId}::uuid, ${scope.groupSlug}::text, ${scope.cursor ?? null}::uuid, ${scope.limit}::int)`,
  schema: z.array(
    z
      .object({
        id: z.uuid(),
        title: z.string(),
        on: z.string(),
        startsAt: z.string().optional(),
        endsAt: z.string().optional(),
        place: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        priceText: z.string().nullable().optional(),
        signUpUntil: z.string().nullable().optional(),
      })
      .strict(),
  ) as z.ZodType<PublicEventRow[]>,
};

/** An event is public only when someone who manages the page says so. */
export const EVENTS_MARK_SOURCE: PublicMarkSource = {
  async groupsOf(tx, clubId, sourceId) {
    const { rows } = await tx.execute<{ group_ids: string[] | null }>(sql`
      SELECT (SELECT array_agg(eg.group_id::text) FROM public.event_groups eg
        WHERE eg.club_id = e.club_id AND eg.event_id = e.id AND e.audience = 'groups') AS group_ids
      FROM public.events e WHERE e.id = ${sourceId} AND e.club_id = ${clubId}`);
    return rows[0] ? (rows[0].group_ids ?? []) : null;
  },
};
