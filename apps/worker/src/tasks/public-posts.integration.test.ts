// SPDX-License-Identifier: AGPL-3.0-only
// Posts and pictures of the public pages (P3.11 part B, ADR 0077) from the
// check to what everyone can read: each reason to wait, names typed by hand,
// pictures only with everyone's yes, faces that are gone from every file, and
// what is deleted when. What visitors get is read as an anonymous visitor.

import { outbox, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  mentionToken,
  PUBLIC_POST_PICTURE_SIZES,
  publicPictureKey,
  publicUploadKey,
  uuidv7,
} from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { deletePublicPictureObjects, processPublicPicture } from "./public-pages.ts";
import {
  checkPublicPost,
  duePublicPosts,
  publicPagesRetention,
  renderPostPicture,
} from "./public-posts.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);

let t: TestDatabase;
const ids = {
  club: uuidv7(),
  team: uuidv7(),
  manager: uuidv7(),
  coach: uuidv7(),
  /** Has said yes to name and picture, with a parent's yes. */
  elsa: uuidv7(),
  /** Has not. */
  alva: uuidv7(),
  parent: uuidv7(),
  /** Protected identity, with consents from before. */
  noor: uuidv7(),
  /** A grown-up member outside the team who has said no. */
  sten: uuidv7(),
};
const FAMILY = { elsa: "Lindqvist", alva: "Bergström", noor: "Hemlig", sten: "Ekman" };

const admin = async <T extends Record<string, unknown>>(
  statement: string,
  params: unknown[] = [],
) => (await t.query<T>("admin", statement, params)).rows;
const born = (age: number) => `${new Date().getUTCFullYear() - age}-01-01`;
const said = (who: string, purpose: string, source = "guardian") =>
  admin(
    `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source)
     VALUES ($1, $2, $3, 'default:1', $2, $4)`,
    [ids.club, who, purpose, source],
  );

beforeAll(async () => {
  t = await createTestDatabase();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    for (const [id, given, family, birth, hidden] of [
      [ids.manager, "Mats", "Mossberg", born(50), false],
      [ids.coach, "Erik", "Ek", born(40), false],
      [ids.elsa, "Elsa", FAMILY.elsa, born(9), false],
      [ids.alva, "Alva", FAMILY.alva, born(9), false],
      [ids.parent, "Petra", FAMILY.elsa, born(38), false],
      [ids.noor, "Noor", FAMILY.noor, born(9), true],
      [ids.sten, "Sten", FAMILY.sten, born(60), false],
    ] as const) {
      await c.query(
        `INSERT INTO people (id, given_name, family_name, birth_date, protected_identity)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, given, family, birth, hidden],
      );
      await c.query(
        "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
        [id, `${given.toLowerCase()}.${id.slice(-12)}@example.test`],
      );
    }
    await c.query("UPDATE people SET phone = '+46701234567' WHERE id = $1", [ids.sten]);
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency,
         consent_purposes)
       VALUES ($1, 'Sida IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK',
         '{photo_publication,name_publication}')`,
      [ids.club, `sida-${ids.club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [ids.club, ids.manager],
    );
    await c.query(
      "INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'Flickor 9', 'team')",
      [ids.team, ids.club],
    );
    for (const id of [ids.coach, ids.elsa, ids.alva, ids.noor, ids.sten]) {
      await c.query(
        "INSERT INTO club_profiles (club_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [ids.club, id],
      );
      await c.query(
        "INSERT INTO club_memberships (club_id, person_id, status, membership_type) VALUES ($1, $2, 'active', 'active')",
        [ids.club, id],
      );
      if (id === ids.sten) continue;
      await c.query(
        `INSERT INTO group_memberships (club_id, group_id, person_id, function)
         VALUES ($1, $2, $3, $4)`,
        [ids.club, ids.team, id, id === ids.coach ? "head_coach" : "member"],
      );
    }
    await c.query(
      `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights, status)
       VALUES ($1, $2, 'parent', '{receive_messages}', 'active')`,
      [ids.parent, ids.elsa],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  for (const who of [ids.elsa, ids.noor]) {
    await said(who, "name_publication");
    await said(who, "photo_publication");
  }
  await said(ids.coach, "name_publication", "self");
  await admin(
    `INSERT INTO club_public_sites (club_id, turned_on_at, blocks, group_items)
     VALUES ($1, now(), '[{"key":"news","shown":true},{"key":"groups","shown":true}]',
       '{match_reports,blog,squad}')`,
    [ids.club],
  );
  await t.db.withSystem("test", { clubId: ids.club }, (tx) =>
    tx.execute(sql`SELECT app.ensure_group_public_settings(${ids.club})`),
  );
  await admin("UPDATE group_public_settings SET items = '{match_reports,blog}'");
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await admin("DELETE FROM public_posts");
  await admin("DELETE FROM notifications");
  await admin("DELETE FROM outbox.events");
  await admin("UPDATE clubs SET public_post_approval = 'team'");
});

interface NewPost {
  kind?: "match_report" | "blog" | "news";
  title?: string;
  body?: string;
  author?: string | null;
  as?: "writer" | "group" | "club";
  activityId?: string | null;
  approvedBy?: string;
}
/** A post as the API leaves it when it is sent in. */
async function sent(input: NewPost = {}): Promise<string> {
  const id = uuidv7();
  const kind = input.kind ?? "blog";
  await admin(
    `INSERT INTO public_posts (id, club_id, group_id, kind, activity_id, title, body,
       author_person_id, status, submitted_as, submitted_at, approved_by_person_id, approved_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'submitted', $9, now(), $10,
       CASE WHEN $10::uuid IS NULL THEN NULL ELSE now() END)`,
    [
      id,
      ids.club,
      kind === "news" ? null : ids.team,
      kind,
      input.activityId ?? null,
      input.title ?? "Vi vann",
      input.body ?? "En bra match.",
      input.author === undefined ? ids.coach : input.author,
      input.as ?? "group",
      input.approvedBy ?? null,
    ],
  );
  await admin(
    `INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
     SELECT $1, $2, p.id, p.id FROM people p WHERE strpos($3, '@{' || p.id || '}') > 0`,
    [ids.club, id, input.body ?? ""],
  );
  return id;
}
const check = (postId: string, now?: Date) =>
  checkPublicPost(t.db, { clubId: ids.club, postId }, now ? () => now : undefined);
async function row(postId: string) {
  const [post] = await admin<{
    status: string;
    waiting_reason: string | null;
    title: string;
    body: string;
    pending: { status: string } | null;
    slug: string | null;
  }>("SELECT status, waiting_reason, title, body, pending, slug FROM public_posts WHERE id = $1", [
    postId,
  ]);
  return post!;
}
/** What a visitor gets of a post. */
async function visitor(postId: string) {
  const { slug } = await row(postId);
  return t.db.withActor({ actorKind: "anonymous" }, async (tx) => {
    const { rows } = await tx.execute<{
      post: {
        body: string;
        people: ({ givenName: string; familyName: string | null } | null)[];
        author: { givenName: string } | null;
        pictures: { id: string }[];
        showsChild: boolean;
      } | null;
    }>(sql`SELECT app.public_post(${ids.club}, ${slug}) AS post`);
    return rows[0]!.post;
  });
}
const served = async (pictureId: string) =>
  t.db.withActor({ actorKind: "anonymous" }, async (tx) => {
    const { rows } = await tx.execute<{ v: number | null }>(
      sql`SELECT app.public_picture_version(${ids.club}, ${pictureId}) AS v`,
    );
    return rows[0]!.v;
  });

const photo = () =>
  sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#22aa44" } })
    .composite([
      // The face to hide: red, in the upper left.
      {
        input: { create: { width: 200, height: 200, channels: 3, background: "#ff0000" } },
        left: 200,
        top: 200,
      },
    ])
    .withExif({
      IFD0: { ImageDescription: "secret place" },
      IFD3: { GPSLatitude: "59/1 19/1 0/1" },
    })
    .jpeg({ quality: 95 })
    .toBuffer();
const FACE = { x: 0.1, y: 0.2, width: 0.1, height: 0.2 };
interface NewPicture {
  recognisable?: "nobody" | "picked" | "others";
  people?: string[];
  masks?: (typeof FACE)[];
  alt?: string;
  data?: Buffer;
}
/** A picture as the API leaves it when it is uploaded; then processed and judged. */
async function pictureIn(postId: string, input: NewPicture = {}): Promise<string> {
  const id = uuidv7();
  const data = input.data ?? (await photo());
  await admin(
    `INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size, status,
       held_reason, held_at, recognisable, masks, alt)
     VALUES ($1, $2, 'post', $3, 'image/jpeg', $4, 'processing', 'not_ready', now(), $5, $6, $7)`,
    [
      id,
      ids.club,
      postId,
      data.length,
      input.recognisable ?? "nobody",
      JSON.stringify(input.masks ?? []),
      input.alt ?? "Laget jublar",
    ],
  );
  for (const person of input.people ?? []) {
    await admin(
      "INSERT INTO public_picture_people (club_id, picture_id, person_id) VALUES ($1, $2, $3)",
      [ids.club, id, person],
    );
  }
  await storage.putObject(publicUploadKey(id), data, "image/jpeg");
  return id;
}
const process_ = (pictureId: string) =>
  processPublicPicture({ db: t.db, storage, scanner: null }, { clubId: ids.club, pictureId });
const file = (id: string, px: number) =>
  storage.getObject(publicPictureKey(id, px), { maxBytes: 5_000_000 });
const pictureRow = async (id: string) =>
  (
    await admin<{
      visibility: string;
      held_reason: string | null;
      status: string;
      version: number;
    }>("SELECT visibility, held_reason, status, version FROM public_pictures WHERE id = $1", [id])
  )[0];

const handler = notificationsHandler({
  channels: { email: true, push: true },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});
/** The notices of everything that happened, in order. */
async function deliver() {
  const events = await admin<{ id: string }>(
    `SELECT id FROM outbox.events WHERE type LIKE 'public_%' AND type <> 'public_post.submitted'
     ORDER BY id`,
  );
  for (const { id } of events) await outbox.dispatch(t.db, id, [handler]);
  const told = await admin<{ who: string; type: string; params: unknown; category: string }>(
    "SELECT recipient_person_id AS who, type, params, category FROM notifications ORDER BY id",
  );
  const name = (id: string) => Object.entries(ids).find(([, v]) => v === id)?.[0];
  return {
    // Sorted: those told by one statement have no order among them.
    list: told.map((n) => `${name(n.who)}: ${n.type}`).sort(),
    raw: JSON.stringify(told.map((n) => [n.params, n.category])),
  };
}

describe("whether a post is published", () => {
  it("a coach's is at once, a second check changes nothing, and its address is the team and the day", async () => {
    const id = await sent();
    expect((await check(id)).post).toBe("published");
    const first = await row(id);
    expect(first.status).toBe("published");
    expect(first.slug).toMatch(/^flickor-9-\d{4}-\d\d-\d\d$/);
    expect((await check(id)).post).toBe("unchanged");
    const second = await sent();
    await check(second);
    expect((await row(second)).slug).toBe(`${first.slug}-2`);
    const news = await sent({
      kind: "news",
      as: "club",
      title: "Årsmöte: välkomna!",
      author: ids.manager,
    });
    await check(news);
    expect((await row(news)).slug).toBe("arsmote-valkomna");
  });

  it.each([
    ["a writer who may not publish", { as: "writer" }, "needs_approval"],
    ["a child, whatever they may do", { as: "club", author: ids.elsa }, "minor_author"],
    ["a name of somebody who may not be shown", { body: "Alva var bäst." }, "name_in_text"],
    ["a protected person's name", { body: "Noor var bäst." }, "name_in_text"],
    ["a child's family name", { body: `${FAMILY.elsa} var bäst.` }, "name_in_text"],
    ["a child's name in a title", { title: "Elsa avgjorde" }, "name_in_text"],
    [
      "a member outside the team, by both names",
      { body: `Tack Sten ${FAMILY.sten}!` },
      "name_in_text",
    ],
    ["somebody's phone number", { body: "Ring 073-111 22 33." }, "name_in_text"],
    [
      "a member's number in the club's news",
      { kind: "news", as: "club", author: ids.manager, body: "Ring 070-123 45 67." },
      "name_in_text",
    ],
  ] as const)("%s waits", async (_what, input, reason) => {
    const id = await sent(input);
    expect((await check(id)).post).toBe(reason);
    expect(await row(id)).toMatchObject({ status: "waiting", waiting_reason: reason, slug: null });
    expect(await visitor(id)).toBeNull();
    await check(id);
    const { list, raw } = await deliver();
    // Once, to those who may read it; and nothing says why.
    expect(list).toEqual(
      "kind" in input
        ? [] // the manager's own: nobody else publishes for the club
        : [`${"author" in input ? "coach" : "manager"}: public_post.waiting`],
    );
    expect(raw).not.toMatch(/name_in_text|minor|Alva|Noor|Elsa/);
  });

  it("where the club approves everything, a coach's waits for the club and the club's own does not", async () => {
    await admin("UPDATE clubs SET public_post_approval = 'club'");
    expect((await check(await sent())).post).toBe("club_approves");
    expect((await check(await sent({ as: "club", author: ids.manager }))).post).toBe("published");
  });

  it("approved, it is out, also with a name somebody has read", async () => {
    const id = await sent({
      as: "writer",
      author: ids.elsa,
      body: "Alva var bäst.",
      approvedBy: ids.coach,
    });
    expect((await check(id)).post).toBe("published");
    expect((await deliver()).list).toContain("elsa: public_post.published");
  });

  it("the club's own contacts may stand in a post", async () => {
    await admin(
      "INSERT INTO public_contacts (club_id, label, email, phone) VALUES ($1, 'Kansli', 'kansli@sida.example', '08-123 456 78')",
      [ids.club],
    );
    const body = "Mejla kansli@sida.example eller ring +46 8 123 456 78.";
    expect((await check(await sent({ body }))).post).toBe("published");
  });

  it("a report of a children's match waits until it is over, and one is shown for a match", async () => {
    const activity = uuidv7();
    const starts = new Date(Date.now() - 3_600_000);
    await admin(
      `INSERT INTO activities (id, club_id, kind, title, opponent, starts_at, ends_at,
         created_by_person_id)
       VALUES ($1, $2, 'match', 'Match', 'Ankeborg', $3, $4, $5)`,
      [activity, ids.club, starts, new Date(starts.getTime() + 5_400_000), ids.coach],
    );
    await admin(
      "INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($1, $2, $3)",
      [ids.club, activity, ids.team],
    );
    const report = () => sent({ kind: "match_report", activityId: activity });
    const id = await report();
    expect((await check(id)).post).toBe("match_not_over");
    expect((await deliver()).list).toEqual([]);
    expect(await duePublicPosts(t.db)).toBe(0);
    const later = new Date(Date.now() + 3_600_000);
    expect(await duePublicPosts(t.db, () => later)).toBe(1);
    expect((await row(id)).status).toBe("published");
    const second = await report();
    expect((await check(second, later)).post).toBe("report_exists");
    expect((await row(second)).status).toBe("returned");
  });

  it("a change to what is out stays unseen until it passes", async () => {
    const id = await sent({ as: "writer", approvedBy: ids.manager, body: "Först." });
    await check(id);
    await admin(
      `UPDATE public_posts SET pending = '{"title": "Ny", "body": "Alva!", "status": "submitted"}',
         approved_by_person_id = NULL, approved_at = NULL WHERE id = $1`,
      [id],
    );
    expect((await check(id)).post).toBe("needs_approval");
    expect(await row(id)).toMatchObject({
      status: "published",
      body: "Först.",
      pending: { status: "waiting" },
    });
    expect((await visitor(id))?.body).toBe("Först.");
    await admin(
      "UPDATE public_posts SET approved_at = now(), approved_by_person_id = $2 WHERE id = $1",
      [id, ids.manager],
    );
    expect((await check(id)).post).toBe("changed");
    expect(await row(id)).toMatchObject({
      title: "Ny",
      body: "Alva!",
      pending: null,
      waiting_reason: null,
    });
  });
});

describe("names in what is out", () => {
  it("a child's typed first name becomes a mention, and goes with the yes", async () => {
    const id = await sent({ body: "Elsa gjorde mål. Elsas bästa match!" });
    expect((await check(id)).post).toBe("published");
    const token = mentionToken(ids.elsa);
    expect((await row(id)).body).toBe(`${token} gjorde mål. ${token}s bästa match!`);
    const post = await visitor(id);
    expect(post?.body).toBe("@{0} gjorde mål. @{0}s bästa match!");
    expect(post?.people).toEqual([{ givenName: "Elsa", familyName: null, child: true }]);
    expect(post?.showsChild).toBe(true);
    expect((await deliver()).list).toEqual([
      "coach: public_post.published",
      "elsa: public_page.shown",
      "parent: public_page.shown",
    ]);
    await admin(
      "UPDATE consents SET revoked_at = now() WHERE person_id = $1 AND purpose = 'name_publication'",
      [ids.elsa],
    );
    try {
      expect((await visitor(id))?.people).toEqual([null]);
    } finally {
      await admin("UPDATE consents SET revoked_at = NULL WHERE person_id = $1", [ids.elsa]);
    }
  });

  it("mentions of whoever may not be named are nobody, without a hint", async () => {
    const body = [ids.alva, ids.noor, uuidv7()].map(mentionToken).join(" ");
    const id = await sent({ body });
    expect((await check(id)).post).toBe("published");
    const post = await visitor(id);
    expect(post?.people).toEqual([null, null]);
    expect(post?.body).toMatch(/^@\{\d\} @\{\d\} @\{\}$/);
    // Nobody is told whom it was about, and those not shown get no notice.
    expect((await deliver()).list).toEqual(["coach: public_post.published"]);
  });
});

describe("pictures", () => {
  it("is out with its post in three sizes, without its metadata, and the upload is gone", async () => {
    const post = await sent();
    const id = await pictureIn(post, { recognisable: "picked", people: [ids.elsa] });
    expect(await process_(id)).toBe("ready");
    expect(await check(post)).toEqual({ post: "published", pictures: ["shown"] });
    for (const px of PUBLIC_POST_PICTURE_SIZES) {
      const bytes = (await file(id, px))!;
      const meta = await sharp(bytes).metadata();
      expect(meta).toMatchObject({ format: "webp", width: px, height: px / 2 });
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(bytes.includes("secret place")).toBe(false);
    }
    expect(await storage.getObject(publicUploadKey(id), { maxBytes: 5_000_000 })).toBeNull();
    expect((await visitor(post))?.pictures.map((p) => p.id)).toEqual([id]);
    expect(await served(id)).toBe(1);
    const [size] = await admin<{ n: string }>(
      "SELECT stored_bytes::text AS n FROM public_pictures WHERE id = $1",
      [id],
    );
    expect(Number(size!.n)).toBeGreaterThan(0);
  });

  it("is not served without everyone's yes, and the post goes out as if it were not there", async () => {
    const post = await sent();
    const cases = {
      alva: await pictureIn(post, { recognisable: "picked", people: [ids.elsa, ids.alva] }),
      noor: await pictureIn(post, { recognisable: "picked", people: [ids.elsa, ids.noor] }),
      others: await pictureIn(post, { recognisable: "others" }),
      gone: await pictureIn(post, { recognisable: "picked", people: [] }),
      fine: await pictureIn(post),
    };
    for (const id of Object.values(cases)) await process_(id);
    const result = await check(post);
    expect(result.post).toBe("published");
    expect(result.pictures).toEqual([
      "consent_missing",
      "protected",
      "others_recognisable",
      "consent_missing",
      "shown",
    ]);
    const seen = await visitor(post);
    expect(seen?.pictures).toEqual([
      { id: cases.fine, alt: "Laget jublar", width: 1600, height: 800, version: 1 },
    ]);
    // The same answer for a held picture and one that does not exist.
    for (const id of [cases.alva, cases.noor, cases.others, cases.gone, uuidv7()]) {
      expect(await served(id)).toBeNull();
    }
    // The writer hears that pictures wait; never whose yes is missing, or that
    // somebody is protected. Somebody else looks at the opponents.
    const { list, raw } = await deliver();
    expect(list.filter((l) => l === "coach: public_picture.held")).toHaveLength(4);
    expect(list).toContain("manager: public_post.waiting");
    expect(raw).not.toMatch(/protected|consent|alva|noor/i);
  });

  it("a yes taken back or a protected identity counts at once; the nightly job notes it", async () => {
    const post = await sent();
    const id = await pictureIn(post, { recognisable: "picked", people: [ids.elsa] });
    await process_(id);
    await check(post);
    expect(await served(id)).toBe(1);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [ids.elsa]);
    expect(await served(id)).toBeNull();
    await admin("UPDATE people SET protected_identity = false WHERE id = $1", [ids.elsa]);
    expect(await served(id)).toBe(1);
    await admin(
      "UPDATE consents SET revoked_at = now() WHERE person_id = $1 AND purpose = 'photo_publication'",
      [ids.elsa],
    );
    try {
      expect(await served(id)).toBeNull();
      expect((await visitor(post))?.pictures).toEqual([]);
      expect((await publicPagesRetention(t.db)).held).toBe(1);
      expect(await pictureRow(id)).toMatchObject({
        visibility: "held",
        held_reason: "consent_missing",
      });
      await admin("UPDATE public_pictures SET held_at = now() - interval '31 days' WHERE id = $1", [
        id,
      ]);
      expect((await publicPagesRetention(t.db)).pictures).toBe(1);
      expect(await pictureRow(id)).toBeUndefined();
    } finally {
      await admin("UPDATE consents SET revoked_at = NULL WHERE person_id = $1", [ids.elsa]);
    }
  });

  it("of a writer who may not publish waits for a look, also when added later", async () => {
    const post = await sent({ as: "writer", approvedBy: ids.coach, author: ids.parent });
    await check(post);
    const id = await pictureIn(post);
    await process_(id);
    expect((await check(post)).pictures).toEqual(["needs_approval"]);
    expect(await served(id)).toBeNull();
    expect((await deliver()).list).toContain("coach: public_post.waiting");
    await admin(
      "UPDATE public_pictures SET reviewed_at = now(), reviewed_by_person_id = $2 WHERE id = $1",
      [id, ids.coach],
    );
    expect((await check(post)).pictures).toEqual(["shown"]);
    expect(await served(id)).toBe(1);
  });

  it("a name in its description is looked at", async () => {
    const post = await sent();
    const id = await pictureIn(post, { alt: "Alva skjuter" });
    await process_(id);
    expect(await check(post)).toEqual({ post: "published", pictures: ["needs_approval"] });
  });

  it("a hidden face is gone from every size, also when it is hidden later", async () => {
    const isRed = async (id: string, px: number) => {
      const { data, info } = await sharp((await file(id, px))!)
        .raw()
        .toBuffer({ resolveWithObject: true });
      let red = 0;
      for (let i = 0; i < data.length; i += info.channels) {
        if (data[i]! > 150 && data[i + 1]! < 100 && data[i + 2]! < 100) red++;
      }
      return red > 0;
    };
    const post = await sent();
    const masked = await pictureIn(post, { masks: [FACE] });
    const later = await pictureIn(post);
    await process_(masked);
    await process_(later);
    await check(post);
    for (const px of PUBLIC_POST_PICTURE_SIZES) {
      expect(await isRed(masked, px)).toBe(false);
      expect(await isRed(later, px)).toBe(true);
    }
    // As the API leaves it when a face is hidden in a picture that is out.
    await admin(
      `UPDATE public_pictures SET masks = $2, status = 'processing', visibility = 'held',
         held_reason = 'not_ready' WHERE id = $1`,
      [later, JSON.stringify([FACE])],
    );
    expect(await served(later)).toBeNull();
    expect(await process_(later)).toBe("ready");
    await check(post);
    for (const px of PUBLIC_POST_PICTURE_SIZES) expect(await isRed(later, px)).toBe(false);
    // A new address, so that no browser keeps the old one.
    expect(await served(later)).toBe(2);
  });

  it("masks follow the picture as it is turned, and reach its edges", async () => {
    const turned = await sharp({
      create: { width: 400, height: 200, channels: 3, background: "#ffffff" },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const images = await renderPostPicture(turned, [{ x: 0, y: 0.9, width: 1, height: 0.2 }]);
    const { data, info } = await sharp(images["1600"]!.data)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([200, 400]);
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    expect(at(199, 399)).toBeLessThan(120);
    expect(at(100, 340)).toBeGreaterThan(240);
  });

  it("removed while it was processed: no file is left; a bad file is not a picture", async () => {
    const post = await sent();
    const id = await pictureIn(post);
    await process_(id);
    await admin(
      "UPDATE public_pictures SET visibility = 'removed', status = 'processing', alt = NULL WHERE id = $1",
      [id],
    );
    await deletePublicPictureObjects(storage, [id]);
    await storage.putObject(publicUploadKey(id), await photo(), "image/jpeg");
    expect(await process_(id)).toBe("removed");
    for (const px of PUBLIC_POST_PICTURE_SIZES) expect(await file(id, px)).toBeNull();
    expect(await storage.getObject(publicUploadKey(id), { maxBytes: 5_000_000 })).toBeNull();
    const bad = await pictureIn(post, { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) });
    expect(await process_(bad)).toBe("failed");
    expect((await check(post)).pictures).toEqual([]);
  });
});

describe("what is deleted when", () => {
  it("reports after 90 days, drafts and posts taken away after 30, and no others", async () => {
    const [old, fresh, out] = [await sent(), await sent(), await sent()];
    await check(out);
    await admin(
      "INSERT INTO public_reports (club_id, post_id, reason, created_at) VALUES ($1, $2, 'other', now() - interval '91 days'), ($1, $2, 'other', now())",
      [ids.club, out],
    );
    await admin("ALTER TABLE public_posts DISABLE TRIGGER USER");
    await admin(
      "UPDATE public_posts SET status = 'draft', updated_at = now() - interval '31 days' WHERE id = $1",
      [old],
    );
    await admin("UPDATE public_posts SET status = 'draft' WHERE id = $1", [fresh]);
    await admin("UPDATE public_posts SET updated_at = now() - interval '2 years' WHERE id = $1", [
      out,
    ]);
    await admin("ALTER TABLE public_posts ENABLE TRIGGER USER");
    expect(await publicPagesRetention(t.db)).toMatchObject({ reports: 1, posts: 1 });
    const left = await admin<{ id: string }>("SELECT id FROM public_posts ORDER BY id");
    expect(left.map((p) => p.id)).toEqual([fresh, out]);
  });

  it("children's names and pictures after the club's months; adults' stay", async () => {
    const body = `${mentionToken(ids.elsa)} och ${mentionToken(ids.coach)}`;
    const id = await sent({ body });
    const child = await pictureIn(id, { recognisable: "picked", people: [ids.elsa] });
    const nobody = await pictureIn(id);
    await process_(child);
    await process_(nobody);
    await check(id);
    expect((await visitor(id))?.pictures).toHaveLength(2);
    await admin(
      "UPDATE public_posts SET published_at = now() - interval '13 months' WHERE id = $1",
      [id],
    );
    // At the first request after, before any job.
    const aged = await visitor(id);
    expect(aged?.pictures.map((p) => p.id)).toEqual([nobody]);
    expect(aged?.people.filter(Boolean)).toEqual([
      { givenName: "Erik", familyName: "Ek", child: false },
    ]);
    expect(await served(child)).toBeNull();
    expect(await publicPagesRetention(t.db)).toMatchObject({ names: 1, pictures: 1 });
    expect((await row(id)).body).toBe(`@{} och ${mentionToken(ids.coach)}`);
    const [event] = await admin<{ payload: { pictureIds: string[] } }>(
      "SELECT payload FROM outbox.events WHERE type = 'public_pictures.deleted'",
    );
    expect(event!.payload.pictureIds).toEqual([child]);
  });
});
