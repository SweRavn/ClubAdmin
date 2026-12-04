// SPDX-License-Identifier: AGPL-3.0-only
// Dietary needs' retention (P3.4): deleted a year after the person's last
// club membership ended; kept while they are a member anywhere.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import { uuidv7 } from "@clubadmin/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, expect, it } from "vitest";

import { dietaryRetentionTask } from "./dietary.ts";

let t: TestDatabase;
const club = uuidv7();
const member = uuidv7();
const leftLongAgo = uuidv7();
const leftRecently = uuidv7();

beforeAll(async () => {
  t = await createTestDatabase();
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    for (const id of [member, leftLongAgo, leftRecently]) {
      await s.query("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'P', 'Q')", [id]);
      // The content is sealed by the API; the task never reads it.
      await s.query(
        `INSERT INTO person_dietary_needs (person_id, sealed, consented_at, consented_by_person_id)
         VALUES ($1, 'sealed', now(), $1)`,
        [id],
      );
    }
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Kost IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `kost-${club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [club, member],
    );
    await s.query(
      `INSERT INTO club_memberships (club_id, person_id, status, valid_from, valid_to) VALUES
        ($1, $2, 'active', now() - interval '3 years', NULL),
        ($1, $3, 'left', now() - interval '3 years', now() - interval '13 months'),
        ($1, $4, 'left', now() - interval '3 years', now() - interval '2 months')`,
      [club, member, leftLongAgo, leftRecently],
    );
    await s.query("COMMIT");
  } finally {
    await s.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

it("deletes the needs a year after the last membership ended", async () => {
  const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
  await dietaryRetentionTask(t.db)({}, helpers);
  const { rows } = await t.query<{ person_id: string }>(
    "admin",
    "SELECT person_id FROM person_dietary_needs ORDER BY person_id",
  );
  expect(rows.map((r) => r.person_id).sort()).toEqual([member, leftRecently].sort());
});
