// SPDX-License-Identifier: AGPL-3.0-only
// What migration 0089 (P3.23) does with the clubs that are there: a group
// whose sport names a shipped profile gets it, odd spellings and other groups
// get none, the sport's text stays, and a tool that is off stays off.
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./testing/index.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

const CLUB = "0199a000-0000-7000-8000-0000000000c1";
const MANAGER = "0199a000-0000-7000-8000-0000000000a1";
const SPORTS: [string | null, string | null][] = [
  ["Fotboll", "football"],
  [" fotboll ", "football"],
  ["FOTBALL", "football"],
  ["Innebandy", "floorball"],
  ["Håndball", "handball"],
  ["Ishockey", "ice_hockey"],
  ["Basket", "basketball"],
  ["volleyball", "volleyball"],
  // Another sport, or not only that one.
  ["Beachvolleyboll", null],
  ["Fotboll och innebandy", null],
  ["Amerikansk fotboll", null],
  ["Konståkning", null],
  [null, null],
];

it("groups get the profile their sport names, and a tool that was off stays off", async () => {
  // One implicit transaction: a club needs a club manager when it commits.
  await t.query(
    "admin",
    `INSERT INTO people (id, given_name, family_name) VALUES ('${MANAGER}', 'B', 'P');
     INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, match_notes)
     VALUES ('${CLUB}', 'K', 'k-profiles', 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK', false);
     INSERT INTO club_role_assignments (club_id, person_id, role)
     VALUES ('${CLUB}', '${MANAGER}', 'club_manager');
     DELETE FROM club_tool_settings WHERE club_id = '${CLUB}';`,
  );
  for (const [i, [sport]] of SPORTS.entries()) {
    await t.query(
      "admin",
      "INSERT INTO groups (club_id, name, kind, sport) VALUES ($1, $2, 'team', $3)",
      [CLUB, String(i).padStart(2, "0"), sport],
    );
  }
  const file = new URL("../migrations/0089_activity_profiles.sql", import.meta.url);
  const step = readFileSync(file, "utf8")
    .split("--> statement-breakpoint")
    .filter((s) => s.includes("s (spelling, profile_key)"));
  expect(step).toHaveLength(1);
  // As migrate.ts runs it: row-level security shows a migration every club.
  await t.query(
    "owner",
    `BEGIN; SELECT set_config('app.actor_kind', 'migration', true); ${step[0]!} COMMIT;`,
  );

  const { rows } = await t.query<{ sport: string | null; profile_key: string | null }>(
    "admin",
    `SELECT sport, profile_key FROM groups WHERE club_id = '${CLUB}' ORDER BY name`,
  );
  expect(rows.map((r) => [r.sport, r.profile_key])).toEqual(SPORTS);
  const tools = await t.query(
    "admin",
    `SELECT tool, enabled, profile_key FROM club_tool_settings WHERE club_id = '${CLUB}'`,
  );
  expect(tools.rows).toEqual([{ tool: "notes", enabled: false, profile_key: null }]);
});
