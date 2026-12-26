// SPDX-License-Identifier: AGPL-3.0-only
import { sql, type Tx } from "@laganda/db";

export interface TestUserRow {
  id: string;
  label: string;
  reason: string;
  since: Date;
  givenBy: string | null;
}

/** Those who have the right now, newest first (a handful). */
export async function list(tx: Tx, cursor: string | null, limit: number): Promise<TestUserRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    label: string;
    reason: string;
    since: string;
    given_by: string | null;
  }>(sql`
    SELECT u.id, u.label, u.reason, u.valid_from::text AS since,
      (SELECT o.label FROM public.platform_operators o
       WHERE o.person_id = u.given_by_person_id ORDER BY o.valid_from DESC LIMIT 1) AS given_by
    FROM public.test_server_users u
    WHERE u.valid_to IS NULL ${cursor ? sql`AND u.id < ${cursor}::uuid` : sql``}
    ORDER BY u.id DESC LIMIT ${limit}`);
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    reason: r.reason,
    since: new Date(r.since),
    givenBy: r.given_by,
  }));
}

/** Null when the person has the right already. */
export async function insert(
  tx: Tx,
  values: { personId: string; label: string; reason: string },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.test_server_users (person_id, label, reason, given_by_person_id)
    VALUES (${values.personId}::uuid, ${values.label}, ${values.reason}, app.current_person_id())
    ON CONFLICT (person_id) WHERE valid_to IS NULL DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function end(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.test_server_users SET valid_to = greatest(now(), valid_from)
    WHERE id = ${id}::uuid AND valid_to IS NULL RETURNING id`);
  return rows.length > 0;
}
