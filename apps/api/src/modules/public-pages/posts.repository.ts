// SPDX-License-Identifier: AGPL-3.0-only
// Posts of the public pages and their pictures (P3.11 part B, ADR 0077), in
// the club's own context. What visitors read comes from migration 0118.
import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  PublicHeldReason,
  PublicMask,
  PublicPostKind,
  PublicPostStatus,
  PublicRecognisable,
  PublicReportReason,
  PublicSubmittedAs,
  PublicWaitingReason,
} from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

export interface PendingText {
  title: string;
  body: string;
  status: "draft" | "submitted" | "waiting" | "returned";
}

export interface PostRow {
  id: string;
  clubId: string;
  groupId: string | null;
  groupName: string | null;
  kind: PublicPostKind;
  activityId: string | null;
  revision: number;
  title: string;
  body: string;
  authorPersonId: string | null;
  status: PublicPostStatus;
  waitingReason: PublicWaitingReason | null;
  pending: PendingText | null;
  submittedAs: PublicSubmittedAs;
  submittedAt: string | null;
  returnedMessage: string | null;
  publishAfter: string | null;
  publishedAt: string | null;
  /** Its address while everyone can read it. */
  path: string | null;
}

export interface PictureRow {
  id: string;
  postId: string;
  status: "uploading" | "processing" | "ready" | "failed";
  visibility: "held" | "shown" | "hidden" | "removed";
  heldReason: PublicHeldReason | null;
  recognisable: PublicRecognisable;
  personIds: string[];
  alt: string | null;
  masks: PublicMask[];
  revision: number;
  position: number;
  width: number | null;
  height: number | null;
  contentType: string;
  size: number;
}

export interface ReportRow {
  id: string;
  postId: string;
  pictureId: string | null;
  reason: PublicReportReason;
  message: string | null;
  hid: boolean;
  createdAt: string;
}

/** The part of the page a post is shown in is on (app.public_post is the same rule). */
const POSTS = (where: SQL, order: SQL, limit: number) => sql`
  WITH page AS MATERIALIZED (
    SELECT p.* FROM public.public_posts p WHERE ${where} ORDER BY ${order} LIMIT ${limit}),
  states AS MATERIALIZED (
    SELECT st.* FROM (SELECT DISTINCT club_id, group_id FROM page
      WHERE group_id IS NOT NULL AND status = 'published') d
    CROSS JOIN LATERAL app.public_group_states(d.club_id, d.group_id) st)
  SELECT p.id, p.club_id AS "clubId", p.group_id AS "groupId", g.name AS "groupName", p.kind,
    p.activity_id AS "activityId", p.revision, p.title, p.body, p.author_person_id AS "authorPersonId",
    p.status, p.waiting_reason AS "waitingReason", p.pending, p.submitted_as AS "submittedAs",
    p.submitted_at AS "submittedAt", p.returned_message AS "returnedMessage",
    p.publish_after AS "publishAfter", p.published_at AS "publishedAt",
    CASE WHEN p.status = 'published' AND s.turned_on_at IS NOT NULL AND CASE p.kind
        WHEN 'news' THEN app.public_block_shown(p.club_id, 'news')
        WHEN 'match_report' THEN 'match_reports' = ANY (st.items)
        ELSE 'blog' = ANY (st.items) END
      THEN '/c/' || c.slug || '/news/' || p.slug END AS path
  FROM page p
  JOIN public.clubs c ON c.id = p.club_id
  LEFT JOIN public.club_public_sites s ON s.club_id = p.club_id
  LEFT JOIN public.groups g ON g.id = p.group_id
  LEFT JOIN states st ON st.group_id = p.group_id
  ORDER BY ${order}`;

async function posts(tx: Tx, where: SQL, order: SQL, limit: number): Promise<PostRow[]> {
  const { rows } = await tx.execute<PostRow & Record<string, unknown>>(POSTS(where, order, limit));
  return rows;
}

export async function findPost(tx: Tx, clubId: string, id: string): Promise<PostRow | null> {
  const where = sql`p.club_id = ${clubId} AND p.id = ${id}`;
  return (await posts(tx, where, sql`p.id`, 1))[0] ?? null;
}

/** Locks the post for a change; null when it is not the club's. */
export async function lockPost(tx: Tx, clubId: string, id: string): Promise<PostRow | null> {
  await tx.execute(sql`
    SELECT 1 FROM public.public_posts WHERE club_id = ${clubId} AND id = ${id} FOR UPDATE`);
  return findPost(tx, clubId, id);
}

/** A team's posts, or the club's own and every team's, newest first; `author`: only theirs. */
export function listPosts(
  tx: Tx,
  scope: { clubId: string; groupId: string | null; author: string | null },
  page: { cursor: string | null; limit: number },
): Promise<PostRow[]> {
  const where = sql`p.club_id = ${scope.clubId}
    ${scope.groupId ? sql`AND p.group_id = ${scope.groupId}` : sql``}
    ${scope.author ? sql`AND p.author_person_id = ${scope.author}` : sql``}
    ${page.cursor ? sql`AND p.id < ${page.cursor}` : sql``}`;
  return posts(tx, where, sql`p.id DESC`, page.limit);
}

/**
 * What somebody who may publish has to look at, the oldest first: posts that
 * wait (not for a match to end), pictures that need a look, and reports.
 */
export function waitingPosts(
  tx: Tx,
  scope: { clubId: string; groupId: string | null },
  page: { cursor: string | null; limit: number },
): Promise<PostRow[]> {
  const where = sql`p.club_id = ${scope.clubId}
    AND p.id IN (
      SELECT w.id FROM public.public_posts w WHERE w.club_id = ${scope.clubId}
        AND w.waiting_reason IS NOT NULL AND w.waiting_reason <> 'match_not_over'
      UNION SELECT k.post_id FROM public.public_pictures k WHERE k.club_id = ${scope.clubId}
        AND k.purpose = 'post' AND k.visibility = 'held'
        AND k.held_reason IN ('others_recognisable', 'needs_approval')
      UNION SELECT r.post_id FROM public.public_reports r WHERE r.club_id = ${scope.clubId}
        AND r.handled_at IS NULL)
    AND p.status IN ('waiting', 'published')
    ${scope.groupId ? sql`AND p.group_id = ${scope.groupId}` : sql``}
    ${page.cursor ? sql`AND p.id > ${page.cursor}` : sql``}`;
  return posts(tx, where, sql`p.id`, page.limit);
}

export async function picturesOf(tx: Tx, postIds: readonly string[]): Promise<PictureRow[]> {
  const { rows } = await tx.execute<PictureRow & Record<string, unknown>>(sql`
    SELECT k.id, k.post_id AS "postId", k.status, k.visibility, k.held_reason AS "heldReason",
      k.recognisable, k.alt, k.masks, k.revision, k.position, k.width, k.height,
      k.content_type AS "contentType", k.size,
      coalesce((SELECT jsonb_agg(x.person_id ORDER BY x.person_id)
        FROM public.public_picture_people x WHERE x.picture_id = k.id), '[]') AS "personIds"
    FROM public.public_pictures k
    WHERE k.post_id = ANY (${uuids(postIds)}::uuid[]) AND k.visibility <> 'removed'
    ORDER BY k.position, k.id`);
  return rows;
}

export async function pickedIn(tx: Tx, postId: string, pictureId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT x.person_id AS id FROM public.public_picture_people x
    JOIN public.public_pictures k ON k.id = x.picture_id
    WHERE x.picture_id = ${pictureId} AND k.post_id = ${postId}`);
  return rows.map((r) => r.id);
}

/** Who the posts mention: the token in the text and the person. */
export async function mentionsOf(
  tx: Tx,
  postIds: readonly string[],
): Promise<{ postId: string; token: string; personId: string }[]> {
  const { rows } = await tx.execute<{ postId: string; token: string; personId: string }>(sql`
    SELECT post_id AS "postId", token, person_id AS "personId"
    FROM public.public_post_mentions WHERE post_id = ANY (${uuids(postIds)}::uuid[])
    ORDER BY id`);
  return rows;
}

export async function openReportsOf(tx: Tx, postIds: readonly string[]): Promise<ReportRow[]> {
  const { rows } = await tx.execute<ReportRow & Record<string, unknown>>(sql`
    SELECT id, post_id AS "postId", picture_id AS "pictureId", reason, message, hid,
      created_at AS "createdAt"
    FROM public.public_reports
    WHERE post_id = ANY (${uuids(postIds)}::uuid[]) AND handled_at IS NULL
    ORDER BY id`);
  return rows;
}

/** The writer's place: what the team shows, whether its members may write, and their age. */
export async function writerFacts(
  tx: Tx,
  clubId: string,
  groupId: string | null,
  personId: string,
): Promise<{
  items: string[];
  memberPosts: boolean;
  member: boolean;
  adult: boolean;
  clubApproves: boolean;
}> {
  const { rows } = await tx.execute<{
    items: string[] | null;
    member_posts: boolean | null;
    member: boolean;
    adult: boolean;
    club_approves: boolean;
  }>(sql`
    SELECT
      (SELECT st.items FROM app.public_group_states(c.id, ${groupId}::uuid) st
        WHERE ${groupId}::uuid IS NOT NULL) AS items,
      (SELECT s.member_posts FROM public.group_public_settings s
        WHERE s.club_id = c.id AND s.group_id = ${groupId}::uuid) AS member_posts,
      EXISTS (SELECT 1 FROM public.group_memberships m WHERE m.club_id = c.id
        AND m.group_id = ${groupId}::uuid AND m.person_id = ${personId} AND m.valid_to IS NULL) AS member,
      coalesce((SELECT p.birth_date <= (now() AT TIME ZONE c.time_zone)::date
          - make_interval(years => app.adult_age(c.country))
        FROM public.people p WHERE p.id = ${personId}), false) AS adult,
      c.public_post_approval = 'club' AS club_approves
    FROM public.clubs c WHERE c.id = ${clubId}`);
  const row = rows[0]!;
  return {
    items: row.items ?? [],
    memberPosts: row.member_posts ?? false,
    member: row.member,
    adult: row.adult,
    clubApproves: row.club_approves,
  };
}

/** A match of the group that is not cancelled. */
export async function isMatchOf(tx: Tx, groupId: string, activityId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.activity_groups ag JOIN public.activities a ON a.id = ag.activity_id
    WHERE ag.activity_id = ${activityId} AND ag.group_id = ${groupId}
      AND a.kind = 'match' AND a.status = 'scheduled'`);
  return rows.length > 0;
}

export async function hasOtherReport(tx: Tx, post: PostRow): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.public_posts WHERE activity_id = ${post.activityId}
      AND group_id = ${post.groupId} AND kind = 'match_report' AND status = 'published'
      AND id <> ${post.id}`);
  return rows.length > 0;
}

export async function postsSince(tx: Tx, authorId: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.public_posts
    WHERE author_person_id = ${authorId} AND created_at > ${since}`);
  return rows[0]!.n;
}

/** Makes the post; false when the ID is taken (by another club: row-level security hides it). */
export async function insertPost(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    groupId: string | null;
    kind: PublicPostKind;
    activityId: string | null;
    announcementId: string | null;
    title: string;
    body: string;
    authorPersonId: string;
  },
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.public_posts (id, club_id, group_id, kind, activity_id, announcement_id,
      title, body, author_person_id)
    VALUES (${row.id}, ${row.clubId}, ${row.groupId}, ${row.kind}, ${row.activityId},
      (SELECT a.id FROM public.announcements a WHERE a.club_id = ${row.clubId}
        AND a.id = ${row.announcementId}::uuid AND a.group_id IS NOT DISTINCT FROM ${row.groupId}::uuid),
      ${row.title}, ${row.body}, ${row.authorPersonId})
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

export async function setText(
  tx: Tx,
  id: string,
  text: { title: string; body: string; activityId: string | null; status: PublicPostStatus },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET title = ${text.title}, body = ${text.body},
      activity_id = ${text.activityId}, status = ${text.status},
      waiting_reason = CASE WHEN ${text.status} = 'waiting' THEN waiting_reason END
    WHERE id = ${id}`);
}

export async function setPending(tx: Tx, id: string, pending: PendingText | null): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET pending = ${pending && JSON.stringify(pending)}::jsonb,
      waiting_reason = NULL
    WHERE id = ${id}`);
}

/**
 * Sent in: `approvedBy` is a publisher who sends in somebody else's text and
 * so has read it.
 */
export async function submit(
  tx: Tx,
  post: PostRow,
  by: { as: PublicSubmittedAs; approvedBy: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET
      status = CASE WHEN status = 'published' THEN status ELSE 'submitted' END,
      pending = CASE WHEN pending IS NULL THEN NULL
        ELSE pending || '{"status": "submitted"}'::jsonb END,
      waiting_reason = NULL, returned_message = NULL, submitted_at = now(), submitted_as = ${by.as},
      approved_by_person_id = ${by.approvedBy}::uuid,
      approved_at = CASE WHEN ${by.approvedBy}::uuid IS NULL THEN NULL ELSE now() END
    WHERE id = ${post.id}`);
}

/** Approved: the worker reads consents once more and publishes it. */
export async function approve(tx: Tx, post: PostRow, by: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET
      status = CASE WHEN status = 'published' THEN status ELSE 'submitted' END,
      pending = CASE WHEN pending IS NULL THEN NULL
        ELSE pending || '{"status": "submitted"}'::jsonb END,
      waiting_reason = NULL, approved_by_person_id = ${by}, approved_at = now()
    WHERE id = ${post.id}`);
}

export async function sendBack(tx: Tx, post: PostRow, message: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET
      status = CASE WHEN status = 'published' THEN status ELSE 'returned' END,
      pending = CASE WHEN pending IS NULL THEN NULL
        ELSE pending || '{"status": "returned"}'::jsonb END,
      waiting_reason = NULL, returned_message = ${message}
    WHERE id = ${post.id}`);
}

/** What the writer may publish alone, as it is now. */
export async function setSubmittedAs(tx: Tx, id: string, as: PublicSubmittedAs): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET submitted_as = ${as} WHERE id = ${id} AND submitted_as <> ${as}`);
}

/** Somebody is taken out of a text: `@{}` stays in their place, and nobody is told who it was. */
export async function removeMention(tx: Tx, mentionId: string): Promise<void> {
  await tx.execute(sql`
    WITH gone AS (
      DELETE FROM public.public_post_mentions WHERE id = ${mentionId} RETURNING post_id, token)
    UPDATE public.public_posts p SET body = replace(p.body, '@{' || gone.token || '}', '@{}'),
      pending = CASE WHEN p.pending IS NOT NULL THEN jsonb_set(p.pending, '{body}',
        to_jsonb(replace(p.pending ->> 'body', '@{' || gone.token || '}', '@{}'))) END
    FROM gone WHERE p.id = gone.post_id`);
}

export async function withdraw(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_posts SET status = 'withdrawn', waiting_reason = NULL, pending = NULL
    WHERE id = ${id}`);
}

/** The people the texts mention, of those who are the club's; others are left as nobody. */
export async function replaceMentions(
  tx: Tx,
  clubId: string,
  postId: string,
  tokens: readonly string[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.public_post_mentions
    WHERE post_id = ${postId} AND NOT token = ANY (${uuids(tokens)}::uuid[])`);
  if (tokens.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.public_post_mentions (club_id, post_id, token, person_id)
    SELECT ${clubId}, ${postId}, cp.person_id, cp.person_id FROM public.club_profiles cp
    WHERE cp.club_id = ${clubId} AND cp.person_id = ANY (${uuids(tokens)}::uuid[])
    ON CONFLICT (post_id, token) DO NOTHING`);
}

// --- Pictures --------------------------------------------------------------------------

export async function lockPicture(
  tx: Tx,
  clubId: string,
  postId: string,
  pictureId: string,
): Promise<PictureRow | null> {
  await tx.execute(sql`
    SELECT 1 FROM public.public_pictures
    WHERE club_id = ${clubId} AND post_id = ${postId} AND id = ${pictureId} FOR UPDATE`);
  return (await picturesOf(tx, [postId])).find((p) => p.id === pictureId) ?? null;
}

export interface PictureAnswers {
  alt: string;
  recognisable: PublicRecognisable;
  masks: readonly PublicMask[];
  position: number;
}

export async function insertPicture(
  tx: Tx,
  row: PictureAnswers & {
    id: string;
    clubId: string;
    postId: string;
    contentType: string;
    size: number;
    uploadedBy: string;
  },
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.public_pictures (id, club_id, purpose, post_id, content_type, size,
      uploaded_by_person_id, visibility, held_reason, held_at, recognisable, masks, alt, position)
    VALUES (${row.id}, ${row.clubId}, 'post', ${row.postId}, ${row.contentType}, ${row.size},
      ${row.uploadedBy}, 'held', 'not_ready', now(), ${row.recognisable},
      ${JSON.stringify(row.masks)}::jsonb, ${row.alt}, ${row.position})
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

/**
 * New answers about a picture. Whoever looked at the earlier ones has not
 * seen these; new faces to hide are made again by the worker.
 */
export async function setAnswers(
  tx: Tx,
  id: string,
  row: PictureAnswers,
  change: { answers: boolean; masks: boolean; file: { contentType: string; size: number } | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_pictures SET alt = ${row.alt}, recognisable = ${row.recognisable},
      masks = ${JSON.stringify(row.masks)}::jsonb, position = ${row.position}
      ${change.answers || change.file ? sql`, revision = revision + 1` : sql``}
      ${
        change.answers
          ? sql`, reviewed_at = NULL, reviewed_by_person_id = NULL,
            visibility = CASE WHEN visibility = 'hidden' THEN visibility ELSE 'held' END,
            held_reason = 'not_ready', held_at = coalesce(held_at, now())`
          : sql``
      }
      ${change.masks ? sql`, status = CASE WHEN status = 'ready' THEN 'processing' ELSE status END` : sql``}
      ${
        change.file
          ? sql`, status = 'uploading', content_type = ${change.file.contentType}, size = ${change.file.size}`
          : sql``
      }
    WHERE id = ${id}`);
}

export async function replacePicked(
  tx: Tx,
  clubId: string,
  pictureId: string,
  personIds: readonly string[],
): Promise<number> {
  await tx.execute(sql`DELETE FROM public.public_picture_people WHERE picture_id = ${pictureId}`);
  if (personIds.length === 0) return 0;
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.public_picture_people (club_id, picture_id, person_id)
    SELECT ${clubId}, ${pictureId}, cp.person_id FROM public.club_profiles cp
    WHERE cp.club_id = ${clubId} AND cp.person_id = ANY (${uuids(personIds)}::uuid[])`);
  return rowCount ?? 0;
}

export async function markProcessing(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`UPDATE public.public_pictures SET status = 'processing' WHERE id = ${id}`);
}

/** Somebody who may publish has looked at them; the worker decides whether they show. */
export async function markReviewed(
  tx: Tx,
  pictureIds: readonly string[],
  by: string,
): Promise<void> {
  if (pictureIds.length === 0) return;
  await tx.execute(sql`
    UPDATE public.public_pictures SET reviewed_at = now(), reviewed_by_person_id = ${by},
      restored_at = CASE WHEN visibility = 'hidden' THEN now() ELSE restored_at END,
      visibility = CASE WHEN visibility = 'hidden' THEN 'held' ELSE visibility END,
      held_reason = CASE WHEN visibility = 'hidden' THEN 'not_ready' ELSE held_reason END
    WHERE id = ANY (${uuids(pictureIds)}::uuid[])`);
}

/**
 * Pictures are gone for good: the row stays without who was in it, so that a
 * phone sending it again does not bring it back. Their files go in the outbox.
 */
export async function removePictures(tx: Tx, pictureIds: readonly string[]): Promise<void> {
  const ids = uuids(pictureIds);
  await tx.execute(sql`
    DELETE FROM public.public_picture_people WHERE picture_id = ANY (${ids}::uuid[])`);
  await tx.execute(sql`
    UPDATE public.public_pictures SET visibility = 'removed', alt = NULL, masks = '[]',
      held_reason = NULL, held_at = coalesce(held_at, now()), stored_bytes = 0
    WHERE id = ANY (${ids}::uuid[])`);
}

// --- Reports -----------------------------------------------------------------------------

/** Pictures anonymous reports have hidden in the club in the last day. */
export async function hiddenByReports(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.public_reports
    WHERE club_id = ${clubId} AND hid AND created_at > now() - interval '1 day'`);
  return rows[0]!.n;
}

/** Hides a picture that is shown, unless a report about it was looked at before. */
export async function hideReported(tx: Tx, pictureId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.public_pictures SET visibility = 'hidden', held_at = now()
    WHERE id = ${pictureId} AND visibility = 'shown' AND restored_at IS NULL RETURNING id`);
  return rows.length > 0;
}

export async function insertReport(
  tx: Tx,
  row: {
    clubId: string;
    postId: string;
    pictureId: string | null;
    reason: PublicReportReason;
    message: string | null;
    hid: boolean;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.public_reports (club_id, post_id, picture_id, reason, message, hid)
    VALUES (${row.clubId}, ${row.postId}, ${row.pictureId}, ${row.reason}, ${row.message}, ${row.hid})
    RETURNING id`);
  return rows[0]!.id;
}

/** Closes the open reports of a picture, or of the post itself (`pictureId` null), or all. */
export async function handleReports(
  tx: Tx,
  about: { postId: string; pictureId?: string | null },
  by: string | null,
  outcome: "kept" | "removed",
): Promise<number> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.public_reports SET handled_at = now(), handled_by_person_id = ${by},
      outcome = ${outcome}
    WHERE post_id = ${about.postId} AND handled_at IS NULL
      ${
        about.pictureId === undefined
          ? sql``
          : sql`AND picture_id IS NOT DISTINCT FROM ${about.pictureId}::uuid`
      }`);
  return rowCount ?? 0;
}
