// SPDX-License-Identifier: AGPL-3.0-only
// What a team shows of its schedule on the club's public page (P3.11, ADR
// 0077): coming matches and training times. Titles and notes are never read:
// they are written for the team.
import { sql } from "@laganda/db";
import { HOME_AWAY, type HomeAway, z } from "@laganda/shared";

import type { PublicContentProvider } from "../../platform/domain/public-content.ts";

export interface PublicUpcomingRow {
  on: string;
  opponent: string | null;
  startsAt?: string;
  homeAway?: HomeAway | null;
  competition?: string | null;
  place?: string | null;
}
export const UPCOMING_PUBLIC_CONTENT: PublicContentProvider<PublicUpcomingRow[] | null> = {
  item: "upcoming",
  select: (scope) =>
    sql`app.public_upcoming(${scope.clubId}::uuid, ${scope.groupSlug}::text, ${scope.limit}::int)`,
  schema: z
    .array(
      z
        .object({
          on: z.string(),
          opponent: z.string().nullable(),
          startsAt: z.string().optional(),
          homeAway: z.enum(HOME_AWAY).nullable().optional(),
          competition: z.string().nullable().optional(),
          place: z.string().nullable().optional(),
        })
        .strict(),
    )
    .nullable() as z.ZodType<PublicUpcomingRow[] | null>,
};

export interface PublicTrainingRow {
  weekday: number;
  from: string;
  to: string;
  place: string | null;
}
export const TRAINING_TIMES_PUBLIC_CONTENT: PublicContentProvider<PublicTrainingRow[] | null> = {
  item: "training_times",
  select: (scope) =>
    sql`app.public_training_times(${scope.clubId}::uuid, ${scope.groupSlug}::text)`,
  schema: z
    .array(
      z
        .object({
          weekday: z.number(),
          from: z.string(),
          to: z.string(),
          place: z.string().nullable(),
        })
        .strict(),
    )
    .nullable(),
};
