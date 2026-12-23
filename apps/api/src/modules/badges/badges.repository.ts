// SPDX-License-Identifier: AGPL-3.0-only
// Badges and who has them (P3.23 part C, ADR 0073).
import { sql, type Tx } from "@laganda/db";
import type { Badge } from "@laganda/shared";

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export interface AwardRow {
  id: string;
  personId: string;
  awardedOn: string;
  badge: Badge;
}

/** The club's list by name: those that are given, and (with `archived`) those that no longer are. */
export async function badges(
  tx: Tx,
  clubId: string,
  options: { archived: boolean; limit: number },
): Promise<Badge[]> {
  const { rows } = await tx.execute<Badge & Record<string, unknown>>(sql`
    SELECT id, name, description, archived_at IS NOT NULL AS archived FROM public.badges
    WHERE club_id = ${clubId} AND (${options.archived} OR archived_at IS NULL)
    ORDER BY archived_at IS NOT NULL, lower(name), id LIMIT ${options.limit}`);
  return rows.map(({ id, name, description, archived }) => ({ id, name, description, archived }));
}

export async function countBadges(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.badges WHERE club_id = ${clubId} AND archived_at IS NULL`);
  return rows[0]!.n;
}

export async function lockBadge(tx: Tx, clubId: string, id: string): Promise<Badge | null> {
  const { rows } = await tx.execute<Badge & Record<string, unknown>>(sql`
    SELECT id, name, description, archived_at IS NOT NULL AS archived FROM public.badges
    WHERE id = ${id} AND club_id = ${clubId} FOR UPDATE`);
  return rows[0] ?? null;
}

export async function insertBadge(
  tx: Tx,
  row: { id: string; clubId: string; name: string; description: string | null },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.badges (id, club_id, name, description)
    VALUES (${row.id}, ${row.clubId}, ${row.name}, ${row.description})`);
}

export async function updateBadge(tx: Tx, badge: Badge): Promise<void> {
  await tx.execute(sql`
    UPDATE public.badges SET name = ${badge.name}, description = ${badge.description},
      archived_at = CASE WHEN ${badge.archived} THEN coalesce(archived_at, now()) END
    WHERE id = ${badge.id}`);
}

/** What these people have in the club, the latest first. */
export async function awardsOf(
  tx: Tx,
  clubId: string,
  personIds: readonly string[],
): Promise<AwardRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    person_id: string;
    awarded_on: string;
    badge_id: string;
    name: string;
    description: string | null;
    archived: boolean;
  }>(sql`
    SELECT a.id, a.person_id, a.awarded_on::text AS awarded_on, b.id AS badge_id, b.name,
      b.description, b.archived_at IS NOT NULL AS archived
    FROM public.badge_awards a JOIN public.badges b ON b.id = a.badge_id
    WHERE a.club_id = ${clubId} AND a.person_id = ANY (${uuidArray(personIds)}::uuid[])
    ORDER BY a.awarded_on DESC, lower(b.name), a.id`);
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    awardedOn: r.awarded_on,
    badge: { id: r.badge_id, name: r.name, description: r.description, archived: r.archived },
  }));
}

/** Gives the badge; those who have it already keep theirs. Who got it now. */
export async function give(
  tx: Tx,
  award: {
    clubId: string;
    badgeId: string;
    personIds: readonly string[];
    awardedOn: string;
    by: string | null;
  },
): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    INSERT INTO public.badge_awards (club_id, badge_id, person_id, awarded_on, awarded_by_person_id)
    SELECT ${award.clubId}, ${award.badgeId}, p, ${award.awardedOn}::date, ${award.by}
    FROM unnest(${uuidArray(award.personIds)}::uuid[]) AS p
    ON CONFLICT (badge_id, person_id) DO NOTHING
    RETURNING person_id`);
  return rows.map((r) => r.person_id);
}

export async function awardedTo(tx: Tx, clubId: string, awardId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT person_id FROM public.badge_awards
    WHERE id = ${awardId} AND club_id = ${clubId} FOR UPDATE`);
  return rows[0]?.person_id ?? null;
}

export async function takeBack(tx: Tx, awardId: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.badge_awards WHERE id = ${awardId}`);
}
