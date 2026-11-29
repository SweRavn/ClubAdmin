// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes (P2.11, ADR 0058): one row per person (global table, RLS:
// the person, the family and, in a club's transaction, its members).
import { sql, type Tx } from "@clubadmin/db";

export interface SizesRow {
  personId: string;
  top: string | null;
  bottom: string | null;
  shoe: string | null;
  confirmedAt: Date | null;
}

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export async function sizesOf(
  tx: Tx,
  personIds: readonly string[],
): Promise<Map<string, SizesRow>> {
  if (personIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    person_id: string;
    top: string | null;
    bottom: string | null;
    shoe: string | null;
    confirmed_at: Date | string | null;
  }>(sql`
    SELECT person_id, top, bottom, shoe, confirmed_at FROM public.person_clothing_sizes
    WHERE person_id = ANY (${uuidArray(personIds)}::uuid[])`);
  return new Map(
    rows.map((r) => [
      r.person_id,
      {
        personId: r.person_id,
        top: r.top,
        bottom: r.bottom,
        shoe: r.shoe,
        confirmedAt: r.confirmed_at ? new Date(r.confirmed_at) : null,
      },
    ]),
  );
}

/** Saves (and so confirms) the sizes given; the others stay. The previous row, if any. */
export async function upsertSizes(
  tx: Tx,
  personId: string,
  values: {
    top?: string | null | undefined;
    bottom?: string | null | undefined;
    shoe?: string | null | undefined;
  },
  by: string,
): Promise<{ before: SizesRow | null; after: SizesRow }> {
  const before = (await sizesOf(tx, [personId])).get(personId) ?? null;
  const next = {
    top: values.top !== undefined ? values.top : (before?.top ?? null),
    bottom: values.bottom !== undefined ? values.bottom : (before?.bottom ?? null),
    shoe: values.shoe !== undefined ? values.shoe : (before?.shoe ?? null),
  };
  const { rows } = await tx.execute<{ confirmed_at: Date | string }>(sql`
    INSERT INTO public.person_clothing_sizes
      (person_id, top, bottom, shoe, confirmed_at, confirmed_by_person_id)
    VALUES (${personId}::uuid, ${next.top}, ${next.bottom}, ${next.shoe}, now(), ${by}::uuid)
    ON CONFLICT (person_id) DO UPDATE SET top = excluded.top, bottom = excluded.bottom,
      shoe = excluded.shoe, confirmed_at = excluded.confirmed_at,
      confirmed_by_person_id = excluded.confirmed_by_person_id
    RETURNING confirmed_at`);
  return {
    before,
    after: { personId, ...next, confirmedAt: new Date(rows[0]!.confirmed_at) },
  };
}

/** "Stämmer": only the confirmation (a row without sizes when there was none). */
export async function confirmSizes(tx: Tx, personId: string, by: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.person_clothing_sizes (person_id, confirmed_at, confirmed_by_person_id)
    VALUES (${personId}::uuid, now(), ${by}::uuid)
    ON CONFLICT (person_id) DO UPDATE SET confirmed_at = now(),
      confirmed_by_person_id = excluded.confirmed_by_person_id`);
}

/** The clubs' months and child ages of these people's active memberships (P2.11). */
export async function checkSettingsOf(
  tx: Tx,
  personIds: readonly string[],
): Promise<
  {
    personId: string;
    country: string;
    months: number[] | null;
    childAge: number | null;
    timeZone: string;
  }[]
> {
  if (personIds.length === 0) return [];
  const { rows } = await tx.execute<{
    person_id: string;
    country: string;
    size_check_months: number[] | null;
    size_check_child_age: number | null;
    time_zone: string;
  }>(sql`
    SELECT m.person_id, c.country, c.size_check_months, c.size_check_child_age, c.time_zone
    FROM public.club_memberships m JOIN public.clubs c ON c.id = m.club_id
    WHERE m.person_id = ANY (${uuidArray(personIds)}::uuid[])
      AND m.valid_to IS NULL AND m.status = 'active'`);
  return rows.map((r) => ({
    personId: r.person_id,
    country: r.country,
    months: r.size_check_months,
    childAge: r.size_check_child_age,
    timeZone: r.time_zone,
  }));
}

/** Birth dates of these people (as the transaction may read them). */
export async function birthDates(
  tx: Tx,
  personIds: readonly string[],
): Promise<Map<string, string | null>> {
  if (personIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; birth_date: string | null }>(sql`
    SELECT id, birth_date::text AS birth_date FROM public.people
    WHERE id = ANY (${uuidArray(personIds)}::uuid[])`);
  return new Map(rows.map((r) => [r.id, r.birth_date]));
}

/** The caller and the wards they act for (act_on_behalf; parents and legal guardians). */
export async function editableBy(tx: Tx, me: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT ${me}::uuid AS id
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = ${me}::uuid AND g.status = 'active' AND g.valid_to IS NULL
      AND ('act_on_behalf' = ANY (g.rights) OR g.kind IN ('parent', 'legal_guardian'))`);
  return rows.map((r) => r.id);
}
