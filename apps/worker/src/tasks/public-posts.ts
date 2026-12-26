// SPDX-License-Identifier: AGPL-3.0-only
// Posts and pictures of the public pages (P3.11 part B, ADR 0077, decision
// 11): the one place that decides what is published and which picture shows.
// - public_posts:check (outbox: a post was sent in, approved or changed):
//   reads consents and protection now, looks for names typed by hand, and
//   publishes the post or notes why it waits; judges its pictures. Running it
//   again changes nothing.
// - processPostPicture (public_pages:process_picture for a post's picture):
//   checks the upload, hides faces in the pixels, makes the sizes and deletes
//   the upload, then judges it. New faces to hide are made from the largest
//   stored image, which is all that is left of the picture.
// - public_posts:due (every minute): reports of children's matches that are
//   over.
// - public_pages:retention (daily): reports, held pictures, drafts, and names
//   and pictures of children.
// IDs and codes only in logs; never a text or a name.

import { audit, type Database, outbox, sql, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  approvalNeeded,
  contactDetails,
  mentionToken,
  phoneKey,
  pictureVerdict,
  postVerdict,
  PUBLIC_POST_PICTURE_SIZES,
  type PublicHeldReason,
  type PublicMask,
  publicPictureKey,
  type PublicPostKind,
  type PublicPostStatus,
  type PublicRecognisable,
  type PublicSubmittedAs,
  publicUploadKey,
  type PublicWaitingReason,
  publishAfter,
  typedNames,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";
import sharp from "sharp";

import {
  MAX_INPUT_PIXELS,
  readCheckedUpload,
  renderContentPicture,
  type RenderedPicture,
} from "../content-pictures.ts";
import { namedPeople } from "../presenters/public-post-names.ts";

const LARGEST = Math.max(...PUBLIC_POST_PICTURE_SIZES);
const VARIANTS = Object.fromEntries(
  PUBLIC_POST_PICTURE_SIZES.map((px) => [String(px), px]),
) as Record<string, number>;
const STORED_MAX_BYTES = 8 * 1024 * 1024;
const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
/** A text array parameter: names may hold quotes and commas. */
const texts = (values: readonly string[]) =>
  sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

// --- Pictures: hiding faces and making the sizes ----------------------------------------

/**
 * The images of a post's picture. Masks are filled in the pixels of the
 * largest one, and every size is made from that: nothing under a mask is in
 * any file. They are shares of the picture turned the right way up.
 */
export async function renderPostPicture(
  data: Buffer,
  masks: readonly PublicMask[],
): Promise<Record<string, RenderedPicture>> {
  const { data: upright, info } = await sharp(data, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "error",
  })
    .rotate()
    .resize(LARGEST, LARGEST, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .png({ compressionLevel: 1 })
    .toBuffer({ resolveWithObject: true });
  const areas = masks.flatMap((m) => {
    // Outwards to whole pixels, inside the picture.
    const left = Math.min(info.width - 1, Math.floor(m.x * info.width));
    const top = Math.min(info.height - 1, Math.floor(m.y * info.height));
    const right = Math.min(info.width, Math.ceil((m.x + m.width) * info.width));
    const bottom = Math.min(info.height, Math.ceil((m.y + m.height) * info.height));
    if (right <= left || bottom <= top) return [];
    const fill = {
      width: right - left,
      height: bottom - top,
      channels: 3 as const,
      background: "#4b5563",
    };
    return [{ input: { create: fill }, left, top }];
  });
  const hidden =
    areas.length > 0
      ? await sharp(upright).composite(areas).png({ compressionLevel: 1 }).toBuffer()
      : upright;
  return renderContentPicture(hidden, VARIANTS);
}

async function deleteImages(storage: ObjectStorage, pictureId: string): Promise<void> {
  for (const px of PUBLIC_POST_PICTURE_SIZES) {
    await storage.deleteObject(publicPictureKey(pictureId, px));
  }
}

interface PictureDeps {
  db: Database;
  storage: ObjectStorage;
  scanner: VirusScanner | null;
}
export type PostPictureOutcome = "ready" | "infected" | "failed" | "removed";

/** The upload, or new faces to hide in a picture that is stored already. */
export async function processPostPicture(
  { db, storage, scanner }: PictureDeps,
  { clubId, pictureId }: { clubId: string; pictureId: string },
): Promise<PostPictureOutcome> {
  const { rows } = await db.withSystem("public_pages:process_picture", { clubId }, (tx) =>
    tx.execute<{
      content_type: string;
      size: number;
      masks: PublicMask[];
      stored: boolean;
      mask_version: string;
    }>(sql`
      SELECT content_type, size, masks, width IS NOT NULL AS stored, masks::text AS mask_version
      FROM public.public_pictures
      WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid AND purpose = 'post'
        AND status = 'processing' AND visibility <> 'removed'`),
  );
  const row = rows[0];
  const uploadKey = publicUploadKey(pictureId);
  if (!row) {
    // Taken away, or done before: an upload that came late is not kept.
    await storage.deleteObject(uploadKey);
    return "removed";
  }
  const data = row.stored
    ? ((await storage.getObject(publicPictureKey(pictureId, LARGEST), {
        maxBytes: STORED_MAX_BYTES,
      })) ?? "failed")
    : await readCheckedUpload(
        { storage, scanner },
        { key: uploadKey, contentType: row.content_type, size: row.size },
      );
  let outcome: "ready" | "infected" | "failed" = typeof data === "string" ? data : "ready";
  let images: Record<string, RenderedPicture> = {};
  if (typeof data !== "string") {
    try {
      images = await renderPostPicture(data, row.masks);
    } catch {
      outcome = "failed";
    }
  }
  const files = Object.entries(images);
  for (const [px, image] of files) {
    await storage.putObject(publicPictureKey(pictureId, Number(px)), image.data, "image/webp");
  }
  const largest = images[String(LARGEST)];
  const result = await db.withSystem(
    "public_pages:process_picture",
    { clubId },
    async (tx): Promise<PostPictureOutcome | "again"> => {
      const { rows: updated } = await tx.execute<{ post_id: string; same: boolean }>(sql`
        UPDATE public.public_pictures SET
          status = CASE WHEN masks::text <> ${row.mask_version} AND ${outcome} = 'ready'
            THEN 'processing' WHEN ${outcome} = 'ready' THEN 'ready' ELSE 'failed' END,
          width = coalesce(${largest?.width ?? null}::int, width),
          height = coalesce(${largest?.height ?? null}::int, height),
          stored_bytes = ${files.reduce((sum, [, i]) => sum + i.data.length, 0)}::bigint,
          version = version + CASE WHEN ${row.stored} THEN 1 ELSE 0 END
        WHERE club_id = ${clubId}::uuid AND id = ${pictureId}::uuid AND status = 'processing'
          AND visibility <> 'removed'
        RETURNING post_id, masks::text = ${row.mask_version} AS same`);
      const picture = updated[0];
      if (!picture) return "removed";
      // Faces were added meanwhile: once more, from what is stored now.
      if (!picture.same && outcome === "ready") return "again";
      await outbox.publish(tx, "public_post.submitted", { clubId, postId: picture.post_id });
      return outcome;
    },
  );
  // Only now: a job that failed above finds the upload when it runs again.
  if (!row.stored) await storage.deleteObject(uploadKey);
  if (result === "again")
    return processPostPicture({ db, storage, scanner }, { clubId, pictureId });
  if (result === "removed") await deleteImages(storage, pictureId);
  return result;
}

// --- The check ----------------------------------------------------------------------------

interface CheckedPost {
  id: string;
  group_id: string | null;
  kind: PublicPostKind;
  activity_id: string | null;
  title: string;
  body: string;
  status: PublicPostStatus;
  pending: { title: string; body: string; status: PublicPostStatus } | null;
  waiting_reason: PublicWaitingReason | null;
  submitted_as: PublicSubmittedAs;
  approved: boolean;
  author_person_id: string | null;
  minor_author: boolean;
  club_approves: boolean;
  childrens: boolean;
  child_pictures: boolean;
  starts_at: string | null;
  ends_at: string | null;
}

interface CheckedPicture {
  id: string;
  status: string;
  visibility: "held" | "shown" | "hidden";
  held_reason: PublicHeldReason | null;
  recognisable: PublicRecognisable;
  reviewed: boolean;
  alt: string;
  picked: { protected: boolean; mayBeShown: boolean; child: boolean }[];
}

async function lockPost(tx: Tx, clubId: string, postId: string): Promise<CheckedPost | null> {
  await tx.execute(sql`
    SELECT 1 FROM public.public_posts WHERE club_id = ${clubId}::uuid AND id = ${postId}::uuid FOR UPDATE`);
  const { rows } = await tx.execute<CheckedPost & Record<string, unknown>>(sql`
    SELECT p.id, p.group_id, p.kind, p.activity_id, p.title, p.body, p.status, p.pending,
      p.waiting_reason, p.submitted_as, p.approved_at IS NOT NULL AS approved, p.author_person_id,
      (p.author_person_id IS NOT NULL AND coalesce(a.birth_date > (now() AT TIME ZONE c.time_zone)::date
        - make_interval(years => app.adult_age(c.country)), true)) AS minor_author,
      c.public_post_approval = 'club' AS club_approves,
      coalesce(app.is_childrens_group(p.group_id), false) AS childrens,
      app.child_pictures_shown(c.country) AS child_pictures,
      m.starts_at, m.ends_at
    FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
    LEFT JOIN public.people a ON a.id = p.author_person_id
    LEFT JOIN public.activities m ON m.id = p.activity_id
    WHERE p.club_id = ${clubId}::uuid AND p.id = ${postId}::uuid`);
  return rows[0] ?? null;
}

async function lockPictures(tx: Tx, clubId: string, postId: string): Promise<CheckedPicture[]> {
  const { rows } = await tx.execute<CheckedPicture & Record<string, unknown>>(sql`
    WITH pictures AS MATERIALIZED (
      SELECT k.* FROM public.public_pictures k
      WHERE k.post_id = ${postId}::uuid AND k.visibility <> 'removed' ORDER BY k.id FOR UPDATE),
    picked AS MATERIALIZED (
      SELECT x.picture_id, x.person_id FROM public.public_picture_people x
      WHERE x.picture_id IN (SELECT id FROM pictures)),
    allowed AS MATERIALIZED (
      SELECT person_id FROM app.publishable_people(${clubId}::uuid, 'photo_publication',
        ARRAY(SELECT person_id FROM picked)))
    SELECT k.id, k.status, k.visibility, k.held_reason, k.recognisable,
      k.reviewed_at IS NOT NULL AS reviewed, k.alt,
      coalesce((SELECT jsonb_agg(jsonb_build_object(
          'protected', p.protected_identity OR coalesce(cp.protected_identity_club, false),
          'mayBeShown', EXISTS (SELECT 1 FROM allowed a WHERE a.person_id = p.id),
          'child', coalesce(p.birth_date > (now() AT TIME ZONE c.time_zone)::date
            - make_interval(years => app.adult_age(c.country)), true)))
        FROM picked x JOIN public.people p ON p.id = x.person_id
        JOIN public.clubs c ON c.id = ${clubId}::uuid
        LEFT JOIN public.club_profiles cp ON cp.club_id = c.id AND cp.person_id = p.id
        WHERE x.picture_id = k.id), '[]') AS picked
    FROM pictures k`);
  return rows;
}

/**
 * Somebody's own email address or phone number. A team's post holds only the
 * club's public contacts; the club's own news anything but its people's.
 */
async function hasPrivateContacts(
  tx: Tx,
  clubId: string,
  post: CheckedPost,
  text: string,
): Promise<boolean> {
  const { emails, phones } = contactDetails(text);
  if (emails.length + phones.length === 0) return false;
  const { rows: known } = await tx.execute<{ email: string | null; phone: string | null }>(sql`
    SELECT lower(email) AS email, phone FROM public.public_contacts WHERE club_id = ${clubId}::uuid`);
  const others = {
    emails: emails.filter((e) => !known.some((k) => k.email === e)),
    phones: phones.filter((p) => !known.some((k) => k.phone && phoneKey(k.phone) === p)),
  };
  if (others.emails.length + others.phones.length === 0) return false;
  if (post.group_id) return true;
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.accounts a
      JOIN public.club_profiles cp ON cp.person_id = a.person_id AND cp.club_id = ${clubId}::uuid
      WHERE lower(a.email) = ANY (${texts(others.emails)})
    ) OR EXISTS (
      SELECT 1 FROM public.club_profiles cp JOIN public.people p ON p.id = cp.person_id
      WHERE cp.club_id = ${clubId}::uuid AND p.phone IS NOT NULL
        AND right(regexp_replace(p.phone, '\\D', '', 'g'), 8) = ANY (${texts(others.phones)})
    ) AS found`);
  return rows[0]!.found;
}

/** A name typed by hand becomes a mention, so that it goes when the yes does. */
async function linkNames(
  tx: Tx,
  clubId: string,
  post: CheckedPost,
  body: string,
  personIds: readonly string[],
): Promise<void> {
  if (personIds.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.public_post_mentions (club_id, post_id, token, person_id)
    SELECT ${clubId}::uuid, ${post.id}::uuid, x, x FROM unnest(${uuids(personIds)}::uuid[]) x
    ON CONFLICT (post_id, token) DO NOTHING`);
  await tx.execute(
    post.pending
      ? sql`UPDATE public.public_posts SET pending = jsonb_set(pending, '{body}', to_jsonb(${body}::text))
          WHERE id = ${post.id}::uuid`
      : sql`UPDATE public.public_posts SET body = ${body} WHERE id = ${post.id}::uuid`,
  );
}

/**
 * The address: news by its title; a team's post by the team and the day,
 * since a name in an address could not be taken back.
 */
async function newSlug(tx: Tx, clubId: string, postId: string): Promise<string> {
  const { rows } = await tx.execute<{ base: string; taken: string[] }>(sql`
    WITH base AS (
      SELECT CASE WHEN p.group_id IS NULL
          THEN coalesce(nullif(trim(BOTH '-' FROM left(app.public_slug(p.title), 80)), ''), 'news')
          ELSE left(s.slug, 80) || '-' || to_char(coalesce(a.starts_at, now()) AT TIME ZONE c.time_zone,
            'YYYY-MM-DD') END AS slug
      FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
      LEFT JOIN public.group_public_settings s ON s.group_id = p.group_id
      LEFT JOIN public.activities a ON a.id = p.activity_id
      WHERE p.id = ${postId}::uuid)
    SELECT b.slug AS base, coalesce((SELECT array_agg(p.slug) FROM public.public_posts p
      WHERE p.club_id = ${clubId}::uuid AND (p.slug = b.slug OR p.slug LIKE b.slug || '-%')), '{}') AS taken
    FROM base b`);
  const { base, taken } = rows[0]!;
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(slug)) return slug;
  }
}

export type CheckOutcome =
  "published" | "changed" | "unchanged" | "gone" | "report_exists" | PublicWaitingReason;

export interface CheckResult {
  post: CheckOutcome;
  pictures: ("shown" | PublicHeldReason)[];
}

export function checkPublicPost(
  db: Database,
  { clubId, postId }: { clubId: string; postId: string },
  now: () => Date = () => new Date(),
): Promise<CheckResult> {
  return db.withSystem("public_posts:check", { clubId }, async (tx) => {
    // News get their address from the title: one at a time in a club.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('public_posts:' || ${clubId}, 0))`,
    );
    const post = await lockPost(tx, clubId, postId);
    if (!post || post.status === "withdrawn") return { post: "gone", pictures: [] };
    const pictures = await lockPictures(tx, clubId, postId);
    const text = post.pending ?? post;
    const sent = text.status === "submitted" || text.status === "waiting";
    const live = post.status === "published";
    const people = await namedPeople(
      tx,
      clubId,
      { groupId: post.group_id, authorPersonId: post.minor_author ? null : post.author_person_id },
      [text.title, text.body, ...pictures.map((p) => p.alt)].join("\n"),
    );
    const names = typedNames({ body: text.body, others: [text.title] }, people);
    const result: CheckResult = { post: "unchanged", pictures: [] };

    if (sent) {
      if (names.linked.length > 0) {
        await linkNames(tx, clubId, post, names.body, names.linked);
      }
      const after =
        post.kind === "match_report" && post.childrens && post.starts_at
          ? publishAfter({
              startsAt: new Date(post.starts_at),
              endsAt: post.ends_at ? new Date(post.ends_at) : null,
            })
          : null;
      const verdict = postVerdict({
        submittedAs: post.submitted_as,
        minorAuthor: post.minor_author,
        clubApproves: post.club_approves,
        approved: post.approved,
        nameInText:
          names.hold || (await hasPrivateContacts(tx, clubId, post, `${text.title}\n${text.body}`)),
        matchNotOver: after !== null && after > now(),
      });
      if (verdict.result === "wait") {
        result.post = verdict.reason;
        await tx.execute(sql`
          UPDATE public.public_posts SET waiting_reason = ${verdict.reason},
            publish_after = ${verdict.reason === "match_not_over" ? after : null},
            status = CASE WHEN pending IS NULL THEN 'waiting' ELSE status END,
            pending = CASE WHEN pending IS NULL THEN NULL
              ELSE pending || '{"status": "waiting"}'::jsonb END
          WHERE id = ${postId}::uuid`);
        if (verdict.reason !== "match_not_over" && verdict.reason !== post.waiting_reason) {
          await outbox.publish(tx, "public_post.waiting", { clubId, postId });
        }
      } else if (post.pending) {
        result.post = "changed";
        await tx.execute(sql`
          UPDATE public.public_posts SET title = pending ->> 'title', body = pending ->> 'body',
            pending = NULL, waiting_reason = NULL, publish_after = NULL
          WHERE id = ${postId}::uuid`);
      } else {
        const { rows: other } = await tx.execute(sql`
          SELECT 1 FROM public.public_posts WHERE activity_id = ${post.activity_id}::uuid
            AND group_id = ${post.group_id}::uuid AND kind = 'match_report'
            AND status = 'published' AND id <> ${postId}::uuid`);
        if (other.length > 0) {
          // Somebody else's was first: the writer sees it when sending again.
          result.post = "report_exists";
          await tx.execute(sql`
            UPDATE public.public_posts SET status = 'returned', waiting_reason = NULL
            WHERE id = ${postId}::uuid`);
          await outbox.publish(tx, "public_post.returned", { clubId, postId });
        } else {
          result.post = "published";
          await tx.execute(sql`
            UPDATE public.public_posts SET status = 'published', published_at = now(),
              waiting_reason = NULL, publish_after = NULL, slug = ${await newSlug(tx, clubId, postId)}
            WHERE id = ${postId}::uuid`);
        }
      }
      if (result.post === "published" || result.post === "changed") {
        await audit.record(tx, {
          action: "public_post.published",
          resourceType: "public_post",
          resourceId: postId,
        });
        await outbox.publish(tx, "public_post.published", { clubId, postId });
      }
    }

    // Pictures are judged on their own: a text is out without those that wait.
    const needs = approvalNeeded({
      submittedAs: post.submitted_as,
      minorAuthor: post.minor_author,
      clubApproves: post.club_approves,
    });
    let newlyShown = false;
    let toLookAt = false;
    for (const picture of pictures) {
      // Reported: somebody who may publish decides.
      if (picture.visibility === "hidden" || picture.status === "failed") continue;
      const typed = typedNames({ body: "", others: [picture.alt] }, people);
      const verdict = pictureVerdict({
        ready: picture.status === "ready",
        recognisable: picture.recognisable,
        picked: picture.picked,
        childPictures: post.child_pictures ? "standing_consent" : "unavailable",
        reviewed: picture.reviewed,
        needsApproval: needs !== null || typed.hold,
      });
      result.pictures.push(verdict.result === "show" ? "shown" : verdict.reason);
      if (verdict.result === "show") {
        if (picture.visibility === "shown") continue;
        newlyShown = true;
        await tx.execute(sql`
          UPDATE public.public_pictures SET visibility = 'shown', held_reason = NULL, held_at = NULL
          WHERE id = ${picture.id}::uuid`);
        continue;
      }
      if (picture.visibility === "held" && picture.held_reason === verdict.reason) continue;
      await tx.execute(sql`
        UPDATE public.public_pictures SET visibility = 'held', held_reason = ${verdict.reason},
          held_at = coalesce(held_at, now())
        WHERE id = ${picture.id}::uuid`);
      if (verdict.reason === "not_ready") continue;
      await audit.record(tx, {
        action: "public_picture.held",
        resourceType: "public_picture",
        resourceId: picture.id,
      });
      // While it is a draft, the editor says so; nobody needs a notice.
      if (!sent && !live) continue;
      if (verdict.reason === "others_recognisable" || verdict.reason === "needs_approval") {
        toLookAt = true;
      }
      await outbox.publish(tx, "public_picture.held", { clubId, postId, pictureId: picture.id });
    }
    const out = live || result.post === "published";
    const waits = !["published", "changed", "unchanged", "match_not_over"].includes(result.post);
    if (toLookAt && out && !waits) {
      await outbox.publish(tx, "public_post.waiting", { clubId, postId });
    }
    if (out && (newlyShown || result.post === "published" || result.post === "changed")) {
      await outbox.publish(tx, "public_post.shown", { clubId, postId });
    }
    if (out) await outbox.publish(tx, "club.public_site.changed", { clubId });
    return result;
  });
}

const CheckPayload = z.object({ clubId: z.uuid(), postId: z.uuid() });

export function checkPublicPostTask(db: Database): Task {
  return async (payload, helpers) => {
    const ids = CheckPayload.parse(payload);
    const { post, pictures } = await checkPublicPost(db, ids);
    helpers.logger.info("public post checked", { postId: ids.postId, verdict: post, pictures });
  };
}

/** The check of a post, once however many asked for it meanwhile. */
export async function addCheck(tx: Tx, ids: { clubId: string; postId: string }): Promise<void> {
  await tx.execute(sql`
    SELECT graphile_worker.add_job('public_posts:check', ${JSON.stringify(ids)}::json,
      job_key := ${`public_posts:check:${ids.postId}`}, max_attempts := 10)`);
}

const DUE_BATCH = 200;

/** Reports of children's matches that are over by now. Returns how many were checked. */
export async function duePublicPosts(
  db: Database,
  now: () => Date = () => new Date(),
): Promise<number> {
  const { rows } = await db.withSystem("public_posts:due", {}, (tx) =>
    tx.execute<{ id: string; club_id: string }>(sql`
      SELECT id, club_id FROM public.public_posts
      WHERE waiting_reason IS NOT NULL AND waiting_reason = 'match_not_over'
        AND publish_after <= ${now()} ORDER BY publish_after LIMIT ${DUE_BATCH}`),
  );
  for (const row of rows) {
    await checkPublicPost(db, { clubId: row.club_id, postId: row.id }, now);
  }
  return rows.length;
}

export function duePublicPostsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const posts = await duePublicPosts(db);
    if (posts > 0) helpers.logger.info("public posts after their match", { posts });
  };
}

// --- Retention ------------------------------------------------------------------------------

const REPORTS_KEPT = "90 days";
const HELD_KEPT = "30 days";
const DRAFTS_KEPT = "30 days";
/** The bucket deletes uploads after two days; a phone may send one again until then. */
const UPLOADS_GIVEN_UP = "14 days";

export interface RetentionResult {
  reports: number;
  /** Pictures that were shown and may not be any more (a yes was taken back). */
  held: number;
  pictures: number;
  posts: number;
  /** Children's names taken out of old posts. */
  names: number;
}

/** One club at a time: its pictures, drafts, reports and children's names. */
async function retainClub(tx: Tx, clubId: string): Promise<Omit<RetentionResult, never>> {
  const count = async (statement: ReturnType<typeof sql>) =>
    (await tx.execute(statement)).rowCount ?? 0;
  const club = sql`${clubId}::uuid`;
  const reports = await count(sql`
    DELETE FROM public.public_reports
    WHERE club_id = ${club} AND created_at < now() - ${REPORTS_KEPT}::interval`);
  await tx.execute(sql`
    UPDATE public.public_pictures SET status = 'failed'
    WHERE club_id = ${club} AND purpose = 'post' AND status = 'uploading'
      AND created_at < now() - ${UPLOADS_GIVEN_UP}::interval`);

  // Children in posts older than the club's months: the name leaves the text,
  // a picture goes with its files.
  const old = sql`
    SELECT p.id FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
    WHERE p.club_id = ${club} AND p.published_at < now() - make_interval(months => c.public_children_months)`;
  const child = (person: ReturnType<typeof sql>) => sql`
    EXISTS (SELECT 1 FROM public.people kid JOIN public.clubs c ON c.id = ${club}
      WHERE kid.id = ${person} AND coalesce(kid.birth_date > (now() AT TIME ZONE c.time_zone)::date
        - make_interval(years => app.adult_age(c.country)), true))`;
  const { rows: mentions } = await tx.execute<{ post_id: string; token: string }>(sql`
    DELETE FROM public.public_post_mentions m
    WHERE m.club_id = ${club} AND m.post_id IN (${old}) AND ${child(sql`m.person_id`)}
    RETURNING m.post_id, m.token`);
  for (const { post_id: postId, token } of mentions) {
    await tx.execute(sql`
      UPDATE public.public_posts SET body = replace(body, ${mentionToken(token)}, '@{}'),
        pending = CASE WHEN pending IS NOT NULL THEN jsonb_set(pending, '{body}',
          to_jsonb(replace(pending ->> 'body', ${mentionToken(token)}, '@{}'))) END
      WHERE id = ${postId}::uuid`);
  }

  // A yes that was taken back hides a picture at the next request; here it is
  // noted, so that its writer is told and it goes after a month.
  const { rows: held } = await tx.execute<{ id: string; post_id: string }>(sql`
    WITH shown AS MATERIALIZED (
      SELECT k.id, k.post_id FROM public.public_pictures k JOIN public.public_posts p ON p.id = k.post_id
      WHERE k.club_id = ${club} AND k.purpose = 'post' AND k.visibility = 'shown'
        AND p.status = 'published' AND k.recognisable = 'picked'),
    allowed AS MATERIALIZED (
      SELECT picture_id FROM app.public_post_pictures(${club}, ARRAY(SELECT DISTINCT post_id FROM shown)))
    UPDATE public.public_pictures k SET visibility = 'held', held_reason = 'consent_missing', held_at = now()
    FROM shown WHERE k.id = shown.id AND k.id NOT IN (SELECT picture_id FROM allowed)
    RETURNING k.id, k.post_id`);
  for (const picture of held) {
    await outbox.publish(tx, "public_picture.held", {
      clubId,
      postId: picture.post_id,
      pictureId: picture.id,
    });
  }

  // Pictures not shown for a month (also the rows of removed ones), those with
  // children in old posts, and what goes with a post.
  const { rows: gonePosts } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.public_posts
    WHERE club_id = ${club} AND status IN ('draft', 'returned', 'withdrawn')
      AND updated_at < now() - ${DRAFTS_KEPT}::interval`);
  const { rows: gonePictures } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.public_pictures k WHERE k.club_id = ${club} AND k.purpose = 'post'
      AND (k.visibility <> 'shown' AND coalesce(k.held_at, k.created_at) < now() - ${HELD_KEPT}::interval
        OR k.post_id = ANY (${uuids(gonePosts.map((p) => p.id))}::uuid[])
        OR k.post_id IN (${old}) AND EXISTS (SELECT 1 FROM public.public_picture_people x
          WHERE x.picture_id = k.id AND ${child(sql`x.person_id`)}))
    RETURNING k.id`);
  const posts = await count(sql`
    DELETE FROM public.public_posts WHERE id = ANY (${uuids(gonePosts.map((p) => p.id))}::uuid[])`);
  // At most a hundred to an event.
  for (let i = 0; i < gonePictures.length; i += 100) {
    await outbox.publish(tx, "public_pictures.deleted", {
      clubId,
      pictureIds: gonePictures.slice(i, i + 100).map((p) => p.id),
    });
  }
  if (gonePictures.length + mentions.length + held.length > 0) {
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }
  return {
    reports,
    held: held.length,
    pictures: gonePictures.length,
    posts,
    names: mentions.length,
  };
}

/** Deletes and ages what the rules say (docs/gdpr.md), one club per transaction. */
export async function publicPagesRetention(db: Database): Promise<RetentionResult> {
  const { rows: clubs } = await db.withSystem("public_pages:retention", {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`SELECT DISTINCT club_id FROM public.public_posts`),
  );
  const total: RetentionResult = { reports: 0, held: 0, pictures: 0, posts: 0, names: 0 };
  for (const { club_id: clubId } of clubs) {
    const part = await db.withSystem("public_pages:retention", { clubId }, (tx) =>
      retainClub(tx, clubId),
    );
    for (const key of Object.keys(total) as (keyof RetentionResult)[]) total[key] += part[key];
  }
  return total;
}

export function publicPagesRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    helpers.logger.info("public pages' retention", { ...(await publicPagesRetention(db)) });
  };
}
