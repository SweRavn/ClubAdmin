// SPDX-License-Identifier: AGPL-3.0-only
// What the club's public page shows of groups (P3.11, ADR 0077): the groups,
// a team's squad and its leaders.
import { sql, type Tx } from "@laganda/db";
import {
  GENDER_CATEGORIES,
  GROUP_KINDS,
  PUBLIC_GROUP_ITEMS,
  PUBLIC_GROUP_KINDS,
  PUBLIC_SHOWS,
  z,
} from "@laganda/shared";

import type {
  PublicContentProvider,
  PublicMarkSource,
} from "../../platform/domain/public-content.ts";

const GroupRowSchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    kind: z.enum(GROUP_KINDS),
    section: z.string().nullable(),
    sport: z.string().nullable(),
    birthYearFrom: z.number().nullable(),
    birthYearTo: z.number().nullable(),
    genderCategory: z.enum(GENDER_CATEGORIES).nullable(),
    level: z.string().nullable(),
    introduction: z.string().nullable(),
    childrens: z.boolean(),
    shows: z.enum(PUBLIC_SHOWS),
    items: z.array(z.enum(PUBLIC_GROUP_ITEMS)),
    places: z.enum(["open", "queue"]).nullable(),
  })
  .strict();
export type PublicGroupRow = z.infer<typeof GroupRowSchema>;

export const GROUPS_PUBLIC_CONTENT: PublicContentProvider<PublicGroupRow[]> = {
  item: "groups",
  select: (scope) => sql`app.public_groups(${scope.clubId}::uuid, ${scope.groupSlug}::text)`,
  schema: z.array(GroupRowSchema),
};

const PlayerRowSchema = z.object({ jerseyNumber: z.number().nullable() }).passthrough();
export const SQUAD_PUBLIC_CONTENT: PublicContentProvider<
  { jerseyNumber: number | null; person: unknown }[] | null
> = {
  item: "squad",
  select: (scope) => sql`app.public_squad(${scope.clubId}::uuid, ${scope.groupSlug}::text)`,
  schema: z
    .array(PlayerRowSchema.transform(({ jerseyNumber, ...person }) => ({ jerseyNumber, person })))
    .nullable(),
};

/** A role as the public page names it: a built-in role's key or the club's own names. */
export const PublicRoleRowSchema = {
  roleKey: z.string().nullable(),
  roleNames: z.record(z.string(), z.string()).nullable(),
};
export const LEADERS_PUBLIC_CONTENT: PublicContentProvider<
  { roleKey: string | null; roleNames: Record<string, string> | null; people: unknown[] }[] | null
> = {
  item: "leaders",
  select: (scope) => sql`app.public_leaders(${scope.clubId}::uuid, ${scope.groupSlug}::text)`,
  schema: z
    .array(z.object({ ...PublicRoleRowSchema, people: z.array(z.unknown()) }).strict())
    .nullable(),
};

/** A group is shown unless the club or the group hides it. */
export const GROUPS_MARK_SOURCE: PublicMarkSource = {
  async groupsOf(tx, clubId, sourceId) {
    const { rows } = await tx.execute(sql`
      SELECT 1 FROM public.groups WHERE id = ${sourceId} AND club_id = ${clubId}`);
    return rows.length > 0 ? [sourceId] : null;
  },
};

/** A group that can have a page, for the club's and the group's settings. */
export interface PublicPageGroupRow {
  id: string;
  name: string;
  childrens: boolean;
  /** Someone in it may be younger than `hintAge` (or their birth date is unknown). */
  young: boolean;
}

/** The club's groups that can have a page (or one), by name. Runs in the club's context. */
export async function publicPageGroups(
  tx: Tx,
  clubId: string,
  options: { groupId?: string; hintAge: number },
): Promise<PublicPageGroupRow[]> {
  const { rows } = await tx.execute<PublicPageGroupRow & Record<string, unknown>>(sql`
    SELECT g.id, g.name, app.is_childrens_group(g.id) AS childrens,
      coalesce(greatest(g.birth_year_from, g.birth_year_to)
        > extract(year FROM now())::integer - ${options.hintAge}::integer, false)
      -- A scalar subquery per group: EXISTS may be hashed, and then reads every person.
      OR coalesce((SELECT true FROM public.group_memberships m
        WHERE m.club_id = g.club_id AND m.group_id = g.id AND m.valid_to IS NULL AND m.participates
          AND (SELECT p.birth_date FROM public.people p WHERE p.id = m.person_id)
            > current_date - make_interval(years => ${options.hintAge}::integer) LIMIT 1), false)
        AS young
    FROM public.groups g
    WHERE g.club_id = ${clubId} AND g.archived_at IS NULL
      AND g.kind = ANY (${`{${PUBLIC_GROUP_KINDS.join(",")}}`}::text[])
      AND (${options.groupId ?? null}::uuid IS NULL OR g.id = ${options.groupId ?? null}::uuid)
    ORDER BY g.name, g.id LIMIT 300`);
  return rows.map(({ id, name, childrens, young }) => ({ id, name, childrens, young }));
}

/** "7 of 14": how many of the group's players may be named to everyone now. */
export async function publicSquadCounts(
  tx: Tx,
  clubId: string,
  groupId: string,
): Promise<{ shown: number; total: number }> {
  const { rows } = await tx.execute<{ shown: number; total: number }>(sql`
    WITH squad AS MATERIALIZED (
      SELECT DISTINCT person_id FROM public.group_memberships
      WHERE club_id = ${clubId} AND group_id = ${groupId} AND valid_to IS NULL AND participates
        AND NOT guest)
    SELECT (SELECT count(*)::int FROM squad) AS total,
      (SELECT count(*)::int FROM app.publishable_people(${clubId}, 'name_publication',
        ARRAY(SELECT person_id FROM squad))) AS shown`);
  return rows[0]!;
}
