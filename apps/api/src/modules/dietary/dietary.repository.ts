// SPDX-License-Identifier: AGPL-3.0-only
// Dietary needs (P3.4, ADR 0062): one row per person (global table, RLS: the
// person, the family and, in a club's transaction, its members). The content
// is sealed; this file never sees it in plain text.
import { sql, type Tx } from "@clubadmin/db";

export interface SealedRow {
  id: string;
  personId: string;
  sealed: string;
  consentedAt: Date;
  updatedAt: Date;
}

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export async function sealedOf(
  tx: Tx,
  personIds: readonly string[],
): Promise<Map<string, SealedRow>> {
  if (personIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    id: string;
    person_id: string;
    sealed: string;
    consented_at: Date | string;
    updated_at: Date | string;
  }>(sql`
    SELECT id, person_id, sealed, consented_at, updated_at FROM public.person_dietary_needs
    WHERE person_id = ANY (${uuidArray(personIds)}::uuid[])`);
  return new Map(
    rows.map((r) => [
      r.person_id,
      {
        id: r.id,
        personId: r.person_id,
        sealed: r.sealed,
        consentedAt: new Date(r.consented_at),
        updatedAt: new Date(r.updated_at),
      },
    ]),
  );
}

/** Saves the sealed needs (the row keeps its ID, which the seal's AAD names). */
export async function upsert(
  tx: Tx,
  row: { id: string; personId: string; sealed: string; by: string },
): Promise<{ consentedAt: Date; updatedAt: Date }> {
  const { rows } = await tx.execute<{ consented_at: Date | string; updated_at: Date | string }>(
    sql`
      INSERT INTO public.person_dietary_needs
        (id, person_id, sealed, consented_at, consented_by_person_id)
      VALUES (${row.id}::uuid, ${row.personId}::uuid, ${row.sealed}, now(), ${row.by}::uuid)
      ON CONFLICT (person_id) DO UPDATE SET sealed = excluded.sealed,
        consented_at = excluded.consented_at,
        consented_by_person_id = excluded.consented_by_person_id
      RETURNING consented_at, updated_at`,
  );
  return {
    consentedAt: new Date(rows[0]!.consented_at),
    updatedAt: new Date(rows[0]!.updated_at),
  };
}

/** The consent is withdrawn: the row goes. Whether there was one. */
export async function remove(tx: Tx, personId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.person_dietary_needs WHERE person_id = ${personId}::uuid RETURNING 1`);
  return rows.length > 0;
}

export interface Relation {
  personId: string;
  /** The caller themselves. */
  self: boolean;
  /** A guardian who acts for the person (act_on_behalf; parents and legal guardians). */
  acts: boolean;
  birthDate: string | null;
}

/**
 * The caller and the wards whose needs they see: guardians who act for the
 * ward (act_on_behalf; parents and legal guardians) or see medical details.
 */
export async function relationsOf(tx: Tx, me: string): Promise<Relation[]> {
  const { rows } = await tx.execute<{
    id: string;
    acts: boolean;
    birth_date: string | null;
  }>(sql`
    SELECT p.id, bool_or(x.acts) AS acts, p.birth_date::text AS birth_date
    FROM (
      SELECT ${me}::uuid AS id, false AS acts
      UNION ALL
      SELECT g.ward_person_id,
        ('act_on_behalf' = ANY (g.rights) OR g.kind IN ('parent', 'legal_guardian'))
      FROM public.guardianships g
      WHERE g.guardian_person_id = ${me}::uuid AND g.status = 'active' AND g.valid_to IS NULL
        AND ('act_on_behalf' = ANY (g.rights) OR 'see_medical' = ANY (g.rights)
          OR g.kind IN ('parent', 'legal_guardian'))
    ) x JOIN public.people p ON p.id = x.id
    GROUP BY p.id, p.birth_date
    ORDER BY p.id = ${me}::uuid DESC, p.id`);
  return rows.map((r) => ({
    personId: r.id,
    self: r.id === me,
    acts: r.id !== me && r.acts,
    birthDate: r.birth_date,
  }));
}
