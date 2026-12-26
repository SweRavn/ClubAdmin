// SPDX-License-Identifier: AGPL-3.0-only
// Public club pages (P3.11, ADR 0077). First the boundary in the database:
// what an anonymous transaction can reach. Then the API: what everyone reads,
// who may be shown, and how soon a change counts.

import { getCountryPack } from "@laganda/country-packs";
import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type ConsentSource,
  groupItemBlock,
  type GroupPublicPage,
  mayBePublished,
  type MyConsents,
  PUBLIC_GROUP_ITEMS,
  PUBLIC_ITEMS,
  PUBLIC_SHOWS,
  PUBLIC_SQUADS,
  type PublicContactList,
  type PublicEventList,
  type PublicGroup,
  type PublicGroupList,
  type PublicSite,
  type PublicSiteSettings,
  publicSiteVersionKey,
  type PublicSquad,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { actor, buildClub, buildPerson, type BuiltClub } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
let t: TestDatabase;
let s: CoreServices;
/** Two instances of the API sharing one Valkey. */
let app: TestApp;
let other: TestApp;
let valkey: Redis;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  valkey = new Redis(VALKEY_URL, { lazyConnect: true });
  await valkey.connect();
  const env = {
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    VALKEY_URL,
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  };
  app = await createTestApp(env);
  other = await createTestApp(env);
});
afterAll(async () => {
  await app?.close();
  await other?.close();
  valkey?.disconnect();
  await t?.drop();
});

const inject = (a: TestApp, options: InjectOptions) =>
  a.app.getHttpAdapter().getInstance().inject(options);
async function call(
  person: { id: string },
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return inject(app, {
    method,
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
    ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
  });
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}
async function refused(status: number, detail: string, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBe(status);
  expect(res.body).toContain(detail);
}
/** As a visitor: no token, no cookie. */
const visit = (slug: string, path: string, a: TestApp = app) =>
  inject(a, { method: "GET", url: `/api/v1/public/clubs/${slug}/${path}` });
async function read<T>(slug: string, path: string, a: TestApp = app): Promise<T> {
  const res = await visit(slug, path, a);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}
const admin = (text: string, values: unknown[] = []) => t.query("admin", text, values);

/** A birth date that makes someone `age` whole years old, well inside the year. */
const bornAt = (age: number): string => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - age);
  d.setUTCDate(d.getUTCDate() - 60);
  return d.toISOString().slice(0, 10);
};

interface Yes {
  source: ConsentSource;
  confirmed?: boolean;
  blocked?: boolean;
}
async function consent(
  clubId: string,
  personId: string,
  purpose: string,
  { source, confirmed = false, blocked = false }: Yes = { source: "self" },
) {
  await admin(
    `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source,
       guardian_confirmed_by_person_id, guardian_confirmed_at, withdrawn_by_guardian_person_id)
     VALUES ($1, $2, $3, 'default:1', $2, $4, CASE WHEN $5 THEN $2::uuid END,
       CASE WHEN $5 THEN now() END, CASE WHEN $6 THEN $2::uuid END)`,
    [clubId, personId, purpose, source, confirmed, blocked],
  );
}

/** A club whose plan has public pages (CI also runs this with billing on). */
async function buildPublicClub(): Promise<BuiltClub> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["public_pages"]);
  return club;
}

/** A club with its page on, everything allowed, and one children's team. */
async function setting(overrides: { on?: boolean } = {}) {
  const club = await buildPublicClub();
  await admin(
    `UPDATE clubs SET consent_purposes = ARRAY['photo_publication', 'name_publication',
       'contact_publication'] WHERE id = $1`,
    [club.id],
  );
  const team = await s.groups.createGroup(club.ctx, {
    name: "Flickor 2014",
    kind: "team",
    birthYearFrom: 2014,
    birthYearTo: 2014,
  });
  const join = async (
    birthDate: string | null,
    fn: "member" | "head_coach" = "member",
    options: { groupId?: string; person?: { id: string } } = {},
  ) => {
    const person =
      options.person ??
      (await buildPerson(s, { givenName: "Elsa", familyName: `Hemlig${uuidv7().slice(-6)}` }));
    if (!options.person) {
      await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [person.id, birthDate]);
    }
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, options.groupId ?? team.id, person.id, fn);
    return person;
  };
  const coach = await join("1980-01-01", "head_coach");
  await ok(club.manager, "PATCH", `/clubs/${club.id}/public-site`, {
    squads: "all",
    groupItems: ["leaders", "squad", "results", "upcoming", "training_times"],
    blocks: ["about", "groups", "open_places", "events", "documents", "contacts"].map((key) => ({
      key,
      shown: true,
    })),
    about: "Vi spelar boll.",
  });
  if (overrides.on !== false) await ok(club.manager, "POST", `/clubs/${club.id}/public-site/on`);
  await ok(coach, "PATCH", `/groups/${team.id}/public-page`, {
    items: ["leaders", "squad", "results", "upcoming"],
  });
  return { club, team, coach, join, slug: "flickor-2014" };
}
const squadNames = async (club: BuiltClub, slug: string) =>
  (await read<PublicSquad>(club.slug, `groups/${slug}/squad`)).players.map((p) => p.name);

describe("the database's boundary", () => {
  const anonymous = <T>(work: Parameters<typeof t.db.withActor<T>>[1]) =>
    t.db.withActor({ actorKind: "anonymous" }, work);

  it("an anonymous transaction sees no club, person, consent or setting, before and after a function", async () => {
    const { club } = await setting();
    await anonymous(async (tx) => {
      const nothing = async () => {
        for (const table of [
          "people",
          "clubs",
          "consents",
          "club_memberships",
          "group_memberships",
          "groups",
          "club_public_sites",
          "group_public_settings",
          "public_marks",
          "public_contacts",
          "public_pictures",
          "events",
          "activities",
        ]) {
          const { rows } = await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`,
          );
          expect(rows[0]!.n, table).toBe(0);
        }
      };
      await nothing();
      for (const f of [
        sql`app.public_club(${club.slug})`,
        sql`app.public_site(${club.id})`,
        sql`app.public_groups(${club.id}, NULL)`,
        sql`app.public_squad(${club.id}, 'flickor-2014')`,
        sql`app.public_leaders(${club.id}, 'flickor-2014')`,
        sql`app.public_results(${club.id}, 'flickor-2014', 5)`,
        sql`app.public_upcoming(${club.id}, 'flickor-2014', 5)`,
        sql`app.public_training_times(${club.id}, 'flickor-2014')`,
        sql`app.public_events(${club.id}, NULL, NULL, 5)`,
        sql`app.public_contacts(${club.id}, NULL)`,
        sql`app.public_site_documents(${club.id}, 5)`,
        sql`app.public_privacy_policy(${club.id})`,
        sql`(SELECT count(*) FROM app.publishable_people(${club.id}, 'name_publication'))`,
      ]) {
        await tx.execute(sql`SELECT ${f}`);
        const { rows } = await tx.execute<{ club: string; lookup: string }>(sql`
          SELECT coalesce(current_setting('app.club_id', true), '') AS club,
            coalesce(current_setting('app.lookup', true), '') AS lookup`);
        expect(rows[0]).toEqual({ club: "", lookup: "" });
      }
      await nothing();
      // It can write nothing either.
      const { rows } = await tx.execute(
        sql`UPDATE club_public_sites SET turned_on_at = now() RETURNING id`,
      );
      expect(rows).toEqual([]);
    });
  });

  it("the function that opens a club is not for the application", async () => {
    const { club } = await setting();
    await expect(
      anonymous((tx) => tx.execute(sql`SELECT app.public_scope(${club.id})`)),
    ).rejects.toThrow();
  });

  it("gives nothing of a club whose page is off, suspended or unknown", async () => {
    const off = await setting({ on: false });
    const suspended = await setting();
    await admin("UPDATE clubs SET access_state = 'suspended' WHERE id = $1", [suspended.club.id]);
    const person = await off.join(bornAt(30));
    await consent(off.club.id, person.id, "name_publication");
    for (const id of [off.club.id, suspended.club.id, uuidv7()]) {
      await anonymous(async (tx) => {
        const { rows } = await tx.execute<Record<string, unknown>>(sql`
          SELECT app.public_site(${id}) AS site, app.public_groups(${id}, NULL) AS groups,
            app.public_squad(${id}, 'flickor-2014') AS squad,
            app.public_contacts(${id}, NULL) AS contacts,
            app.public_events(${id}, NULL, NULL, 5) AS events,
            app.public_privacy_policy(${id}) AS policy,
            (SELECT count(*)::int FROM app.publishable_people(${id}, 'name_publication')) AS people`);
        expect(rows[0]).toEqual({
          site: null,
          groups: null,
          squad: null,
          contacts: null,
          events: null,
          policy: null,
          people: 0,
        });
      });
    }
    await anonymous(async (tx) => {
      const { rows } = await tx.execute<{ a: unknown; b: unknown }>(sql`
        SELECT app.public_club(${off.club.slug}) AS a, app.public_club(${suspended.club.slug}) AS b`);
      expect(rows[0]).toEqual({ a: null, b: null });
    });
  });

  it("a member's own context opens no other club", async () => {
    const a = await setting({ on: false });
    const b = await setting({ on: false });
    const person = await b.join(bornAt(30));
    await consent(b.club.id, person.id, "name_publication");
    await t.db.withTenant(a.club.ctx, async (tx) => {
      const { rows } = await tx.execute<Record<string, unknown>>(sql`
        SELECT app.public_site(${b.club.id}) AS theirs, app.public_site(${a.club.id}) IS NOT NULL AS own,
          (SELECT count(*)::int FROM app.publishable_people(${b.club.id}, 'name_publication')) AS people,
          current_setting('app.club_id') AS club`);
      expect(rows[0]).toEqual({ theirs: null, own: true, people: 0, club: a.club.id });
    });
  });

  it("publishable_people is the rule of mayBePublished, for every age and yes", async () => {
    const { club } = await setting();
    const pack = getCountryPack("SE");
    const rules = [
      { country: "SE", rules: pack.ageRules },
      { country: "NO", rules: getCountryPack("NO").ageRules },
    ];
    const { rows: ages } = await t.db.withActor({ actorKind: "anonymous" }, (tx) =>
      tx.execute<Record<string, number>>(sql`
        SELECT a.* FROM unnest(ARRAY['SE', 'NO']) c, app.publication_ages(c) a`),
    );
    expect(ages).toEqual(
      rules.map(({ rules: r }) => ({
        consent_age: r.consentAge,
        publication_age: r.publicationAge,
        adult_age: r.adultAge,
      })),
    );

    const sources: ConsentSource[] = ["self", "guardian", "club_record"];
    const cases = [null, 8, 12, 13, 15, 16, 17, 18, 40].flatMap((age) =>
      sources.flatMap((source) =>
        [false, true].flatMap((confirmed) =>
          [false, true].map((blocked) => ({ id: uuidv7(), age, source, confirmed, blocked })),
        ),
      ),
    );
    // One statement per table: hundreds of single ones take half a minute in CI.
    const given = JSON.stringify(
      cases.map((c) => ({ ...c, born: c.age === null ? null : bornAt(c.age) })),
    );
    const from = `FROM jsonb_to_recordset($1::jsonb)
      AS c (id uuid, born date, source text, confirmed boolean, blocked boolean)`;
    await admin(
      `INSERT INTO people (id, given_name, family_name, birth_date)
       SELECT c.id, 'Ada', 'Bok', c.born ${from}`,
      [given],
    );
    await admin(`INSERT INTO club_profiles (club_id, person_id) SELECT $2::uuid, c.id ${from}`, [
      given,
      club.id,
    ]);
    await admin(
      `INSERT INTO club_memberships (club_id, person_id, status, membership_type)
       SELECT $2::uuid, c.id, 'active', 'active' ${from}`,
      [given, club.id],
    );
    await admin(
      `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source,
         guardian_confirmed_by_person_id, guardian_confirmed_at, withdrawn_by_guardian_person_id)
       SELECT $2::uuid, c.id, p.purpose, 'default:1', c.id, c.source,
         CASE WHEN c.confirmed THEN c.id END, CASE WHEN c.confirmed THEN now() END,
         CASE WHEN c.blocked THEN c.id END
       ${from} CROSS JOIN (VALUES ('name_publication'), ('contact_publication')) p (purpose)`,
      [given, club.id],
    );
    for (const { country, rules: ageRules } of rules) {
      await admin("UPDATE clubs SET country = $2 WHERE id = $1", [club.id, country]);
      for (const purpose of ["name_publication", "contact_publication"] as const) {
        const { rows } = await anonymous((tx) =>
          tx.execute<{ person_id: string; family_name: string | null; child: boolean }>(sql`
            SELECT person_id, family_name, child FROM app.publishable_people(${club.id}, ${purpose})`),
        );
        const shown = new Map(rows.map((r) => [r.person_id, r]));
        for (const c of cases) {
          const expected = mayBePublished(
            {
              protected: false,
              inClub: true,
              age: c.age,
              consent: {
                source: c.source,
                guardianConfirmed: c.confirmed,
                withdrawnByGuardian: c.blocked,
              },
            },
            purpose,
            ageRules,
          );
          const label = JSON.stringify({ country, purpose, ...c });
          expect(shown.has(c.id), label).toBe(expected);
          const row = shown.get(c.id);
          if (row) {
            expect(row.child, label).toBe(c.age === null || c.age < 18);
            expect(row.family_name, label).toBe(row.child ? null : "Bok");
          }
        }
      }
    }
  });

  it("nobody is publishable when protected by either flag, gone, merged, erased or withdrawn", async () => {
    const { club } = await setting();
    const make = async () => {
      const p = await buildPerson(s);
      await s.memberships.addMember(club.ctx, p.id);
      await consent(club.id, p.id, "name_publication");
      return p.id;
    };
    const publishable = async () => {
      const { rows } = await anonymous((tx) =>
        tx.execute<{ person_id: string }>(
          sql`SELECT person_id FROM app.publishable_people(${club.id}, 'name_publication')`,
        ),
      );
      return rows.map((r) => r.person_id).sort();
    };
    const changes: Record<string, string> = {
      "global flag": "UPDATE people SET protected_identity = true WHERE id = $1",
      "club flag": "UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1",
      left: "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1",
      deceased: "UPDATE people SET deceased_at = current_date WHERE id = $1",
      anonymised: "UPDATE people SET anonymized_at = now() WHERE id = $1",
      withdrawn:
        "UPDATE consents SET revoked_at = now(), revoked_reason = 'withdrawn' WHERE person_id = $1",
    };
    const stays = await make();
    for (const [name, change] of Object.entries(changes)) {
      const id = await make();
      expect(await publishable(), name).toEqual([id, stays].sort());
      await admin(change, [id]);
      expect(await publishable(), name).toEqual([stays]);
    }
  });

  it("what a group shows is the rule of groupItemBlock", async () => {
    const { club, team } = await setting();
    const adults = await s.groups.createGroup(club.ctx, { name: "Herr", kind: "team" });
    await admin("UPDATE group_public_settings SET items = $2 WHERE club_id = $1", [
      club.id,
      [...PUBLIC_GROUP_ITEMS],
    ]);
    for (const squads of PUBLIC_SQUADS) {
      for (const shows of PUBLIC_SHOWS) {
        for (const allowed of [[], ["squad"], [...PUBLIC_GROUP_ITEMS]]) {
          await admin("UPDATE clubs SET public_squads = $2 WHERE id = $1", [club.id, squads]);
          await admin("UPDATE group_public_settings SET shows = $2 WHERE club_id = $1", [
            club.id,
            shows,
          ]);
          await admin("UPDATE club_public_sites SET group_items = $2 WHERE club_id = $1", [
            club.id,
            allowed,
          ]);
          const { rows } = await t.db.withTenant(club.ctx, (tx) =>
            tx.execute<{ group_id: string; items: string[]; childrens: boolean }>(
              sql`SELECT group_id, items, childrens FROM app.public_group_states(${club.id})`,
            ),
          );
          for (const [id, childrens] of [
            [team.id, true],
            [adults.id, false],
          ] as const) {
            const state = rows.find((r) => r.group_id === id)!;
            expect(state.childrens).toBe(childrens);
            expect(
              state.items.sort(),
              JSON.stringify({ squads, shows, allowed, childrens }),
            ).toEqual(
              PUBLIC_GROUP_ITEMS.filter(
                (item) => groupItemBlock(item, { allowed, squads, childrens, shows }) === null,
              ).sort(),
            );
          }
        }
      }
    }
  });
});

describe("the page", () => {
  it("off, never turned on, unknown and suspended are the same answer; the preview shows it", async () => {
    const { club } = await setting({ on: false });
    const never = await buildPublicClub();
    const bodies = new Set<string>();
    for (const slug of [club.slug, never.slug, "no-such-club"]) {
      for (const path of ["site", "groups", "groups/flickor-2014", "events", "contacts"]) {
        const res = await visit(slug, path);
        expect(res.statusCode, `${slug} ${path}`).toBe(404);
        const { instance: _i, requestId: _r, ...problem } = res.json<Record<string, unknown>>();
        bodies.add(JSON.stringify(problem));
      }
    }
    expect(bodies.size).toBe(1);

    const preview = await ok<PublicSite>(
      club.manager,
      "GET",
      `/clubs/${club.id}/public-site/preview`,
    );
    await ok(club.manager, "POST", `/clubs/${club.id}/public-site/on`);
    expect(await read<PublicSite>(club.slug, "site")).toEqual(preview);
    expect(preview.blocks.map((b) => b.key)).toEqual(["about", "groups"]);
    await refused(
      409,
      "public_site_off",
      never.manager,
      "GET",
      `/clubs/${never.id}/public-site/preview`,
    );

    // Off again: gone at the next request, on both instances.
    await read(club.slug, "site", other);
    await ok(club.manager, "POST", `/clubs/${club.id}/public-site/off`);
    expect((await visit(club.slug, "site")).statusCode).toBe(404);
    expect((await visit(club.slug, "site", other)).statusCode).toBe(404);
    const { rows } = await admin(
      `SELECT action FROM audit.events WHERE club_id = $1 AND action LIKE 'public_site.turned%'
       ORDER BY id`,
      [club.id],
    );
    expect(rows.map((r) => (r as { action: string }).action)).toEqual([
      "public_site.turned_on",
      "public_site.turned_off",
    ]);
  });

  it("each of the switches alone hides a team's item", async () => {
    const { club, team, slug } = await setting();
    const player = await buildPerson(s, { givenName: "Vera", familyName: "Vuxen" });
    await s.memberships.addMember(club.ctx, player.id);
    await s.memberships.addToGroup(club.ctx, team.id, player.id, "member");
    await consent(club.id, player.id, "name_publication");
    const field = {
      leaders: "leaders",
      results: "results",
      upcoming: "upcoming",
      training_times: "trainingTimes",
    } as const;
    // Posts of the team, each kind a switch of its own.
    for (const kind of ["match_report", "blog"]) {
      await admin(
        `INSERT INTO public_posts (id, club_id, group_id, kind, title, body, status, published_at, slug)
         VALUES ($1, $2, $3, $4, $4, 'Text', 'published', now(), $5)`,
        [uuidv7(), club.id, team.id, kind, kind.replace("_", "-")],
      );
    }
    const items = PUBLIC_GROUP_ITEMS.filter((i) => PUBLIC_ITEMS[i].available);
    const shown = async (item: (typeof items)[number]) => {
      if (item === "squad")
        return (await visit(club.slug, `groups/${slug}/squad`)).statusCode === 200;
      if (item === "match_reports" || item === "blog") {
        const kind = item === "blog" ? "blog" : "match-report";
        const list = await visit(club.slug, "posts");
        const listed = list.body.includes(`"slug":"${kind}"`);
        expect((await visit(club.slug, `posts/${kind}`)).statusCode === 200).toBe(listed);
        return listed;
      }
      const res = await visit(club.slug, `groups/${slug}`);
      return res.statusCode === 200 && res.json<PublicGroup>()[field[item]] !== null;
    };
    await admin(
      `UPDATE club_public_sites SET blocks = '[{"key":"news","shown":true},{"key":"groups","shown":true}]',
         group_items = '{leaders,squad,results,upcoming,training_times,match_reports,blog}'
       WHERE club_id = $1`,
      [club.id],
    );
    for (const item of items) {
      await admin("UPDATE group_public_settings SET items = $2, shows = $3 WHERE group_id = $1", [
        team.id,
        [item],
        item === "training_times" ? "times" : "names",
      ]);
      const bump = () => valkey.incr(publicSiteVersionKey(club.id));
      await bump();
      expect(await shown(item), item).toBe(true);
      const switches: [string, string, string][] = [
        [
          "the page",
          "UPDATE club_public_sites SET turned_on_at = NULL WHERE club_id = $1",
          "UPDATE club_public_sites SET turned_on_at = now() WHERE club_id = $1",
        ],
        [
          "the club's list",
          "UPDATE club_public_sites SET group_items = '{}' WHERE club_id = $1",
          `UPDATE club_public_sites SET group_items = '{leaders,squad,results,upcoming,training_times,match_reports,blog}'
           WHERE club_id = $1`,
        ],
        [
          "the team's list",
          "UPDATE group_public_settings SET items = '{}' WHERE club_id = $1",
          `UPDATE group_public_settings SET items = '{${item}}' WHERE club_id = $1`,
        ],
        [
          "the group's mark",
          `INSERT INTO public_marks (club_id, item, source_id, shown)
           SELECT club_id, 'groups', group_id, false FROM group_public_settings WHERE club_id = $1`,
          "DELETE FROM public_marks WHERE club_id = $1",
        ],
      ];
      for (const [name, off, on] of switches) {
        await admin(off, [club.id]);
        await bump();
        expect(await shown(item), `${item}: ${name}`).toBe(false);
        await admin(on, [club.id]);
        await bump();
        expect(await shown(item), `${item}: ${name} on`).toBe(true);
      }
    }
  });

  it("a children's team shows names or times, and only what the club allows", async () => {
    const { club, team, coach, join } = await setting();
    const page = `/groups/${team.id}/public-page`;
    // The group says who gets a link to the page: its leader, not a member.
    const says = async (person: { id: string }) =>
      (await ok<{ canManagePublicPage?: boolean }>(person, "GET", `/groups/${team.id}`))
        .canManagePublicPage;
    expect(await says(coach)).toBe(true);
    expect(await says(await join("1985-05-05"))).toBe(false);
    await refused(409, "public_names_or_times", coach, "PATCH", page, {
      items: ["squad", "training_times"],
    });
    const after = await ok<GroupPublicPage>(coach, "PATCH", page, { shows: "times" });
    expect(after.items.filter((i) => i.on).map((i) => i.key)).not.toContain("squad");
    await ok(coach, "PATCH", page, { items: ["training_times"] });
    await ok(club.manager, "PATCH", `/clubs/${club.id}/public-site`, { groupItems: ["squad"] });
    await refused(409, "public_item_not_allowed", coach, "PATCH", page, {
      items: ["results"],
    });
    await ok(club.manager, "PATCH", `/clubs/${club.id}/public-site`, { squads: "adults" });
    await refused(409, "public_squads_not_allowed", coach, "PATCH", page, {
      items: ["squad"],
      shows: "names",
    });
  });
});

describe("people", () => {
  it("a mixed squad shows first names of children, full names of adults, and nobody else", async () => {
    const { club, team, coach, join, slug } = await setting();
    const named = async (name: string, birthDate: string | null, yes?: Yes) => {
      const p = await join(birthDate);
      await admin("UPDATE people SET given_name = $2 WHERE id = $1", [p.id, name]);
      if (yes) await consent(club.id, p.id, "name_publication", yes);
      return p;
    };
    await named("Barn", bornAt(10), { source: "guardian" });
    await named("Tonaring", bornAt(14), { source: "self", confirmed: true });
    await named("Sexton", bornAt(16), { source: "self" });
    const adult = await named("Vuxen", bornAt(20), { source: "self" });
    // None of these.
    await named("Ingetja", bornAt(10));
    await named("Endastegetja", bornAt(14), { source: "self" });
    await named("Endastforalderns", bornAt(14), { source: "guardian" });
    await named("Okandalder", null, { source: "self" });
    const club1 = await named("Skyddadklubb", bornAt(30), { source: "self" });
    const global = await named("Skyddadglobal", bornAt(30), { source: "self" });
    const left = await named("Slutat", bornAt(30), { source: "self" });
    await admin("UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1", [
      club1.id,
    ]);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [global.id]);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [left.id]);
    await valkey.incr(publicSiteVersionKey(club.id));
    const names = await squadNames(club, slug);
    expect(names.map((n) => n.split(" ")[0]).sort()).toEqual(
      ["Barn", "Sexton", "Tonaring", "Vuxen"].sort(),
    );
    const { rows } = await admin("SELECT family_name FROM people WHERE id = $1", [adult.id]);
    expect(names).toContain(`Vuxen ${(rows[0] as { family_name: string }).family_name}`);
    expect(names).toContain("Barn");
    // Eleven are in the team; that some are missing is told to the leaders only.
    const page = await ok<GroupPublicPage>(coach, "GET", `/groups/${team.id}/public-page`);
    expect(page.squad).toEqual({ shown: 4, total: 10 });
    const squad = await read<PublicSquad>(club.slug, `groups/${slug}/squad`);
    expect(Object.keys(squad).sort()).toEqual(["group", "indexed", "players"]);
    expect(squad.indexed).toBe(false);
  });

  it("no public answer holds a child's family name, a birth year of a person, an ID or a personal contact", async () => {
    const { club, team, coach, join, slug } = await setting();
    const secret = await join("2012-02-03");
    await admin(
      "UPDATE people SET family_name = 'Hemligson', phone = '+46701234567' WHERE id = $1",
      [secret.id],
    );
    await consent(club.id, secret.id, "name_publication", { source: "guardian", confirmed: true });
    await admin("UPDATE consents SET source = 'self' WHERE person_id = $1", [secret.id]);
    await consent(club.id, coach.id, "contact_publication");
    await admin("UPDATE people SET phone = '+46707654321', given_name = 'Tove' WHERE id = $1", [
      coach.id,
    ]);
    const { rows: roles } = await admin(
      "SELECT id FROM roles WHERE club_id = $1 AND template_key = 'head_coach'",
      [club.id],
    );
    await ok(club.manager, "POST", `/clubs/${club.id}/public-contacts`, {
      groupId: team.id,
      roleId: (rows0(roles) as { id: string }).id,
      email: "p2012@club.example",
    });
    await refused(
      400,
      "public_contact_role_invalid",
      club.manager,
      "POST",
      `/clubs/${club.id}/public-contacts`,
      { roleId: (rows0(roles) as { id: string }).id },
    );
    const start = new Date(Date.now() + 5 * 86_400_000);
    await s.activities.createActivity(actor(coach.id, club.id), team.id, {
      kind: "match",
      title: "Match för Hemligson",
      opponent: "IK Motstånd",
      notes: "Hemligson kör",
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
    });
    const { rows: ids } = await admin(
      "SELECT person_id::text AS id FROM club_profiles WHERE club_id = $1",
      [club.id],
    );
    const answers: string[] = [];
    for (const path of [
      "site",
      "groups",
      `groups/${slug}`,
      `groups/${slug}/squad`,
      "events",
      "contacts",
      "privacy-policy",
    ]) {
      const res = await visit(club.slug, path);
      if (path !== "privacy-policy") expect(res.statusCode, path).toBe(200);
      expect(res.headers["set-cookie"]).toBeUndefined();
      answers.push(res.body);
    }
    const all = answers.join("\n");
    expect(all).toContain("Elsa");
    expect(all).toContain("Tove");
    expect(all).toContain("IK Motstånd");
    expect(all).toContain("p2012@club.example");
    for (const hidden of [
      "Hemligson",
      "2012-02-03",
      "+46701234567",
      "+46707654321",
      ...ids.map((r) => (r as { id: string }).id),
    ]) {
      expect(all).not.toContain(hidden);
    }
    // Names and a coming time are never told together of a children's team.
    const group = await read<PublicGroup>(club.slug, `groups/${slug}`);
    expect(group.upcoming).toEqual([
      expect.objectContaining({ opponent: "IK Motstånd", startsAt: null, place: null }),
    ]);
    expect(group.trainingTimes).toBeNull();
    expect(group.hasSquad).toBe(true);
    expect(group.leaders?.[0]?.people[0]?.name).toMatch(/^Tove Hemlig/);
  });

  it("a withdrawn consent and a protected identity are gone at the next request, on two instances", async () => {
    const { club, join, slug } = await setting();
    const p = await join(bornAt(30));
    const q = await join(bornAt(30));
    await admin("UPDATE people SET given_name = 'Kvar' WHERE id = $1", [q.id]);
    const give = (person: { id: string }) =>
      ok(person, "PUT", `/people/${person.id}/consents/name_publication?clubId=${club.id}`, {
        textVersion: "default:1",
      });
    await give(p);
    await give(q);
    const both = async () => [
      await read<PublicSquad>(club.slug, `groups/${slug}/squad`, app),
      await read<PublicSquad>(club.slug, `groups/${slug}/squad`, other),
    ];
    for (const squad of await both()) expect(squad.players).toHaveLength(2);
    await ok(p, "DELETE", `/people/${p.id}/consents/name_publication?clubId=${club.id}`);
    for (const squad of await both()) expect(squad.players).toHaveLength(1);
    await ok(q, "PUT", `/people/${q.id}/protection`, { protected: true });
    for (const squad of await both()) expect(squad.players).toHaveLength(0);
  });

  it("without the invalidation an answer lives at most a minute", async () => {
    const { club, slug } = await setting();
    await read(club.slug, `groups/${slug}/squad`);
    const keys = await valkey.keys(`public:${club.id}:1:*`);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const ttl = await valkey.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60);
    }
  });
});

describe("the second yes", () => {
  async function family(age: number) {
    const { club, team, slug } = await setting();
    const parent = await buildPerson(s);
    const second = await buildPerson(s);
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName: "Alva",
      familyName: "Tonår",
      birthDate: bornAt(age),
    });
    const { token } = await s.guardianships.inviteCoGuardian(actor(parent.id), {
      wardPersonId: child.id,
      email: second.email!,
    });
    await s.guardianships.acceptInvitation(actor(second.id), token);
    await s.memberships.addMember(club.ctx, child.id);
    await s.memberships.addToGroup(club.ctx, team.id, child.id, "member");
    const url = `/people/${child.id}/consents/name_publication`;
    const q = `?clubId=${club.id}`;
    const give = (who: { id: string }) =>
      [who, "PUT", `${url}${q}`, { textVersion: "default:1" }] as const;
    const confirm = (who: { id: string }) => [who, "POST", `${url}/confirm${q}`] as const;
    const withdraw = (who: { id: string }) => [who, "DELETE", `${url}${q}`] as const;
    // The child's own login.
    await s.accounts.createAccount(actor(child.id), {
      email: `child-${child.id.slice(-8)}@example.test`,
      emailVerifiedAt: new Date(),
    });
    const names = () => squadNames(club, slug);
    return { club, parent, second, child, give, confirm, withdraw, names };
  }

  it("at 14 the child and a guardian both say yes", async () => {
    const f = await family(14);
    expect((await call(...f.give(f.parent))).body).toContain("consent_age_required");
    await ok(...f.give(f.child));
    expect(await f.names()).toEqual([]);
    const mine = await ok<MyConsents>(f.parent, "GET", "/me/consents");
    const status = mine.clubs[0]!.people.find((p) => p.person.id === f.child.id)!.purposes.find(
      (p) => p.purpose === "name_publication",
    )!;
    expect(status).toMatchObject({ waitingFor: "guardian", mayConfirm: true });
    await refused(409, "consent_confirmation_not_needed", ...f.confirm(f.child));
    await ok(...f.confirm(f.parent));
    await ok(...f.confirm(f.second)); // Again changes nothing.
    expect(await f.names()).toEqual(["Alva"]);
    const { rows } = await admin(
      `SELECT count(*)::int AS n FROM audit.events e JOIN consents c ON c.id = e.resource_id
       WHERE e.action = 'consent.guardian_confirmed' AND c.person_id = $1`,
      [f.child.id],
    );
    expect(rows[0]).toEqual({ n: 1 });
  });

  it("after one guardian's no the other cannot say yes; the one who said no can", async () => {
    const f = await family(10);
    await ok(...f.give(f.parent));
    expect(await f.names()).toEqual(["Alva"]);
    await ok(...f.withdraw(f.second));
    expect(await f.names()).toEqual([]);
    await refused(409, "consent_withdrawn_by_guardian", ...f.give(f.parent));
    await refused(
      409,
      "consent_withdrawn_by_guardian",
      f.club.manager,
      "PUT",
      `/people/${f.child.id}/consents/name_publication?clubId=${f.club.id}`,
      { textVersion: "default:1", clubNote: "pappersblankett" },
    );
    await ok(...f.give(f.second));
    expect(await f.names()).toEqual(["Alva"]);
  });

  it("a guardian's no holds over the child's own yes until that guardian says yes", async () => {
    const f = await family(16);
    await ok(...f.give(f.child));
    expect(await f.names()).toEqual(["Alva"]);
    await ok(...f.withdraw(f.parent));
    await ok(...f.give(f.child));
    expect(await f.names()).toEqual([]);
    await refused(409, "consent_withdrawn_by_guardian", ...f.confirm(f.second));
    await ok(...f.confirm(f.parent));
    expect(await f.names()).toEqual(["Alva"]);
  });

  it("a guardian's yes from before 13 stands beside the child's own later", async () => {
    const f = await family(12);
    await ok(...f.give(f.parent));
    expect(await f.names()).toEqual(["Alva"]);
    await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [f.child.id, bornAt(13)]);
    await valkey.incr(publicSiteVersionKey(f.club.id));
    expect(await f.names()).toEqual([]);
    await ok(...f.give(f.child));
    expect(await f.names()).toEqual(["Alva"]);
  });
});

describe("results, events and marks", () => {
  it("a finished match with a score is a result, and the team can hide it", async () => {
    const { club, team, coach, slug } = await setting();
    const start = new Date(Date.now() - 2 * 86_400_000);
    const { activity: match } = await s.activities.createActivity(
      actor(coach.id, club.id),
      team.id,
      {
        kind: "match",
        title: "Match",
        opponent: "IK Motstånd",
        homeAway: "home",
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    );
    await admin(
      `INSERT INTO match_records (club_id, activity_id, group_id, format, formation, status,
         finished_at, result)
       VALUES ($1, $2, $3, '{}', '{}', 'finished', now(),
         '{"own": 2, "opponent": 1, "sets": null}')`,
      [club.id, match.id, team.id],
    );
    await valkey.incr(publicSiteVersionKey(club.id));
    const results = async () => (await read<PublicGroup>(club.slug, `groups/${slug}`)).results;
    expect(await results()).toMatchObject([
      { opponent: "IK Motstånd", homeAway: "home", score: { own: 2, opponent: 1 }, sets: null },
    ]);
    const mark = `/clubs/${club.id}/public-marks/results/${match.id}`;
    expect(await ok(coach, "GET", mark)).toMatchObject({ shown: true });
    await ok(coach, "PUT", mark, { shown: false });
    expect(await results()).toEqual([]);
  });

  it("an event is public only when marked, by those who manage its group or the club's page", async () => {
    const { club, team, coach } = await setting();
    const outside = await s.groups.createGroup(club.ctx, { name: "Annat lag", kind: "team" });
    const otherCoach = await buildPerson(s);
    await s.memberships.addMember(club.ctx, otherCoach.id);
    await s.memberships.addToGroup(club.ctx, outside.id, otherCoach.id, "head_coach");
    const start = new Date(Date.now() + 5 * 86_400_000);
    const make = (audience: "club" | "groups") =>
      s.events.createEvent(club.ctx, {
        title: `Läger ${audience}`,
        description: "Ta med vatten",
        audience,
        ...(audience === "groups" ? { groupIds: [team.id] } : {}),
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
        publish: true,
      });
    const { event: own } = await make("groups");
    const { event: clubs } = await make("club");
    const events = async () => (await read<PublicEventList>(club.slug, "events")).items;
    expect(await events()).toEqual([]);
    const mark = (id: string) => `/clubs/${club.id}/public-marks/events/${id}`;
    expect((await call(otherCoach, "PUT", mark(own.id), { shown: true })).statusCode).toBe(403);
    expect((await call(coach, "PUT", mark(clubs.id), { shown: true })).statusCode).toBe(403);
    expect((await call(coach, "PUT", mark(uuidv7()), { shown: true })).statusCode).toBe(404);
    await ok(coach, "PUT", mark(own.id), { shown: true });
    await ok(club.manager, "PUT", mark(clubs.id), { shown: true });
    const shown = await events();
    expect(shown).toHaveLength(2);
    // The children's team shows names, so its event tells only the day.
    expect(shown.find((e) => e.id === own.id)).toMatchObject({ startsAt: null, description: null });
    expect(shown.find((e) => e.id === clubs.id)!.startsAt).not.toBeNull();
    const first = await read<PublicEventList>(club.slug, "events?limit=1");
    expect(first.nextCursor).toBe(first.items[0]!.id);
    const next = await read<PublicEventList>(
      club.slug,
      `events?limit=1&cursor=${first.nextCursor}`,
    );
    expect([...first.items, ...next.items]).toEqual(shown);
    expect(next.nextCursor).toBeNull();
  });

  it("another club's things cannot be marked, and its page is untouched", async () => {
    const a = await setting();
    const b = await setting();
    const res = await call(
      a.club.manager,
      "PUT",
      `/clubs/${a.club.id}/public-marks/groups/${b.team.id}`,
      { shown: false },
    );
    expect(res.statusCode).toBe(404);
    expect((await read<PublicGroupList>(b.club.slug, "groups")).items).toHaveLength(1);
    // B's team is not found on A's address.
    await admin("UPDATE group_public_settings SET slug = 'bara-b' WHERE group_id = $1", [
      b.team.id,
    ]);
    expect((await visit(a.club.slug, "groups/bara-b")).statusCode).toBe(404);
  });
});

describe("settings", () => {
  it("contacts name the holders who said yes, and follow the role", async () => {
    const { club } = await setting();
    const { rows } = await admin(
      "SELECT id FROM roles WHERE club_id = $1 AND template_key = 'club_manager'",
      [club.id],
    );
    await ok(club.manager, "POST", `/clubs/${club.id}/public-contacts`, {
      roleId: (rows0(rows) as { id: string }).id,
      email: "ordforande@club.example",
    });
    const contacts = () => read<PublicContactList>(club.slug, "contacts");
    expect((await contacts()).items).toMatchObject([
      { role: { key: "club_manager" }, people: [], email: "ordforande@club.example" },
    ]);
    await consent(club.id, club.manager.id, "contact_publication");
    await valkey.incr(publicSiteVersionKey(club.id));
    expect((await contacts()).items[0]!.people).toHaveLength(1);
  });

  it("says what is missing and which colours were made readable", async () => {
    const club = await buildPublicClub();
    const before = await ok<PublicSiteSettings>(
      club.manager,
      "GET",
      `/clubs/${club.id}/public-site`,
    );
    expect(before).toMatchObject({
      on: false,
      squads: "none",
      groupItems: [],
      purposesNotAsked: ["name_publication", "contact_publication"],
    });
    const after = await ok<PublicSiteSettings>(
      club.manager,
      "PATCH",
      `/clubs/${club.id}/public-site`,
      { primaryColour: "#FFDD00", squads: "all" },
    );
    expect(after).toMatchObject({
      primaryColour: "#ffdd00",
      adjusted: ["primary"],
      squads: "all",
    });
    const { rows } = await admin("SELECT public_squads FROM clubs WHERE id = $1", [club.id]);
    expect(rows[0]).toEqual({ public_squads: "all" });
  });
});

function rows0<T>(rows: readonly T[]): T {
  return rows[0]!;
}
