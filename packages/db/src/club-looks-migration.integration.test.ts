// SPDX-License-Identifier: AGPL-3.0-only
// Migration 0147 (ADR 0092): the club's look and the public page's old
// columns, which are written alongside until a later migration drops them.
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

const MANAGER = "0199a000-0000-7000-8000-0000000000b1";
const club = (n: number) => `0199a000-0000-7000-8000-0000000000d${n}`;
async function newClub(n: number) {
  await t.query(
    "admin",
    `INSERT INTO people (id, given_name, family_name) VALUES ('${MANAGER}', 'B', 'P')
       ON CONFLICT DO NOTHING;
     INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
     VALUES ('${club(n)}', 'K', 'k-look-${n}', 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK');
     INSERT INTO club_role_assignments (club_id, person_id, role)
     VALUES ('${club(n)}', '${MANAGER}', 'club_manager');`,
  );
  return club(n);
}
const site = async (id: string) =>
  (
    await t.query<{ primary_colour: string; accent_colour: string | null }>(
      "admin",
      "SELECT primary_colour, accent_colour FROM club_public_sites WHERE club_id = $1",
      [id],
    )
  ).rows[0];

it("writes a club's colours to its public page's old columns, and lilac when it has none", async () => {
  const id = await newClub(1);
  await t.query("admin", "INSERT INTO club_public_sites (club_id) VALUES ($1)", [id]);
  expect(await site(id)).toEqual({ primary_colour: "#7f5bb5", accent_colour: null });
  await t.query(
    "admin",
    "INSERT INTO club_looks (club_id, primary_colour, accent_colour) VALUES ($1, '#112233', '#445566')",
    [id],
  );
  expect(await site(id)).toEqual({ primary_colour: "#112233", accent_colour: "#445566" });
  await t.query("admin", "DELETE FROM club_looks WHERE club_id = $1", [id]);
  expect(await site(id)).toEqual({ primary_colour: "#7f5bb5", accent_colour: null });
});

it("starts a new public page from the club's look", async () => {
  const id = await newClub(2);
  await t.query(
    "admin",
    "INSERT INTO club_looks (club_id, primary_colour) VALUES ($1, '#112233')",
    [id],
  );
  await t.query("admin", "INSERT INTO club_public_sites (club_id) VALUES ($1)", [id]);
  expect(await site(id)).toEqual({ primary_colour: "#112233", accent_colour: null });
});

it("a logo alone leaves the colours of a page in the old default", async () => {
  const id = await newClub(3);
  await t.query(
    "admin",
    "INSERT INTO club_public_sites (club_id, primary_colour) VALUES ($1, '#1d4e89')",
    [id],
  );
  await t.query("admin", "INSERT INTO club_looks (club_id) VALUES ($1)", [id]);
  expect(await site(id)).toEqual({ primary_colour: "#1d4e89", accent_colour: null });
});

it("the app's role reads no club's look without access to the club", async () => {
  const c = await t.connect("app");
  try {
    const { rows } = await c.query<{ look: unknown }>("SELECT app.club_look($1) AS look", [
      club(1),
    ]);
    expect(rows[0]!.look).toBeNull();
  } finally {
    await c.end();
  }
});

it("copies what the clubs had chosen for their public pages, and not the old default", async () => {
  await t.query("admin", "DELETE FROM club_looks; DELETE FROM club_public_sites;");
  await newClub(4);
  await t.query(
    "admin",
    `INSERT INTO club_public_sites (club_id, primary_colour, accent_colour, turned_on_at) VALUES
      ('${club(1)}', '#0b4f9c', '#ffd200', now()),
      ('${club(2)}', '#1d4e89', NULL, now()),
      ('${club(3)}', '#1d4e89', NULL, NULL),
      ('${club(4)}', '#1d4e89', '#ffd200', NULL)`,
  );
  const migration = readFileSync(
    new URL("../migrations/0147_club_looks.sql", import.meta.url),
    "utf8",
  );
  const step = /^DO \$\$[\s\S]*?^\$\$;$/m.exec(migration)![0];
  await t.query(
    "owner",
    `BEGIN; SELECT set_config('app.actor_kind', 'migration', true); ${step} COMMIT;`,
  );
  const { rows } = await t.query(
    "admin",
    "SELECT club_id AS id, primary_colour AS p, accent_colour AS a FROM club_looks ORDER BY club_id",
  );
  expect(rows).toEqual([
    { id: club(1), p: "#0b4f9c", a: "#ffd200" },
    { id: club(4), p: "#1d4e89", a: "#ffd200" },
  ]);
  expect((await site(club(1)))?.primary_colour).toBe("#0b4f9c");
  expect((await site(club(2)))?.primary_colour).toBe("#1d4e89");
  expect((await site(club(3)))?.primary_colour).toBe("#7f5bb5");
});
