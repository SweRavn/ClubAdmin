// SPDX-License-Identifier: AGPL-3.0-only
// Posts and pictures of the public pages (P3.11 part B, ADR 0077) through the
// API: who writes, sends in, approves and takes away; that a picture with
// somebody who has not said yes is served to nobody; reports; and that what
// is taken away is gone at the next request, cached or not. What the worker
// decides (public_posts:check) has its own tests; here its results are
// written as it leaves them.

import { getCountryPack } from "@laganda/country-packs";
import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  type ConsentSource,
  mentionToken,
  type Post,
  type PostList,
  type PostPictureUpload,
  PUBLIC_POST_PICTURE_SIZES,
  type PublicAppearanceList,
  type PublicGroup,
  publicPictureKey,
  type PublicPost,
  type PublicPostList,
  type PublicReportReceipt,
  type PublicSite,
  publicSiteVersionKey,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { actor, buildClub, buildFamily, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

loadEnvFiles();
const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
const S3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const config = objectStorageConfig(S3);
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);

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
    ...S3,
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
type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
async function call(person: { id: string }, method: Method, url: string, body?: unknown) {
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
  return res.json<T>();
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
/** An address nobody has used: the counters outlive a run of the tests. */
const address = () => {
  const hex = uuidv7().replaceAll("-", "").slice(-8);
  return `2001:db8:${hex.slice(0, 4)}:${hex.slice(4)}::1`;
};
/** Each report from an address of its own: five an hour are allowed from one. */
const report = (slug: string, body: Record<string, unknown>, from = address()) =>
  inject(app, {
    method: "POST",
    url: `/api/v1/public/clubs/${slug}/reports`,
    remoteAddress: from,
    payload: { reason: "me_or_my_child", ...body },
  });
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;
/** What an outbox handler does after a change made here with SQL. */
const changed = (clubId: string) => valkey.incr(publicSiteVersionKey(clubId));

const bornAt = (age: number): string => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - age);
  d.setUTCDate(d.getUTCDate() - 60);
  return d.toISOString().slice(0, 10);
};
const consent = (
  clubId: string,
  personId: string,
  purpose: "photo_publication" | "name_publication",
  source: ConsentSource = "guardian",
) =>
  admin(
    `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source)
     VALUES ($1, $2, $3, 'default:1', $2, $4)`,
    [clubId, personId, purpose, source],
  );

/** A club with its page on, its posts shown and a children's team. */
async function setting({ memberPosts = false }: { memberPosts?: boolean } = {}) {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["public_pages"]);
  await admin(
    "UPDATE clubs SET consent_purposes = ARRAY['photo_publication', 'name_publication'] WHERE id = $1",
    [club.id],
  );
  const makeTeam = (name: string) => s.groups.createGroup(club.ctx, { name, kind: "team" });
  const team = await makeTeam("Flickor 9");
  const join = async (
    age: number,
    fn: "member" | "head_coach" | "assistant_coach" = "member",
    groupId = team.id,
  ) => {
    const person = await buildPerson(s, {
      givenName: "Elsa",
      familyName: `Hemlig${uuidv7().slice(-6)}`,
    });
    await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [person.id, bornAt(age)]);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, groupId, person.id, fn);
    return person;
  };
  await admin("UPDATE people SET birth_date = '1975-05-05' WHERE id = $1", [club.manager.id]);
  const coach = await join(40, "head_coach");
  await ok(club.manager, "PATCH", `/clubs/${club.id}/public-site`, {
    groupItems: ["match_reports", "blog"],
    blocks: ["news", "groups"].map((key) => ({ key, shown: true })),
  });
  await ok(club.manager, "POST", `/clubs/${club.id}/public-site/on`);
  await ok(coach, "PATCH", `/groups/${team.id}/public-page`, {
    items: ["match_reports", "blog"],
    memberPosts,
  });
  return { club, team, coach, join, makeTeam };
}
type Setting = Awaited<ReturnType<typeof setting>>;

const BLOG = { kind: "blog", title: "Vi vann", body: "En **bra** match." };
async function write(
  { team }: { team: { id: string } },
  author: { id: string },
  body: Record<string, unknown> = {},
  id = uuidv7(),
): Promise<Post> {
  return ok<Post>(author, "PUT", `/groups/${team.id}/public-posts/${id}`, { ...BLOG, ...body });
}
/** As public_posts:check leaves a post that is shown. */
async function publish(clubId: string, postId: string): Promise<string> {
  const slug = `inlagg-${postId.slice(-12)}`;
  await admin(
    `UPDATE public_posts SET status = 'published', waiting_reason = NULL, published_at = now(),
       slug = $2 WHERE id = $1`,
    [postId, slug],
  );
  await changed(clubId);
  return slug;
}
const waits = (postId: string, reason: string) =>
  admin("UPDATE public_posts SET status = 'waiting', waiting_reason = $2 WHERE id = $1", [
    postId,
    reason,
  ]);
async function published(x: Setting, body: Record<string, unknown> = {}) {
  const post = await write(x, x.coach, body);
  return { id: post.id, slug: await publish(x.club.id, post.id) };
}
/** What somebody has in front of them when they choose "Publicera". */
async function seenBy(person: { id: string }, postId: string) {
  const post = await ok<Post>(person, "GET", `/public-posts/${postId}`);
  return {
    revision: post.revision,
    pictures: post.pictures.flatMap((p) =>
      p.revision === null ? [] : [{ id: p.id, revision: p.revision }],
    ),
  };
}
const PHOTO = {
  contentType: "image/jpeg",
  size: 1000,
  alt: "Laget jublar",
  recognisable: "nobody",
};
const pictureUrl = (postId: string, pictureId: string) =>
  `/public-posts/${postId}/pictures/${pictureId}`;
/** A picture as the worker leaves it when it is shown, with its three files. */
async function shown(
  x: Setting,
  postId: string,
  answers: Record<string, unknown> = {},
  { files = false }: { files?: boolean } = {},
): Promise<string> {
  const id = uuidv7();
  await ok(x.coach, "PUT", pictureUrl(postId, id), { ...PHOTO, ...answers });
  await ok(x.coach, "POST", `${pictureUrl(postId, id)}/uploaded`);
  await admin(
    `UPDATE public_pictures SET status = 'ready', visibility = 'shown', held_reason = NULL,
       held_at = NULL, width = 1600, height = 800 WHERE id = $1`,
    [id],
  );
  if (files) {
    for (const px of PUBLIC_POST_PICTURE_SIZES) {
      await storage.putObject(publicPictureKey(id, px), Buffer.from(`webp ${px}`), "image/webp");
    }
  }
  await changed(x.club.id);
  return id;
}
const media = (x: Setting, id: string, a: TestApp = app) =>
  visit(x.club.slug, `media/${id}/480`, a);
const events = async (postId: string) =>
  (
    await admin<{ type: string }>(
      `SELECT type FROM outbox.events
       WHERE payload->>'postId' = $1 OR payload->'pictureIds' ? $1 OR payload->>'pictureId' = $1
       ORDER BY id`,
      [postId],
    )
  ).map((e) => e.type);
const audited = async (resourceId: string) =>
  (
    await admin<{ action: string }>(
      "SELECT action FROM audit.events WHERE resource_id = $1 ORDER BY id",
      [resourceId],
    )
  ).map((e) => e.action);

describe("writing", () => {
  it("is idempotent, one draft per ID, and changes a shown post only after a new look", async () => {
    const x = await setting();
    const post = await write(x, x.coach);
    expect(post).toMatchObject({
      status: "draft",
      path: null,
      can: { edit: true, submit: "publish", approve: false, withdraw: true },
    });
    expect(await write(x, x.coach, {}, post.id)).toEqual(post);
    const sent = await ok<Post>(x.coach, "POST", `/public-posts/${post.id}/submit`);
    expect(sent.status).toBe("submitted");
    await ok(x.coach, "POST", `/public-posts/${post.id}/submit`);
    expect(await events(post.id)).toEqual(["public_post.submitted"]);
    expect(await audited(post.id)).toEqual(["public_post.submitted"]);

    const slug = await publish(x.club.id, post.id);
    const changedPost = await write(x, x.coach, { title: "Vi förlorade" }, post.id);
    expect(changedPost).toMatchObject({
      status: "published",
      title: "Vi vann",
      pending: { title: "Vi förlorade", status: "draft" },
      path: `/c/${x.club.slug}/news/${slug}`,
    });
    expect((await read<PublicPost>(x.club.slug, `posts/${slug}`)).title).toBe("Vi vann");
    // Written back as it was: nothing waits.
    expect((await write(x, x.coach, {}, post.id)).pending).toBeNull();
  });

  it("only what the club and the team have turned on, and members only when the team lets them", async () => {
    const x = await setting();
    const player = await x.join(14);
    const url = `/groups/${x.team.id}/public-posts/${uuidv7()}`;
    await refused(403, "not_allowed", player, "PUT", url, BLOG);
    await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { memberPosts: true });
    const mine = await write(x, player);
    expect(mine.can).toEqual({ edit: true, submit: "approval", approve: false, withdraw: true });
    await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { items: ["match_reports"] });
    await refused(409, "public_item_not_allowed", x.coach, "PUT", url, BLOG);
    const list = await ok<PostList>(x.coach, "GET", `/groups/${x.team.id}/public-posts`);
    expect(list.kinds).toEqual(["match_report"]);
  });

  it("a report has a match of the team, and one report is shown", async () => {
    const x = await setting();
    const start = new Date(Date.now() - 2 * 86_400_000);
    const match = async (groupId: string, by: string) =>
      (
        await s.activities.createActivity(actor(by, x.club.id), groupId, {
          kind: "match",
          title: "Match",
          opponent: "IK Motstånd",
          startsAt: start.toISOString(),
          endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
        })
      ).activity.id;
    const activityId = await match(x.team.id, x.coach.id);
    const elsewhere = await x.makeTeam("Pojkar 9");
    const otherCoach = await x.join(35, "head_coach", elsewhere.id);
    const url = (id = uuidv7()) => `/groups/${x.team.id}/public-posts/${id}`;
    const report_ = { ...BLOG, kind: "match_report" };
    await refused(400, "activityId", x.coach, "PUT", url(), report_);
    await refused(400, "match_report_match", x.coach, "PUT", url(), {
      ...report_,
      activityId: await match(elsewhere.id, otherCoach.id),
    });
    const first = await write(x, x.coach, { kind: "match_report", activityId });
    const second = await write(x, x.coach, { kind: "match_report", activityId });
    const slug = await publish(x.club.id, first.id);
    expect((await read<PublicPost>(x.club.slug, `posts/${slug}`)).match).toMatchObject({
      opponent: "IK Motstånd",
    });
    await refused(409, "match_report_exists", x.coach, "POST", `/public-posts/${second.id}/submit`);
  });

  it("twenty new posts a day", async () => {
    const x = await setting();
    await admin(
      `INSERT INTO public_posts (id, club_id, group_id, kind, title, body, author_person_id)
       SELECT uuidv7(), $1, $2, 'blog', 'Test', 'Test', $3 FROM generate_series(1, 20)`,
      [x.club.id, x.team.id, x.coach.id],
    );
    const url = `/groups/${x.team.id}/public-posts/${uuidv7()}`;
    await refused(429, "public_post_limit", x.coach, "PUT", url, BLOG);
  });
});

describe("who reads it first", () => {
  it("a player's post waits for a leader of the team, who publishes it or sends it back", async () => {
    const x = await setting({ memberPosts: true });
    const player = await x.join(14);
    const teammate = await x.join(14);
    const { id } = await write(x, player);
    await ok(player, "POST", `/public-posts/${id}/submit`);
    await waits(id, "minor_author");
    const queue = await ok<PostList>(
      x.coach,
      "GET",
      `/groups/${x.team.id}/public-posts?status=waiting`,
    );
    expect(queue.items).toMatchObject([{ id, can: { approve: true } }]);
    // The club's queue has it too; the writer and a teammate have none.
    const clubs = await ok<PostList>(
      x.club.manager,
      "GET",
      `/clubs/${x.club.id}/public-posts?status=waiting`,
    );
    expect(clubs.items.map((p) => p.id)).toEqual([id]);
    for (const who of [player, teammate]) {
      const none = await ok<PostList>(
        who,
        "GET",
        `/groups/${x.team.id}/public-posts?status=waiting`,
      );
      expect(none.items).toEqual([]);
    }
    expect((await call(teammate, "GET", `/public-posts/${id}`)).statusCode).toBe(404);
    expect(
      (await call(player, "POST", `/public-posts/${id}/approve`, { revision: 1 })).statusCode,
    ).toBe(403);

    const back = await ok<Post>(x.coach, "POST", `/public-posts/${id}/return`, {
      message: "Skriv gärna mer om andra halvlek.",
    });
    expect(back).toMatchObject({ status: "returned", waitingReason: null });
    expect(await ok<Post>(player, "GET", `/public-posts/${id}`)).toMatchObject({
      returnedMessage: "Skriv gärna mer om andra halvlek.",
      can: { submit: "approval" },
    });
    await refused(409, "public_post_not_waiting", x.coach, "POST", `/public-posts/${id}/approve`, {
      revision: 1,
    });
    await ok(player, "POST", `/public-posts/${id}/submit`);
    await waits(id, "minor_author");
    const approved = await ok<Post>(
      x.coach,
      "POST",
      `/public-posts/${id}/approve`,
      await seenBy(x.coach, id),
    );
    expect(approved.waitingReason).toBeNull();
    expect(await audited(id)).toEqual([
      "public_post.submitted",
      "public_post.returned",
      "public_post.submitted",
      "public_post.approved",
    ]);
  });

  it("never one's own, a minor leader alone, another team's leader or a guardian", async () => {
    const x = await setting({ memberPosts: true });
    const own = await write(x, x.coach);
    await waits(own.id, "name_in_text");
    await refused(403, "own_post_approval", x.coach, "POST", `/public-posts/${own.id}/approve`, {
      revision: 1,
    });
    await refused(403, "own_post_approval", x.coach, "POST", `/public-posts/${own.id}/return`, {
      message: "Nej",
    });

    // Sixteen, with a leader's role: sends in, and approves nothing.
    const young = await x.join(16, "assistant_coach");
    const theirs = await write(x, young);
    expect(theirs.can.submit).toBe("approval");
    const seen = await ok<Post>(young, "GET", `/public-posts/${own.id}`);
    expect(seen.can).toMatchObject({ approve: false, submit: null });
    await refused(
      403,
      "public_post_adult_needed",
      young,
      "POST",
      `/public-posts/${own.id}/approve`,
      { revision: 1 },
    );

    const elsewhere = await x.makeTeam("Pojkar 9");
    const assistant = await x.join(30, "assistant_coach", elsewhere.id);
    const { guardian, child } = await buildFamily(s);
    await s.memberships.addMember(x.club.ctx, child.id);
    await s.memberships.addToGroup(x.club.ctx, x.team.id, child.id, "member");
    for (const who of [assistant, guardian]) {
      expect((await call(who, "GET", `/public-posts/${own.id}`)).statusCode).toBe(404);
      const queue = await call(who, "GET", `/groups/${x.team.id}/public-posts?status=waiting`);
      expect(queue.statusCode).toBe(403);
    }
  });

  it("a guardian of a young writer takes the post away, and nothing else", async () => {
    const x = await setting({ memberPosts: true });
    const { guardian, child } = await buildFamily(s);
    await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [child.id, bornAt(14)]);
    await s.memberships.addMember(x.club.ctx, child.id);
    await s.memberships.addToGroup(x.club.ctx, x.team.id, child.id, "member");
    const { id } = await write(x, x.coach);
    await admin("UPDATE public_posts SET author_person_id = $2 WHERE id = $1", [id, child.id]);
    const slug = await publish(x.club.id, id);
    expect((await visit(x.club.slug, `posts/${slug}`)).statusCode).toBe(200);
    expect((await call(guardian, "POST", `/public-posts/${id}/submit`)).statusCode).toBe(403);
    const gone = await ok<Post>(guardian, "POST", `/public-posts/${id}/withdraw`);
    expect(gone.status).toBe("withdrawn");
    expect((await visit(x.club.slug, `posts/${slug}`)).statusCode).toBe(404);
  });

  it("where the club reads everything, a team's leader publishes nothing alone", async () => {
    const x = await setting();
    await ok(x.club.manager, "PATCH", `/clubs/${x.club.id}/public-site`, { postApproval: "club" });
    const { id, can } = await write(x, x.coach);
    expect(can.submit).toBe("approval");
    await waits(id, "club_approves");
    const assistant = await x.join(30, "assistant_coach");
    await refused(
      403,
      "public_post_club_approves",
      assistant,
      "POST",
      `/public-posts/${id}/approve`,
      { revision: 1 },
    );
    await ok(x.club.manager, "POST", `/public-posts/${id}/approve`, { revision: 1 });
  });

  it("only what the approver has read: a text or a picture changed since is read again", async () => {
    const x = await setting({ memberPosts: true });
    const player = await x.join(30);
    const waiting = async (id: string) => {
      await ok(player, "POST", `/public-posts/${id}/submit`);
      await waits(id, "needs_approval");
    };
    /** As the worker leaves a new or changed picture that somebody has to look at. */
    const ready = (picture: string) =>
      admin(
        `UPDATE public_pictures SET status = 'ready', visibility = 'held',
           held_reason = 'needs_approval', held_at = now() WHERE id = $1`,
        [picture],
      );
    const { id } = await write(x, player);
    const picture = await shown(x, id);
    await ready(picture);
    await waiting(id);
    const approve = `/public-posts/${id}/approve`;
    const reviewed = async () =>
      (
        await admin<{ id: string }>(
          "SELECT id FROM public_pictures WHERE post_id = $1 AND reviewed_at IS NOT NULL ORDER BY id",
          [id],
        )
      ).map((p) => p.id);
    const old = async (seen: unknown) => {
      await refused(409, "public_post_changed", x.coach, "POST", approve, seen);
      expect(await reviewed()).toEqual([]);
      const [post] = await admin(
        "SELECT status, approved_at AS at FROM public_posts WHERE id = $1",
        [id],
      );
      expect(post).toEqual({ status: "waiting", at: null });
    };

    // The text, sent in again while the leader had the first one open.
    let seen = await seenBy(x.coach, id);
    await write(x, player, { body: "Något helt annat." }, id);
    await refused(409, "public_post_changed", x.coach, "POST", approve, seen);
    await waiting(id);
    await old(seen);

    // A picture added since; left out of what was seen, it is not approved unseen.
    seen = await seenBy(x.coach, id);
    const second = await shown(x, id);
    await ready(second);
    await old(seen);

    // Its description, who can be recognised, who is picked, a hidden face.
    const others = [await x.join(30), await x.join(30)];
    for (const answers of [
      { alt: "En helt annan sak" },
      { recognisable: "others" },
      { recognisable: "picked", personIds: [others[0]!.id] },
      { recognisable: "picked", personIds: [others[1]!.id] },
      { masks: [{ x: 0, y: 0, width: 0.1, height: 0.1 }] },
    ]) {
      seen = await seenBy(x.coach, id);
      const { alt, recognisable } = PHOTO;
      await ok(player, "PUT", pictureUrl(id, second), { alt, recognisable, ...answers });
      await ready(second);
      await waits(id, "needs_approval");
      await old(seen);
      // Nor alone, with "Visa bilden".
      await refused(
        409,
        "public_post_changed",
        x.coach,
        "POST",
        `${pictureUrl(id, second)}/review`,
        {
          show: true,
          revision: seen.pictures.find((p) => p.id === second)!.revision,
        },
      );
      expect(await reviewed()).toEqual([]);
    }

    // One that is still being made was not there to look at: it waits for its own look.
    await admin("UPDATE public_pictures SET status = 'processing' WHERE id = $1", [second]);
    seen = await seenBy(x.coach, id);
    expect(seen.pictures.map((p) => p.id)).toEqual([picture]);
    // Read again and unchanged: one step.
    await ok(x.coach, "POST", approve, seen);
    expect(await reviewed()).toEqual([picture]);
  });

  it("somebody else's post is sent in only as it was read", async () => {
    const x = await setting({ memberPosts: true });
    const player = await x.join(30);
    const { id } = await write(x, player);
    const picture = await shown(x, id);
    await admin(
      "UPDATE public_pictures SET visibility = 'held', held_reason = 'needs_approval' WHERE id = $1",
      [picture],
    );
    const submit = `/public-posts/${id}/submit`;
    await refused(409, "public_post_changed", x.coach, "POST", submit);
    const seen = await seenBy(x.coach, id);
    await refused(409, "public_post_changed", x.coach, "POST", submit, { ...seen, pictures: [] });
    await write(x, player, { title: "Nytt" }, id);
    await refused(409, "public_post_changed", x.coach, "POST", submit, seen);
    await ok(x.coach, "POST", submit, await seenBy(x.coach, id));
    const [row] = await admin(
      "SELECT approved_by_person_id AS by FROM public_posts WHERE id = $1",
      [id],
    );
    expect(row).toEqual({ by: x.coach.id });
  });

  it("another club has nothing to do with it, and its address does not show it", async () => {
    const a = await setting();
    const b = await setting();
    const post = await published(a);
    const picture = await shown(a, post.id);
    for (const [method, url, body] of [
      ["GET", `/public-posts/${post.id}`],
      ["POST", `/public-posts/${post.id}/withdraw`],
      ["POST", `/public-posts/${post.id}/approve`, { revision: 1 }],
      ["DELETE", pictureUrl(post.id, picture)],
      ["GET", `/clubs/${a.club.id}/public-posts`],
      ["GET", `/groups/${a.team.id}/public-posts`],
      ["PUT", `/groups/${a.team.id}/public-posts/${uuidv7()}`, BLOG],
    ] as const) {
      const res = await call(b.club.manager, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    // The ID of A's post in B's own team: not taken over.
    expect(
      (await call(b.coach, "PUT", `/groups/${b.team.id}/public-posts/${post.id}`, BLOG)).statusCode,
    ).toBe(404);
    expect((await visit(b.club.slug, `posts/${post.slug}`)).statusCode).toBe(404);
    expect((await media(b, picture)).statusCode).toBe(404);
    expect((await report(b.club.slug, { postSlug: post.slug })).statusCode).toBe(404);
    expect((await visit(a.club.slug, `posts/${post.slug}`)).statusCode).toBe(200);
  });
});

describe("pictures", () => {
  it("need an answer and a description, are at most ten, and only take new bytes while there are none", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach);
    const picture = uuidv7();
    const url = pictureUrl(id, picture);
    await refused(400, "picture_answer_required", x.coach, "PUT", url, {
      ...PHOTO,
      recognisable: null,
    });
    await refused(400, "picture_answer_required", x.coach, "PUT", url, {
      ...PHOTO,
      recognisable: "picked",
    });
    await refused(400, "alt_text_required", x.coach, "PUT", url, { ...PHOTO, alt: " " });
    // Somebody who is not in the club cannot have said yes.
    const stranger = await buildPerson(s);
    await refused(400, "picture_answer_required", x.coach, "PUT", url, {
      ...PHOTO,
      recognisable: "picked",
      personIds: [stranger.id],
    });
    const first = await ok<PostPictureUpload>(x.coach, "PUT", url, PHOTO);
    expect(first.upload!.url).toContain(`public-uploads/${picture}`);
    expect(first.post.pictures).toMatchObject([
      { id: picture, status: "uploading", visibility: "held", url: null },
    ]);
    // The phone asks again: the same picture, a new link.
    expect((await ok<PostPictureUpload>(x.coach, "PUT", url, PHOTO)).upload).not.toBeNull();
    await ok(x.coach, "POST", `${url}/uploaded`);
    await ok(x.coach, "POST", `${url}/uploaded`);
    expect(await events(picture)).toEqual(["public_picture.uploaded"]);
    await admin(
      "UPDATE public_pictures SET status = 'ready', width = 9, height = 9 WHERE id = $1",
      [picture],
    );
    expect((await ok<PostPictureUpload>(x.coach, "PUT", url, PHOTO)).upload).toBeNull();
    for (let n = 1; n < 10; n++) {
      await ok(x.coach, "PUT", pictureUrl(id, uuidv7()), PHOTO);
    }
    await refused(409, "public_pictures_full", x.coach, "PUT", pictureUrl(id, uuidv7()), PHOTO);
    // Another post's picture ID is not found here.
    const elsewhere = await write(x, x.coach);
    await refused(404, "", x.coach, "PUT", pictureUrl(elsewhere.id, picture), PHOTO);
  });

  it("count towards the club's storage", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach);
    const used = async () => (await s.documents.storageOf(x.club.ctx)).usedBytes;
    const before = await used();
    const picture = uuidv7();
    await ok(x.coach, "PUT", pictureUrl(id, picture), PHOTO);
    expect((await used()) - before).toBe(1000);
    await ok(x.coach, "DELETE", pictureUrl(id, picture));
    expect(await used()).toBe(before);
  });

  it("with somebody without a yes, protected or gone is served to nobody, whatever its row says", async () => {
    const x = await setting();
    const yes = await x.join(9);
    const no = await x.join(9);
    await consent(x.club.id, yes.id, "photo_publication");
    const post = await published(x);
    const picked = (people: { id: string }[]) => ({
      recognisable: "picked",
      personIds: people.map((p) => p.id),
    });
    const fine = await shown(x, post.id, picked([yes]), { files: true });
    // Written as shown, as if the worker had been wrong: the reads ask again.
    const wrong = await shown(x, post.id, picked([yes, no]), { files: true });
    const page = async () => read<PublicPost>(x.club.slug, `posts/${post.slug}`);
    expect((await page()).pictures.map((p) => p.id)).toEqual([fine]);
    expect((await media(x, fine)).statusCode).toBe(200);
    // The same answer as for a picture that has never been.
    const strip = (r: Awaited<ReturnType<typeof media>>) => {
      const { instance: _i, requestId: _r, ...rest } = r.json<Record<string, unknown>>();
      return [r.statusCode, rest];
    };
    expect(strip(await media(x, wrong))).toEqual(strip(await media(x, uuidv7())));
    expect((await media(x, wrong)).statusCode).toBe(404);
    expect((await report(x.club.slug, { postSlug: post.slug, pictureId: wrong })).statusCode).toBe(
      404,
    );

    for (const [undo, redo] of [
      [
        "UPDATE consents SET revoked_at = now(), revoked_reason = 'withdrawn' WHERE person_id = $1",
        "UPDATE consents SET revoked_at = NULL, revoked_reason = NULL WHERE person_id = $1",
      ],
      [
        "UPDATE people SET protected_identity = true WHERE id = $1",
        "UPDATE people SET protected_identity = false WHERE id = $1",
      ],
      [
        "UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1",
        "UPDATE club_profiles SET protected_identity_club = false WHERE person_id = $1",
      ],
      [
        // Leaving the club ends both.
        `WITH g AS (UPDATE group_memberships SET valid_to = now() WHERE person_id = $1)
         UPDATE club_memberships SET status = 'left', valid_to = now() WHERE person_id = $1`,
        null,
      ],
    ] as const) {
      await admin(undo, [yes.id]);
      await changed(x.club.id);
      expect((await page()).pictures, undo).toEqual([]);
      expect((await media(x, fine)).statusCode, undo).toBe(404);
      if (!redo) continue;
      await admin(redo, [yes.id]);
      await admin(
        `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source)
         SELECT $1, $2, 'photo_publication', 'default:1', $2, 'guardian'
         WHERE NOT EXISTS (SELECT FROM consents WHERE person_id = $2 AND revoked_at IS NULL)`,
        [x.club.id, yes.id],
      );
      await changed(x.club.id);
      expect((await media(x, fine)).statusCode, `after: ${undo}`).toBe(200);
    }
  });

  it("in one's own post cannot be let through; somebody else shows or removes a held one", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach);
    const picture = await shown(x, id, { recognisable: "others" });
    await admin(
      `UPDATE public_pictures SET visibility = 'held', held_reason = 'others_recognisable',
         held_at = now() WHERE id = $1`,
      [picture],
    );
    const review = `${pictureUrl(id, picture)}/review`;
    await refused(403, "own_post_approval", x.coach, "POST", review, { show: true, revision: 1 });
    await ok(x.club.manager, "POST", review, { show: true, revision: 1 });
    const [row] = await admin(
      "SELECT reviewed_by_person_id AS by FROM public_pictures WHERE id = $1",
      [picture],
    );
    expect(row).toEqual({ by: x.club.manager.id });
    await ok(x.club.manager, "POST", review, { show: false });
    expect(await events(picture)).toContain("public_pictures.deleted");
    expect((await ok<Post>(x.coach, "GET", `/public-posts/${id}`)).pictures).toEqual([]);
  });

  it("keeps somebody picked whom the writer may not see when the other answers change", async () => {
    const x = await setting({ memberPosts: true });
    // Leaders see the team's protected players; those who play in it do not.
    const writer = await x.join(30);
    const [seen, hidden] = [await x.join(9), await x.join(9)];
    const { id } = await write(x, writer);
    const picture = await shown(x, id, {
      recognisable: "picked",
      personIds: [seen.id, hidden.id],
    });
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [hidden.id]);
    const people = async () =>
      (await ok<Post>(writer, "GET", `/public-posts/${id}`)).pictures[0]!.people.map((p) => p.id);
    expect(await people()).toEqual([seen.id]);
    // What the form knows of: a new description, and those the writer sees.
    await ok(writer, "PUT", pictureUrl(id, picture), {
      alt: "Laget firar",
      recognisable: "picked",
      personIds: [seen.id],
    });
    const rows = await admin("SELECT person_id FROM public_picture_people WHERE picture_id = $1", [
      picture,
    ]);
    expect(rows.map((r) => r.person_id).sort()).toEqual([seen.id, hidden.id].sort());
    expect(await people()).toEqual([seen.id]);
  });

  it("the reason a picture waits never says whether somebody is protected or has said no", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach);
    const answers: unknown[] = [];
    for (const reason of ["protected", "consent_missing"]) {
      const picture = await shown(x, id);
      await admin(
        "UPDATE public_pictures SET visibility = 'held', held_reason = $2, held_at = now() WHERE id = $1",
        [picture, reason],
      );
      const post = await ok<Post>(x.coach, "GET", `/public-posts/${id}`);
      answers.push(post.pictures.find((p) => p.id === picture)!.heldReason);
    }
    expect(answers).toEqual(["cannot_be_shown", "cannot_be_shown"]);
  });
});

describe("taking away", () => {
  it("is at the next request, on two instances, with the page, the list, the link and the files", async () => {
    const x = await setting();
    const post = await published(x);
    const picture = await shown(x, post.id, {}, { files: true });
    for (const a of [app, other]) {
      expect((await visit(x.club.slug, `posts/${post.slug}`, a)).statusCode).toBe(200);
      const res = await media(x, picture, a);
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-cache");
      const list = await read<PublicPostList>(x.club.slug, "posts", a);
      expect(list.items[0]?.picture?.id).toBe(picture);
      expect((await read<PublicSite>(x.club.slug, "site", a)).slug).toBe(x.club.slug);
    }
    await ok(x.coach, "POST", `/public-posts/${post.id}/withdraw`);
    for (const a of [app, other]) {
      expect((await visit(x.club.slug, `posts/${post.slug}`, a)).statusCode).toBe(404);
      expect((await media(x, picture, a)).statusCode).toBe(404);
      expect((await read<PublicPostList>(x.club.slug, "posts", a)).items).toEqual([]);
    }
    expect(await events(picture)).toContain("public_pictures.deleted");
    await refused(
      409,
      "public_post_not_draft",
      x.coach,
      "PUT",
      `/groups/${x.team.id}/public-posts/${post.id}`,
      {
        ...BLOG,
        title: "Igen",
      },
    );
  });

  it("a person in a picture, a name in a text and a post of one's own: 'Här syns du'", async () => {
    const x = await setting({ memberPosts: true });
    const { guardian, child } = await buildFamily(s);
    await admin("UPDATE people SET birth_date = $2, given_name = 'Maja' WHERE id = $1", [
      child.id,
      bornAt(9),
    ]);
    await s.memberships.addMember(x.club.ctx, child.id);
    await s.memberships.addToGroup(x.club.ctx, x.team.id, child.id, "member");
    await consent(x.club.id, child.id, "photo_publication");
    await consent(x.club.id, child.id, "name_publication");
    const post = await published(x, { body: `Mål av ${mentionToken(child.id)}!` });
    const picture = await shown(
      x,
      post.id,
      { recognisable: "picked", personIds: [child.id] },
      { files: true },
    );
    const page = () => read<PublicPost>(x.club.slug, `posts/${post.slug}`);
    expect(await page()).toMatchObject({ body: "Mål av Maja!", indexed: false });

    const mine = await ok<PublicAppearanceList>(guardian, "GET", "/me/public-appearances");
    expect(mine.items.map((i) => i.kind).toSorted()).toEqual(["mention", "picture"]);
    expect(mine.items[0]).toMatchObject({ person: { id: child.id }, club: { id: x.club.id } });
    const of = (kind: string) => mine.items.find((i) => i.kind === kind)!.id;
    // Not somebody else's to take away, nor to see.
    const teammate = await x.join(30);
    expect(
      (await call(teammate, "DELETE", `/me/public-appearances/${of("picture")}`)).statusCode,
    ).toBe(404);

    await ok(guardian, "DELETE", `/me/public-appearances/${of("picture")}`);
    expect((await page()).pictures).toEqual([]);
    expect((await media(x, picture)).statusCode).toBe(404);
    expect(await events(picture)).toContain("public_pictures.deleted");
    await ok(guardian, "DELETE", `/me/public-appearances/${of("mention")}`);
    expect((await page()).body).toBe("Mål av en spelare!");
    expect(
      (await ok<PublicAppearanceList>(guardian, "GET", "/me/public-appearances")).items,
    ).toEqual([]);
    // The writer's own appearance is the whole post.
    const writers = await ok<PublicAppearanceList>(x.coach, "GET", "/me/public-appearances");
    expect(writers.items.map((i) => i.kind)).toEqual(["author"]);
    await ok(x.coach, "DELETE", `/me/public-appearances/${writers.items[0]!.id}`);
    expect((await visit(x.club.slug, `posts/${post.slug}`)).statusCode).toBe(404);
  });

  it("a withdrawn yes counts at the next request, on two instances, for the name and the picture", async () => {
    const x = await setting();
    const player = await x.join(30);
    const yes = (purpose: string) => `/people/${player.id}/consents/${purpose}?clubId=${x.club.id}`;
    for (const purpose of ["name_publication", "photo_publication"]) {
      await ok(player, "PUT", yes(purpose), { textVersion: "default:1" });
    }
    const post = await published(x, { body: `Mål av ${mentionToken(player.id)}!` });
    const picture = await shown(
      x,
      post.id,
      { recognisable: "picked", personIds: [player.id] },
      { files: true },
    );
    const both = async () => {
      const seen = [];
      for (const a of [app, other]) {
        const { body, pictures } = await read<PublicPost>(x.club.slug, `posts/${post.slug}`, a);
        const { items } = await read<PublicPostList>(x.club.slug, "posts", a);
        const file = (await media(x, picture, a)).statusCode;
        seen.push([
          body.startsWith("Mål av Elsa"),
          pictures.length,
          items[0]!.picture !== null,
          file,
        ]);
      }
      return seen;
    };
    expect(await both()).toEqual(Array(2).fill([true, 1, true, 200]));
    // A browser that has it asks, and is told that it is gone, not "unchanged".
    const { etag } = (await media(x, picture)).headers;
    await ok(player, "DELETE", yes("photo_publication"));
    expect(await both()).toEqual(Array(2).fill([true, 0, false, 404]));
    const again = await inject(app, {
      method: "GET",
      url: `/api/v1/public/clubs/${x.club.slug}/media/${picture}/480`,
      headers: { "if-none-match": String(etag) },
    });
    expect(again.statusCode).toBe(404);
    await ok(player, "DELETE", yes("name_publication"));
    expect(await both()).toEqual(Array(2).fill([false, 0, false, 404]));
  });
});

describe("reports", () => {
  it("hide a picture at once, five a day; the sixth is queued, and a restored one stays", async () => {
    const x = await setting();
    const post = await published(x);
    const pictures: string[] = [];
    for (let n = 0; n < 6; n++) pictures.push(await shown(x, post.id, {}, { files: n === 0 }));
    const send = async (pictureId: string) => {
      const res = await report(x.club.slug, { postSlug: post.slug, pictureId });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<PublicReportReceipt>().hidden;
    };
    expect((await media(x, pictures[0]!)).statusCode).toBe(200);
    expect(await send(pictures[0]!)).toBe(true);
    expect((await media(x, pictures[0]!)).statusCode).toBe(404);
    const review = `${pictureUrl(post.id, pictures[0]!)}/review`;
    // The writer cannot bring it back; the club's manager can.
    await refused(403, "own_post_approval", x.coach, "POST", review, { show: true, revision: 1 });
    await ok(x.club.manager, "POST", review, { show: true, revision: 1 });
    await admin(
      "UPDATE public_pictures SET visibility = 'shown', held_reason = NULL, held_at = NULL WHERE id = $1",
      [pictures[0]],
    );
    await changed(x.club.id);
    // Looked at and shown again: reported once more, it stays.
    expect(await send(pictures[0]!)).toBe(false);
    expect((await media(x, pictures[0]!)).statusCode).toBe(200);
    for (const id of pictures.slice(1, 5)) expect(await send(id)).toBe(true);
    expect(await send(pictures[5]!)).toBe(false);

    const seen = await ok<Post>(x.club.manager, "GET", `/public-posts/${post.id}`);
    expect(seen.reports.filter((r) => r.hid)).toHaveLength(4);
    expect(await audited(pictures[5]!)).toContain("public_picture.reported");
  });

  it("about the text are for those who publish, and hide nothing", async () => {
    const x = await setting({ memberPosts: true });
    const post = await published(x);
    const res = await report(x.club.slug, {
      postSlug: post.slug,
      reason: "wrong",
      message: "Fel resultat",
    });
    expect(res.json()).toEqual({ hidden: false });
    expect((await visit(x.club.slug, `posts/${post.slug}`)).statusCode).toBe(200);
    const queue = await ok<PostList>(
      x.club.manager,
      "GET",
      `/clubs/${x.club.id}/public-posts?status=waiting`,
    );
    expect(queue.items).toMatchObject([{ id: post.id, reports: [{ message: "Fel resultat" }] }]);
    const handled = await ok<Post>(
      x.club.manager,
      "POST",
      `/public-posts/${post.id}/reports/handle`,
    );
    expect(handled.reports).toEqual([]);
    // Nothing about who sent it is kept, and the message is not in a log.
    expect(app.rawLogs()).not.toContain("Fel resultat");
    const from = address();
    const answers: number[] = [];
    for (let n = 0; n < 6; n++) {
      answers.push((await report(x.club.slug, { postSlug: "finns-inte" }, from)).statusCode);
    }
    expect(answers).toEqual([404, 404, 404, 404, 404, 429]);
  });
});

describe("what everyone reads", () => {
  it("lists newest first, a page at a time, on the club's and the team's page", async () => {
    const x = await setting();
    const posts = [];
    for (let n = 0; n < 3; n++) posts.push(await published(x, { title: `Inlägg ${n}` }));
    const first = await read<PublicPostList>(x.club.slug, "posts?limit=2");
    expect(first.items.map((p) => p.title)).toEqual(["Inlägg 2", "Inlägg 1"]);
    const next = await read<PublicPostList>(
      x.club.slug,
      `posts?limit=2&cursor=${first.nextCursor}`,
    );
    expect(next).toMatchObject({ items: [{ title: "Inlägg 0" }], nextCursor: null });
    const team = await read<PublicGroup>(x.club.slug, `groups/${first.items[0]!.group!.slug}`);
    expect(JSON.stringify(team)).toContain("Inlägg 2");
    // The team turns it off: gone from both, and from its own address.
    await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { items: [] });
    expect((await read<PublicPostList>(x.club.slug, "posts")).items).toEqual([]);
    expect((await visit(x.club.slug, `posts/${posts[0]!.slug}`)).statusCode).toBe(404);
  });

  it("no answer holds a person's ID, a child's surname, who is missing or how a post came to be", async () => {
    const x = await setting({ memberPosts: true });
    const player = await x.join(9);
    const silent = await x.join(9);
    await consent(x.club.id, player.id, "name_publication");
    await consent(x.club.id, player.id, "photo_publication");
    await admin("UPDATE people SET family_name = 'Hemligson' WHERE id = ANY($1)", [
      [player.id, silent.id],
    ]);
    const post = await published(x, {
      body: `${mentionToken(player.id)} och ${mentionToken(silent.id)} spelade.`,
    });
    const picture = await shown(x, post.id, { recognisable: "picked", personIds: [player.id] });
    await shown(x, post.id, { recognisable: "picked", personIds: [silent.id] });
    const people = await admin<{ id: string }>(
      "SELECT person_id::text AS id FROM club_profiles WHERE club_id = $1",
      [x.club.id],
    );
    const answers: string[] = [];
    for (const path of ["site", "groups", "posts", `posts/${post.slug}`]) {
      const res = await visit(x.club.slug, path);
      expect(res.statusCode, path).toBe(200);
      expect(res.headers["set-cookie"]).toBeUndefined();
      answers.push(res.body);
    }
    const all = answers.join("\n");
    expect(all).toContain("Elsa och en spelare spelade.");
    expect(all).toContain(picture);
    for (const hidden of ["Hemligson", "recognisable", "held", "@{", ...people.map((p) => p.id)]) {
      expect(all).not.toContain(hidden);
    }
    const detail = await read<PublicPost>(x.club.slug, `posts/${post.slug}`);
    expect(detail.pictures.map((p) => p.id)).toEqual([picture]);
    expect(detail.indexed).toBe(false);
  });

  it("the database and the country packs agree on pictures of children", async () => {
    for (const country of ["SE", "NO"] as const) {
      const { rows } = await t.db.withSystem("test", {}, (tx) =>
        tx.execute<{ shown: boolean }>(sql`SELECT app.child_pictures_shown(${country}) AS shown`),
      );
      expect(rows[0]!.shown).toBe(getCountryPack(country).childPictures === "standing_consent");
    }
  });
});

describe("a person's data", () => {
  it("erasure takes the pictures with them, their mentions and their drafts; what others wrote stays", async () => {
    const x = await setting({ memberPosts: true });
    const player = await x.join(30);
    await consent(x.club.id, player.id, "photo_publication", "self");
    await consent(x.club.id, player.id, "name_publication", "self");
    const post = await published(x, { body: `Mål av ${mentionToken(player.id)}!` });
    const picture = await shown(x, post.id, { recognisable: "picked", personIds: [player.id] });
    const draft = await write(x, player);
    const theirs = await write(x, player, { title: "Mitt" });
    const slug = await publish(x.club.id, theirs.id);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [player.id]);
    await changed(x.club.id);
    expect((await read<PublicPost>(x.club.slug, `posts/${post.slug}`)).body).toBe(
      "Mål av en spelare!",
    );
    expect((await media(x, picture)).statusCode).toBe(404);
    expect(await events(picture)).toContain("public_pictures.deleted");
    expect((await read<PublicPost>(x.club.slug, `posts/${slug}`)).author).toBeNull();
    expect(await admin("SELECT id FROM public_posts WHERE id = $1", [draft.id])).toEqual([]);
    for (const table of ["public_posts", "public_post_mentions", "public_picture_people"]) {
      const [left] = await admin<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} x WHERE strpos(x::text, $1) > 0`,
        [player.id],
      );
      expect(left!.n, table).toBe(0);
    }
  });

  it("merging duplicates moves what is written about and pictured, and shows the one who is left", async () => {
    const x = await setting();
    const { guardian, child } = await buildFamily(s);
    const { child: twin } = await s.guardianships.addChild(actor(guardian.id), {
      givenName: "Maja",
      familyName: "Dubblett",
      birthDate: bornAt(9),
    });
    await admin("UPDATE people SET birth_date = $2, given_name = 'Maja' WHERE id = $1", [
      child.id,
      bornAt(9),
    ]);
    for (const { id } of [child, twin]) {
      await s.memberships.addMember(x.club.ctx, id);
      await s.memberships.addToGroup(x.club.ctx, x.team.id, id, "member");
    }
    const post = await published(x, { body: `Mål av ${mentionToken(twin.id)}!` });
    const picture = await shown(x, post.id, { recognisable: "picked", personIds: [twin.id] });
    await s.merge.merge(actor(guardian.id), child.id, twin.id);
    // Nobody has said yes for the one who is left: neither is shown.
    await changed(x.club.id);
    const page = () => read<PublicPost>(x.club.slug, `posts/${post.slug}`);
    expect(await page()).toMatchObject({ body: "Mål av en spelare!", pictures: [] });
    await consent(x.club.id, child.id, "name_publication");
    await consent(x.club.id, child.id, "photo_publication");
    await changed(x.club.id);
    expect(await page()).toMatchObject({ body: "Mål av Maja!", pictures: [{ id: picture }] });
    // The writer's own text has the person as they are now.
    const own = await ok<Post>(x.coach, "GET", `/public-posts/${post.id}`);
    expect(own.body).toBe(`Mål av ${mentionToken(child.id)}!`);
  });
});
