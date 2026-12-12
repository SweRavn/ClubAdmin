// SPDX-License-Identifier: AGPL-3.0-only
// `watches:retention` (P3.19) against PostgreSQL: items fetched more than a
// year ago go with the clubs' marks; a feed a club added goes once nobody
// has followed it for 30 days; the catalogue and followed feeds stay.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import { uuidv7 } from "@clubadmin/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteOldWatchData } from "./watches.ts";

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

describe("watches:retention", () => {
  it("deletes old items and long-unfollowed club feeds", async () => {
    const club = uuidv7();
    const [catalogue, followed, unfollowed, recent] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    const [oldItem, newItem] = [uuidv7(), uuidv7()];
    const manager = uuidv7();
    const s = await t.connect("admin");
    try {
      await s.query("BEGIN");
      await s.query(
        "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Kim', 'Ordförande')",
        [manager],
      );
      await s.query(
        `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
         VALUES ($1, 'Bevaka IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
        [club, `bevaka-${club.slice(-8)}`],
      );
      await s.query(
        `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
        [club, manager],
      );
      await s.query(
        `INSERT INTO watch_sources (id, kind, url, catalogue, catalogue_key, name, country) VALUES
          ($1, 'feed', $2, true, 'se.test', '{"sv":"T","en":"T","nb":"T"}', 'SE')`,
        [catalogue, `https://c.example.org/${catalogue}`],
      );
      await s.query(
        `INSERT INTO watch_sources (id, kind, url, added_by_club_id) VALUES
          ($1, 'feed', $4, $7), ($2, 'feed', $5, $7), ($3, 'feed', $6, $7)`,
        [
          followed,
          unfollowed,
          recent,
          `https://f.example.org/${followed}`,
          `https://u.example.org/${unfollowed}`,
          `https://r.example.org/${recent}`,
          club,
        ],
      );
      await s.query("INSERT INTO club_watch_subscriptions (club_id, source_id) VALUES ($1, $2)", [
        club,
        followed,
      ]);
      await s.query(
        `INSERT INTO watch_items (id, source_id, guid, title, sort_at, fetched_at) VALUES
          ($1, $3, 'old', 'Gammal', now() - interval '400 days', now() - interval '400 days'),
          ($2, $3, 'new', 'Ny', now(), now())`,
        [oldItem, newItem, followed],
      );
      await s.query(
        "INSERT INTO club_watch_item_states (club_id, item_id, read_at) VALUES ($1, $2, now())",
        [club, oldItem],
      );
      // Unfollowed 40 days ago (the trigger stamps updated_at; set it back).
      await s.query("ALTER TABLE watch_sources DISABLE TRIGGER USER");
      await s.query(
        "UPDATE watch_sources SET updated_at = now() - interval '40 days' WHERE id = ANY ($1::uuid[])",
        [[unfollowed, catalogue]],
      );
      await s.query("ALTER TABLE watch_sources ENABLE TRIGGER USER");
      await s.query("COMMIT");
    } finally {
      await s.end();
    }
    expect(await deleteOldWatchData(t.db, new Date())).toEqual({ items: 1, sources: 1 });
    const { rows: sources } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM watch_sources WHERE id = ANY ($1::uuid[]) ORDER BY id",
      [[catalogue, followed, unfollowed, recent]],
    );
    expect(sources.map((r) => r.id)).toEqual([catalogue, followed, recent].sort());
    const { rows: states } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM club_watch_item_states WHERE club_id = $1",
      [club],
    );
    expect(states[0]!.n).toBe(0);
  });
});
