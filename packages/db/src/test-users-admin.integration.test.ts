// SPDX-License-Identifier: AGPL-3.0-only
// The right to the test server from the command line (S.4, ADR 0086).
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AdminQuery } from "./dev-admin.ts";
import { addTestUser, endTestUser, listTestUsers } from "./test-users-admin.ts";
import { createTestDatabase, type TestDatabase } from "./testing/index.ts";

let t: TestDatabase;
let query: AdminQuery;
let close: () => Promise<void>;

beforeAll(async () => {
  t = await createTestDatabase();
  const client = await t.connect("admin");
  query = (text: string, values?: unknown[]) => client.query(text, values);
  close = () => client.end();
  for (const [name, born] of [
    ["adult", "1980-01-01"],
    ["child", "2015-01-01"],
    ["unknown", null],
  ]) {
    await query(
      `WITH p AS (INSERT INTO people (given_name, family_name, birth_date) VALUES ('P', 'Q', $2::date) RETURNING id)
       INSERT INTO accounts (person_id, idp_subject, email, email_verified_at)
       SELECT id, $1, $1 || '@example.test', now() FROM p`,
      [name, born],
    );
  }
});
afterAll(async () => {
  await close?.();
  await t?.drop();
});

const add = (name: string) =>
  addTestUser(query, { email: `${name}@example.test`, label: name, reason: "Tests for us" });

describe("test-users on the command line", () => {
  it("gives the right to an adult with a login, once, and takes it back", async () => {
    expect(await add("ADULT")).toBe("added");
    expect(await add("adult")).toBe("already");
    const [user, ...others] = await listTestUsers(query);
    expect(others).toEqual([]);
    expect(user!.label).toBe("ADULT");
    expect(await endTestUser(query, user!.id)).toBe(true);
    expect(await endTestUser(query, user!.id)).toBe(false);
    expect(await listTestUsers(query)).toEqual([]);
  });

  it("refuses everybody else", async () => {
    expect(await add("nobody")).toBe("no_account");
    expect(await add("child")).toBe("not_an_adult");
    expect(await add("unknown")).toBe("not_an_adult");
    expect(await listTestUsers(query)).toEqual([]);
  });

  it("records every try, without the address", async () => {
    const { rows } = await query<{ action: string; n: number }>(
      `SELECT action, count(*)::int AS n FROM audit.events
       WHERE action LIKE 'platform.test_user.%' GROUP BY action ORDER BY action`,
    );
    expect(rows).toEqual([
      { action: "platform.test_user.added", n: 1 },
      { action: "platform.test_user.ended", n: 1 },
      { action: "platform.test_user.refused", n: 4 },
    ]);
    const { rows: leaks } = await query(
      "SELECT 1 FROM audit.events e WHERE to_jsonb(e)::text LIKE '%example.test%'",
    );
    expect(leaks).toEqual([]);
  });
});
