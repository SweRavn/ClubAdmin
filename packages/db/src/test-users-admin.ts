// SPDX-License-Identifier: AGPL-3.0-only
// Who may switch the app to the test server (S.4, ADR 0086), from the command
// line: the same as /ops/test-users, for an installation without an operator
// in the console. Whoever runs it reads the database anyway, so it says why
// an address did not work, as the console never does.

import { TEST_SERVER_ADULT_AGE } from "@laganda/shared";

import type { AdminQuery } from "./dev-admin.ts";

const JOB = "cli:test_users";

export type AddResult = "added" | "no_account" | "not_an_adult" | "already";

export interface TestUser {
  id: string;
  label: string;
  since: string;
}

/** One transaction as the system, with what happened in the audit log. */
async function inTransaction<T>(query: AdminQuery, fn: () => Promise<T>): Promise<T> {
  await query("BEGIN");
  try {
    await query(
      `SELECT set_config('app.actor_kind', 'system_job', true),
              set_config('app.request_id', $1, true)`,
      [JOB],
    );
    const result = await fn();
    await query("COMMIT");
    return result;
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}

const audit = (query: AdminQuery, action: string, id: string | null) =>
  query(
    `INSERT INTO audit.events (actor_kind, action, resource_type, resource_id, changed_fields, request_id)
     VALUES ('system_job', $1, 'test_server_user', $2, '{}', $3)`,
    [action, id, JOB],
  );

export function addTestUser(
  query: AdminQuery,
  input: { email: string; label: string; reason: string },
): Promise<AddResult> {
  return inTransaction(query, async () => {
    const { rows } = await query<{ person_id: string; adult: boolean | null }>(
      `SELECT a.person_id, p.birth_date <= current_date - make_interval(years => $2) AS adult
       FROM public.accounts a JOIN public.people p ON p.id = a.person_id
       WHERE lower(a.email) = lower($1)`,
      [input.email, TEST_SERVER_ADULT_AGE],
    );
    const account = rows[0];
    let id: string | null = null;
    // An unknown birth date is not an adult's.
    if (account?.adult) {
      const inserted = await query<{ id: string }>(
        `INSERT INTO public.test_server_users (person_id, label, reason) VALUES ($1, $2, $3)
         ON CONFLICT (person_id) WHERE valid_to IS NULL DO NOTHING RETURNING id`,
        [account.person_id, input.label, input.reason],
      );
      id = inserted.rows[0]?.id ?? null;
    }
    await audit(query, id ? "platform.test_user.added" : "platform.test_user.refused", id);
    if (id) return "added";
    if (!account) return "no_account";
    return account.adult ? "already" : "not_an_adult";
  });
}

export async function listTestUsers(query: AdminQuery): Promise<TestUser[]> {
  const { rows } = await query<{ id: string; label: string; since: string }>(
    `SELECT id, label, valid_from::date::text AS since FROM public.test_server_users
     WHERE valid_to IS NULL ORDER BY id`,
  );
  return rows;
}

/** False when nobody has that right now. */
export function endTestUser(query: AdminQuery, id: string): Promise<boolean> {
  return inTransaction(query, async () => {
    const { rows } = await query<{ id: string }>(
      `UPDATE public.test_server_users SET valid_to = greatest(now(), valid_from)
       WHERE id = $1 AND valid_to IS NULL RETURNING id`,
      [id],
    );
    if (!rows[0]) return false;
    await audit(query, "platform.test_user.ended", id);
    return true;
  });
}
