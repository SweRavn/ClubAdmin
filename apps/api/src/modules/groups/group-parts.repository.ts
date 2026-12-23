// SPDX-License-Identifier: AGPL-3.0-only
// Parts of a group (P3.23, ADR 0073 decision 5): patrols, voices, lines.
import { type SQL, sql, type Tx } from "@laganda/db";

import { givenNameSortKey } from "../people/index.ts";

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export interface PartRow {
  id: string;
  groupId: string;
  name: string;
  members: { membershipId: string; personId: string }[];
}

/** The groups' parts in order, with those who are still in the group. */
export async function parts(tx: Tx, groupIds: readonly string[] | SQL): Promise<PartRow[]> {
  const of =
    "length" in groupIds ? sql`ANY (${uuidArray(groupIds)}::uuid[])` : sql`ANY (${groupIds})`;
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    name: string;
    members: PartRow["members"];
  }>(sql`
    SELECT p.id, p.group_id, p.name,
      coalesce((SELECT jsonb_agg(jsonb_build_object('membershipId', gm.id, 'personId', gm.person_id)
          ORDER BY ${givenNameSortKey(sql`gm.person_id`)}, gm.person_id)
        FROM public.group_part_members pm
        JOIN public.group_memberships gm ON gm.id = pm.membership_id AND gm.valid_to IS NULL
        WHERE pm.part_id = p.id), '[]') AS members
    FROM public.group_parts p
    WHERE p.group_id = ${of}
    ORDER BY p.group_id, p.sort_order, p.id`);
  return rows.map((r) => ({ id: r.id, groupId: r.group_id, name: r.name, members: r.members }));
}

/** Everyone in the group once, by the membership that takes part if there is one. */
export async function divisible(
  tx: Tx,
  groupId: string,
  limit: number,
): Promise<{ membershipId: string; personId: string }[]> {
  const { rows } = await tx.execute<{ id: string; person_id: string }>(sql`
    SELECT m.id, m.person_id FROM (
      SELECT DISTINCT ON (person_id) id, person_id FROM public.group_memberships
      WHERE group_id = ${groupId} AND valid_to IS NULL
      ORDER BY person_id, participates DESC, id LIMIT ${limit}) m
    ORDER BY ${givenNameSortKey(sql`m.person_id`)}, m.person_id`);
  return rows.map((r) => ({ membershipId: r.id, personId: r.person_id }));
}

/** Writes the group's parts in this order; those not in the list go. */
export async function saveParts(
  tx: Tx,
  clubId: string,
  groupId: string,
  rows: readonly { id: string; name: string }[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.group_parts WHERE group_id = ${groupId}
      AND id <> ALL (${uuidArray(rows.map((r) => r.id))}::uuid[])`);
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.group_parts AS p (id, club_id, group_id, name, sort_order)
    SELECT v.id, ${clubId}, ${groupId}, v.name, v.ord
    FROM jsonb_to_recordset(${JSON.stringify(rows.map((r, ord) => ({ ...r, ord })))}::jsonb)
      AS v(id uuid, name text, ord smallint)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order
      WHERE p.name <> EXCLUDED.name OR p.sort_order <> EXCLUDED.sort_order`);
}

/** Moves these members: into a part, or (null) out of the one they are in. */
export async function assign(
  tx: Tx,
  clubId: string,
  moves: readonly { membershipId: string; partId: string | null }[],
): Promise<void> {
  const out = moves.filter((m) => m.partId === null).map((m) => m.membershipId);
  if (out.length > 0) {
    await tx.execute(sql`
      DELETE FROM public.group_part_members WHERE membership_id = ANY (${uuidArray(out)}::uuid[])`);
  }
  const into = moves.filter((m) => m.partId !== null);
  if (into.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.group_part_members AS pm (club_id, part_id, membership_id)
    SELECT ${clubId}, v."partId", v."membershipId"
    FROM jsonb_to_recordset(${JSON.stringify(into)}::jsonb) AS v("partId" uuid, "membershipId" uuid)
    ON CONFLICT (membership_id) DO UPDATE SET part_id = EXCLUDED.part_id
      WHERE pm.part_id <> EXCLUDED.part_id`);
}
