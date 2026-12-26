// SPDX-License-Identifier: AGPL-3.0-only
// Migration 0144 (ADR 0073, decision 10 as amended): the sport a group does is
// its profile's, own or from above; what the old free text said that the
// profile did not becomes a profile; and what SQL knows of the shipped
// profiles is what the files and the message catalogues say.
import { readFileSync } from "node:fs";

import {
  OwnProfileContentSchema,
  SHIPPED_PROFILES,
  type ShippedProfile,
  sportKeyOf,
} from "@laganda/shared";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./testing/index.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

const MANAGER = "0199a000-0000-7000-8000-0000000000a1";
const club = (n: number) => `0199a000-0000-7000-8000-0000000000c${n}`;

async function newClub(n: number, profile: string | null, locale = "sv-SE") {
  // One implicit transaction: a club needs a club manager when it commits.
  await t.query(
    "admin",
    `INSERT INTO people (id, given_name, family_name) VALUES ('${MANAGER}', 'B', 'P')
       ON CONFLICT DO NOTHING;
     INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, profile_key)
     VALUES ('${club(n)}', 'K', 'k-sport-${n}', 'SE', '${locale}', 'Europe/Stockholm', 'SEK',
       ${profile ? `'${profile}'` : "NULL"});
     INSERT INTO club_role_assignments (club_id, person_id, role)
     VALUES ('${club(n)}', '${MANAGER}', 'club_manager');`,
  );
  return club(n);
}

async function newGroup(
  clubId: string,
  name: string,
  values: { sport?: string; key?: string; own?: string; parent?: string } = {},
): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO groups (club_id, name, kind, sport, profile_key, profile_id, parent_group_id)
     VALUES ($1, $2, 'section', $3, $4, $5, $6) RETURNING id`,
    [
      clubId,
      name,
      values.sport ?? null,
      values.key ?? null,
      values.own ?? null,
      values.parent ?? null,
    ],
  );
  return rows[0]!.id;
}

async function ownProfile(clubId: string, name: string, family: string, sport: string | null) {
  const words = { member: { key: null, one: "Katt", many: "Katter" }, leader: null, part: null };
  const content = { family, name, sport, words, kinds: [], fields: [], tools: ["notes"] };
  const { rows } = await t.query<{ id: string }>(
    "admin",
    "INSERT INTO activity_profiles (club_id, name, content) VALUES ($1, $2, $3) RETURNING id",
    [clubId, name, JSON.stringify(content)],
  );
  return rows[0]!.id;
}

async function migrateTexts() {
  const file = new URL("../migrations/0144_group_sport_from_profile.sql", import.meta.url);
  const step = readFileSync(file, "utf8")
    .split("--> statement-breakpoint")
    .filter((s) => s.includes("DO $$"));
  expect(step).toHaveLength(1);
  // As migrate.ts runs it: row-level security shows a migration every club.
  await t.query(
    "owner",
    `BEGIN; SELECT set_config('app.actor_kind', 'migration', true); ${step[0]!} COMMIT;`,
  );
}

async function sports(clubId: string) {
  const { rows } = await t.query<{ name: string; sport: string | null; profile: string | null }>(
    "admin",
    `SELECT g.name, app.group_sport(g, c) AS sport, coalesce(g.profile_key, p.name) AS profile
     FROM groups g JOIN clubs c ON c.id = g.club_id
     LEFT JOIN activity_profiles p ON p.id = g.profile_id
     WHERE g.club_id = '${clubId}' ORDER BY g.name`,
  );
  // The whole club at once says the same.
  const all = await t.query<{ name: string; sport: string | null }>(
    "admin",
    `SELECT g.name, s.sport FROM app.group_sports('${clubId}') s
     JOIN groups g ON g.id = s.group_id ORDER BY g.name`,
  );
  expect(all.rows).toEqual(rows.map(({ name, sport }) => ({ name, sport })));
  return Object.fromEntries(rows.map((r) => [r.name, [r.sport, r.profile]]));
}

it("a group does the sport of its own profile, the nearest above it, or the club's", async () => {
  const id = await newClub(1, "volleyball");
  const boule = await ownProfile(id, "Boule för alla", "sport", "Boule");
  const section = await newGroup(id, "section");
  const below = await newGroup(id, "below", { parent: section });
  const football = await newGroup(id, "football", { key: "football", parent: section });
  await newGroup(id, "football team", { parent: football });
  await newGroup(id, "boule", { own: boule, parent: below });
  await newGroup(id, "other", { key: "sport" });
  await newGroup(id, "choir", { key: "choir" });
  expect(await sports(id)).toEqual({
    section: ["Volleyboll", null],
    below: ["Volleyboll", null],
    football: ["Fotboll", "football"],
    "football team": ["Fotboll", null],
    boule: ["Boule", "Boule för alla"],
    other: [null, "sport"],
    choir: [null, "choir"],
  });
});

it("texts that say something else than the profile become profiles, the others are gone", async () => {
  const id = await newClub(2, "volleyball");
  const other = await newClub(3, null, "nb-NO");
  const cats = await ownProfile(id, "Kattklubben", "general", null);
  await ownProfile(id, "Dans", "music", null);
  const judo = await newGroup(id, "judo", { sport: " Judo " });
  await newGroup(id, "judo again", { sport: "JUDO", key: "sport" });
  await newGroup(id, "judo below", { parent: judo });
  await newGroup(id, "judo below, volleyball", { parent: judo, sport: "volleyboll" });
  await newGroup(id, "same", { sport: "volleyball" });
  await newGroup(id, "none");
  await newGroup(id, "another shipped", { sport: "Soccer" });
  await newGroup(id, "choir", { sport: "Gospel", key: "choir" });
  await newGroup(id, "own", { sport: "Agility", own: cats });
  await newGroup(id, "name taken", { sport: "Dans" });
  await newGroup(other, "judo", { sport: "Judo" });
  await newGroup(other, "judo, archived", { sport: "judo" });
  await t.query("admin", "UPDATE groups SET archived_at = now() WHERE name = 'judo, archived'");
  await newGroup(other, "general", { key: "general" });

  await migrateTexts();
  const after = {
    judo: ["Judo", "Judo"],
    "judo again": ["Judo", "Judo"],
    "judo below": ["Judo", null],
    "judo below, volleyball": ["Volleyboll", "volleyball"],
    same: ["Volleyboll", null],
    none: ["Volleyboll", null],
    "another shipped": ["Fotboll", "football"],
    choir: [null, "choir"],
    own: ["Agility", "Agility"],
    "name taken": ["Dans", "Dans (2)"],
  };
  expect(await sports(id)).toEqual(after);
  expect(await sports(other)).toEqual({
    judo: ["Judo", "Judo"],
    "judo, archived": ["Judo", "Judo"],
    general: [null, "general"],
  });

  const profiles = await t.query<{ club_id: string; name: string; content: { words: unknown } }>(
    "admin",
    `SELECT club_id, name, content FROM activity_profiles WHERE club_id IN ('${id}', '${other}')
     ORDER BY club_id, name`,
  );
  // One for each text and club, all of which the API accepts.
  expect(profiles.rows.map((r) => [r.club_id, r.name])).toEqual([
    [id, "Agility"],
    [id, "Dans"],
    [id, "Dans (2)"],
    [id, "Judo"],
    [id, "Kattklubben"],
    [other, "Judo"],
  ]);
  for (const r of profiles.rows) {
    expect(OwnProfileContentSchema.parse(r.content).name).toBe(r.name);
  }
  // The club's own profile keeps its words in the one made from it.
  expect(profiles.rows[0]!.content.words).toMatchObject({ member: { one: "Katt" } });
  expect(profiles.rows[5]!.content.words).toMatchObject({ leader: { one: "Trener" } });

  // The text itself stays, and a second run changes nothing.
  const texts = await t.query("admin", "SELECT 1 FROM groups WHERE sport = ' Judo '");
  expect(texts.rows).toHaveLength(1);
  await migrateTexts();
  expect(await sports(id)).toEqual(after);
});

it("SQL says the same as the shipped profiles and the message catalogues", async () => {
  const names = (locale: string) =>
    (
      JSON.parse(
        readFileSync(new URL(`../../i18n/messages/${locale}.json`, import.meta.url), "utf8"),
      ) as { profiles: { names: Record<string, string> } }
    ).profiles.names;
  const name = (p: ShippedProfile, locale: string) =>
    p.content.sport ? names(locale)[p.key]! : null;
  const locales = [
    ["sv-SE", "sv"],
    ["en-GB", "en"],
    ["nb-NO", "nb"],
    ["nn", "nb"],
    ["no", "nb"],
    ["de-DE", "en"],
  ] as const;
  for (const p of SHIPPED_PROFILES) {
    for (const [tag, locale] of locales) {
      const { rows } = await t.query<{ sport: string | null; key: string | null }>(
        "admin",
        `SELECT app.shipped_sport_name($1, $2) AS sport,
           app.sport_key(app.shipped_sport_name($1, $2)) AS key`,
        [p.key, tag],
      );
      const sport = name(p, locale);
      expect(rows[0]).toEqual({ sport, key: sport && p.key });
      expect(sportKeyOf(sport)).toBe(sport && p.key);
    }
  }
});
