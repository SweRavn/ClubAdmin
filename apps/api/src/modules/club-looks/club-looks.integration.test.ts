// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look (P3.32, ADR 0092): the variant that follows from what
// the club does, its own colours on every page and on the public one, and
// that no other club sees or changes them.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { ClubLookSettings, MyClubs, PublicSiteSettings } from "@laganda/shared";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, buildPerson, type BuiltClub } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let club: BuiltClub;
let other: BuiltClub;
let member: { id: string };

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  club = await buildClub(s);
  other = await buildClub(s);
  member = await buildPerson(s);
  await s.memberships.addMember(club.ctx, member.id);
  // Before the first request: the API keeps a club's plan for a while.
  await subscribeToFeatures(t, [club.id], ["public_pages"]);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function call(
  person: { id: string },
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa: false })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    });
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
const lookOf = async (person: { id: string }, clubId: string) =>
  (await ok<MyClubs>(person, "GET", "/me/clubs")).clubs.find((c) => c.club.id === clubId)?.club
    .look;
const url = (c: { id: string }, rest = "") => `/clubs/${c.id}/look${rest}`;

describe("the club's own look", () => {
  it("is the variant of what the club does until the club chooses", async () => {
    expect(await lookOf(member, club.id)).toEqual({
      variant: "general",
      primaryColour: null,
      accentColour: null,
      logo: null,
    });
    await t.query("admin", "UPDATE clubs SET profile_key = 'scout_troop' WHERE id = $1", [club.id]);
    const settings = await ok<ClubLookSettings>(club.manager, "GET", url(club));
    expect(settings).toMatchObject({
      chosenVariant: null,
      activityVariant: "scouting",
      look: { variant: "scouting" },
    });
    expect((await lookOf(member, club.id))?.variant).toBe("scouting");
  });

  it("changes for every member, and nothing for another club", async () => {
    const settings = await ok<ClubLookSettings>(club.manager, "PUT", url(club), {
      variant: "water",
      primaryColour: "#FFDD00",
      accentColour: "#1144aa",
    });
    // A pale yellow is not readable as links and buttons on white: said, not refused.
    expect(settings.adjusted).toContain("primary_light");
    expect(await lookOf(member, club.id)).toEqual({
      variant: "water",
      primaryColour: "#ffdd00",
      accentColour: "#1144aa",
      logo: null,
    });
    expect((await lookOf(other.manager, other.id))?.primaryColour).toBeNull();
    expect((await call(other.manager, "GET", url(club))).statusCode).toBe(404);
    expect((await call(other.manager, "PUT", url(club), { variant: "music" })).statusCode).toBe(
      404,
    );
    expect((await call(member, "PUT", url(club), { variant: "music" })).statusCode).toBe(403);
    expect((await call(member, "GET", url(club))).statusCode).toBe(403);
  });

  it("is the same on the public page, whichever page it was chosen on", async () => {
    const site = await ok<PublicSiteSettings>(club.manager, "GET", `/clubs/${club.id}/public-site`);
    expect(site).toMatchObject({ primaryColour: "#ffdd00", accentColour: "#1144aa" });
    await ok(club.manager, "PATCH", `/clubs/${club.id}/public-site`, {
      primaryColour: "#116644",
      accentColour: null,
    });
    expect(await lookOf(member, club.id)).toMatchObject({
      primaryColour: "#116644",
      accentColour: null,
    });
    // The earlier version of the API reads the old columns.
    const old = await t.query(
      "admin",
      "SELECT primary_colour, accent_colour FROM club_public_sites WHERE club_id = $1",
      [club.id],
    );
    expect(old.rows ?? old).toEqual([{ primary_colour: "#116644", accent_colour: null }]);
  });

  it("refuses what is not a colour, and a second colour without a first", async () => {
    expect((await call(club.manager, "PUT", url(club), { primaryColour: "red" })).statusCode).toBe(
      400,
    );
    expect((await call(club.manager, "PUT", url(club), { variant: "chess" })).statusCode).toBe(400);
    const res = await call(other.manager, "PUT", url(other), { accentColour: "#1144aa" });
    expect(res.statusCode).toBe(400);
  });

  it("goes back to the variant, with an audit event and the public page's cache dropped", async () => {
    const id = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO public_pictures (id, club_id, purpose, status, content_type, size, width, height)
       VALUES ($1, $2, 'logo', 'ready', 'image/png', 1, 10, 10)`,
      [id, club.id],
    );
    await t.query("admin", "UPDATE club_looks SET logo_picture_id = $1 WHERE club_id = $2", [
      id,
      club.id,
    ]);
    const settings = await ok<ClubLookSettings>(club.manager, "DELETE", url(club));
    expect(settings).toMatchObject({
      chosenVariant: null,
      look: { variant: "scouting", primaryColour: null, accentColour: null, logo: null },
    });
    const count = async (text: string) => {
      const res = await t.query("admin", text, [club.id]);
      return ((res.rows ?? res) as unknown[]).length;
    };
    expect(await count("SELECT 1 FROM public_pictures WHERE club_id = $1")).toBe(0);
    expect(
      await count("SELECT 1 FROM audit.events WHERE club_id = $1 AND action = 'club.look.removed'"),
    ).toBe(1);
    // Nothing left to remove: nothing recorded.
    await ok(club.manager, "DELETE", url(club));
    expect(
      await count("SELECT 1 FROM audit.events WHERE club_id = $1 AND action = 'club.look.removed'"),
    ).toBe(1);
  });
});
