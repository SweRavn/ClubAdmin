// SPDX-License-Identifier: AGPL-3.0-only
// Match reports, posts and news of the public pages (P3.11 part B, ADR 0077,
// decisions 8 to 18): written, sent in, approved, sent back and taken away,
// with their pictures. Whether something is shown is decided in one place,
// the worker (public_posts:check): this service records what people did and
// asks for the check. Who may do what is the policies'; what the service adds
// is the team's settings, the writer's age and "never one's own".

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  approvalNeeded,
  type ApprovePostInput,
  ApprovePostSchema,
  mentionedIds,
  mentionToken,
  PUBLIC_POST_PICTURE_SIZES,
  PUBLIC_POST_PICTURES_MAX,
  PUBLIC_POSTS_PER_DAY,
  publicPictureKey,
  type PublicPostKind,
  publicUploadKey,
  type PutClubPostInput,
  PutClubPostSchema,
  type PutGroupPostInput,
  PutGroupPostSchema,
  type PutPostPictureInput,
  PutPostPictureSchema,
  type ReturnPostInput,
  ReturnPostSchema,
  type ReviewPictureInput,
  ReviewPictureSchema,
  type SubmitPostInput,
  SubmitPostSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { DocumentsService } from "../documents/index.ts";
import * as repo from "./posts.repository.ts";

export const PICTURE_UPLOAD_SECONDS = 15 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the caller's permissions say, in the club or the post's team. */
export interface PostAccess {
  /** What they publish without anyone else (publishesAs). */
  as: "club" | "group" | null;
  /** They keep the score of the team's matches. */
  keepsScore: boolean;
}

export interface PostView {
  post: repo.PostRow;
  pictures: repo.PictureRow[];
  /** The people written about; the texts are `@{person ID}`. */
  mentionedIds: string[];
  /** Nobody has dealt with them; empty for those who do not publish. */
  reports: repo.ReportRow[];
  can: {
    edit: boolean;
    submit: "publish" | "approval" | null;
    approve: boolean;
    withdraw: boolean;
  };
}

export interface PictureUpload {
  view: PostView;
  upload: { url: string; headers: Record<string, string>; expiresAt: Date } | null;
}

type Writer = Awaited<ReturnType<typeof repo.writerFacts>>;
type AuditAction = Parameters<typeof audit.record>[1]["action"];

const OPEN = ["draft", "returned"];

export class PublicPostsService {
  private readonly db: Database;
  private readonly deps: {
    documents: Pick<DocumentsService, "storageLimit" | "reserveInTx">;
    storage: ObjectStorage | null;
  };

  constructor(db: Database, deps: PublicPostsService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  // --- Reading -----------------------------------------------------------------------

  /** The team's (or the club's) posts: all for those who publish, else one's own. */
  async list(
    context: TenantContext,
    groupId: string | null,
    access: PostAccess,
    query: { waiting: boolean; cursor: string | null; limit: number },
  ): Promise<{
    items: PostView[];
    nextCursor: string | null;
    kinds: PublicPostKind[];
    submit: "publish" | "approval";
  }> {
    const me = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const writer = await repo.writerFacts(tx, clubId, groupId, me);
      const kinds = groupId ? this.kinds(writer, access) : (["news"] as const).slice();
      const scope = { clubId, groupId };
      const page = { cursor: query.cursor, limit: query.limit + 1 };
      const rows = query.waiting
        ? access.as
          ? await repo.waitingPosts(tx, scope, page)
          : []
        : await repo.listPosts(tx, { ...scope, author: access.as ? null : me }, page);
      const shown = rows.slice(0, query.limit);
      return {
        items: await this.views(tx, shown, me, () => access, writer),
        nextCursor: rows.length > query.limit ? shown.at(-1)!.id : null,
        kinds,
        submit: this.publishesAlone(writer, access) ? "publish" : "approval",
      };
    });
  }

  get(context: TenantContext, postId: string, access: PostAccess): Promise<PostView> {
    return this.db.withTenant(context, async (tx) => {
      const post = await repo.findPost(tx, context.clubId, postId);
      if (!post) throw new DomainError("not_found");
      return this.view(tx, context, post, access);
    });
  }

  /** What the caller may write in a team now. */
  private kinds(writer: Writer, access: PostAccess): PublicPostKind[] {
    const member = writer.memberPosts && writer.member;
    return [
      ...(writer.items.includes("match_reports") && (access.as || access.keepsScore || member)
        ? (["match_report"] as const)
        : []),
      ...(writer.items.includes("blog") && (access.as || member) ? (["blog"] as const) : []),
    ];
  }

  private publishesAlone(writer: Writer, access: PostAccess): boolean {
    return (
      approvalNeeded({
        submittedAs: access.as ?? "writer",
        minorAuthor: !writer.adult,
        clubApproves: writer.clubApproves,
      }) === null
    );
  }

  /** An adult who publishes there, for somebody else's post. */
  private mayApprove(writer: Writer, access: PostAccess): boolean {
    return access.as !== null && writer.adult && !(writer.clubApproves && access.as === "group");
  }

  private async view(
    tx: Tx,
    context: TenantContext,
    post: repo.PostRow,
    access: PostAccess,
  ): Promise<PostView> {
    const me = actorPersonId(context);
    const writer = await repo.writerFacts(tx, context.clubId, post.groupId, me);
    return (await this.views(tx, [post], me, () => access, writer))[0]!;
  }

  private async views(
    tx: Tx,
    posts: repo.PostRow[],
    me: string,
    accessOf: (post: repo.PostRow) => PostAccess,
    writer: Writer,
  ): Promise<PostView[]> {
    if (posts.length === 0) return [];
    const ids = posts.map((p) => p.id);
    const pictures = await repo.picturesOf(tx, ids);
    const mentions = await repo.mentionsOf(tx, ids);
    const reports = posts.some((p) => accessOf(p).as) ? await repo.openReportsOf(tx, ids) : [];
    return posts.map((post) => {
      const access = accessOf(post);
      const mine = post.authorPersonId === me;
      const people = new Map(
        mentions.filter((m) => m.postId === post.id).map((m) => [m.token, m.personId]),
      );
      // As typed now: a merged person's old token becomes who they are.
      const text = (body: string) =>
        mentionedIds(body).reduce(
          (result, token) =>
            result.replaceAll(mentionToken(token), mentionToken(people.get(token) ?? "")),
          body,
        );
      const body = text(post.body);
      const pending = post.pending && { ...post.pending, body: text(post.pending.body) };
      const gone = post.status === "withdrawn";
      const edit = !gone && (mine || access.as !== null);
      const open = pending ? OPEN.includes(pending.status) : OPEN.includes(post.status);
      return {
        post: { ...post, body, pending },
        pictures: pictures.filter((p) => p.postId === post.id),
        mentionedIds: [...new Set([...mentionedIds(body), ...mentionedIds(pending?.body ?? "")])],
        reports: access.as ? reports.filter((r) => r.postId === post.id) : [],
        can: {
          edit,
          submit:
            edit && open
              ? mine
                ? this.publishesAlone(writer, access)
                  ? "publish"
                  : "approval"
                : this.mayApprove(writer, access)
                  ? "publish"
                  : null
              : null,
          approve:
            !gone &&
            !mine &&
            this.mayApprove(writer, access) &&
            post.waitingReason !== null &&
            post.waitingReason !== "match_not_over",
          withdraw: !gone,
        },
      };
    });
  }

  // --- Writing -------------------------------------------------------------------------

  putGroupPost(
    context: TenantContext,
    groupId: string,
    postId: string,
    input: PutGroupPostInput,
    access: PostAccess,
  ): Promise<PostView> {
    return this.put(context, groupId, postId, parseInput(PutGroupPostSchema, input), access);
  }

  putClubPost(
    context: TenantContext,
    postId: string,
    input: PutClubPostInput,
    access: PostAccess,
  ): Promise<PostView> {
    const data = parseInput(PutClubPostSchema, input);
    return this.put(context, null, postId, { ...data, kind: "news", activityId: null }, access);
  }

  /** The same post sent twice (a phone that lost its connection) is one post. */
  private put(
    context: TenantContext,
    groupId: string | null,
    postId: string,
    data: {
      kind: PublicPostKind;
      title: string;
      body: string;
      activityId: string | null;
      announcementId: string | null;
    },
    access: PostAccess,
  ): Promise<PostView> {
    const me = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const post = await repo.lockPost(tx, clubId, postId);
      if (post && (post.groupId !== groupId || (!access.as && post.authorPersonId !== me))) {
        throw new DomainError("not_found");
      }
      const shown = post?.pending ?? post;
      const same = shown?.title === data.title && shown.body === data.body;
      if (post && same && post.activityId === data.activityId) {
        return this.view(tx, context, post, access);
      }
      const writer = await repo.writerFacts(tx, clubId, groupId, me);
      if (groupId && !this.kinds(writer, access).includes(data.kind)) {
        // Their own that is waiting may still be changed by those who read it.
        if (!post || post.authorPersonId === me) {
          const on = writer.items.includes(data.kind === "blog" ? "blog" : "match_reports");
          throw new DomainError(on ? "not_allowed" : "public_item_not_allowed");
        }
      }
      if (post?.status === "withdrawn") throw new DomainError("public_post_not_draft");
      if (data.activityId && data.activityId !== post?.activityId) {
        if (!(await repo.isMatchOf(tx, groupId!, data.activityId))) {
          throw new DomainError("match_report_match");
        }
      }
      if (!post) {
        const since = new Date(Date.now() - DAY_MS);
        if ((await repo.postsSince(tx, me, since)) >= PUBLIC_POSTS_PER_DAY) {
          throw new DomainError("public_post_limit");
        }
        const row = { ...data, id: postId, clubId, groupId, authorPersonId: me };
        if (!(await repo.insertPost(tx, row))) throw new DomainError("not_found");
      } else if (post.status === "published") {
        // What is shown stays until the change has passed.
        const back = post.title === data.title && post.body === data.body;
        await repo.setPending(
          tx,
          postId,
          back ? null : { title: data.title, body: data.body, status: "draft" },
        );
      } else {
        await repo.setText(tx, postId, { ...data, status: "draft" });
      }
      const next = (await repo.findPost(tx, clubId, postId))!;
      await repo.replaceMentions(tx, clubId, postId, [
        ...new Set([...mentionedIds(next.body), ...mentionedIds(next.pending?.body ?? "")]),
      ]);
      return this.view(tx, context, next, access);
    });
  }

  /** Sent in: the worker publishes it, or says why somebody must read it first. */
  submit(
    context: TenantContext,
    postId: string,
    input: SubmitPostInput,
    access: PostAccess,
  ): Promise<PostView> {
    const me = actorPersonId(context);
    const seen = parseInput(SubmitPostSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      const state = post.pending?.status ?? post.status;
      if (state === "withdrawn") throw new DomainError("public_post_not_draft");
      // Already sent, or out: the phone asks again.
      if (!OPEN.includes(state)) return this.view(tx, context, post, access);
      if (post.kind === "match_report" && (await repo.hasOtherReport(tx, post))) {
        throw new DomainError("match_report_exists");
      }
      const mine = post.authorPersonId === me;
      if (!mine) {
        await this.requireApprover(tx, context, post, access);
        // They may have changed it: they answer for the whole of it.
        await this.reviewPictures(tx, post, me, { ...seen, confirmedPictureIds: [] });
      }
      await repo.submit(tx, post, { as: access.as ?? "writer", approvedBy: mine ? null : me });
      await this.record(tx, "public_post.submitted", postId);
      await outbox.publish(tx, "public_post.submitted", { clubId: context.clubId, postId });
      return this.view(tx, context, (await repo.findPost(tx, context.clubId, postId))!, access);
    });
  }

  approve(
    context: TenantContext,
    postId: string,
    input: ApprovePostInput,
    access: PostAccess,
  ): Promise<PostView> {
    const me = actorPersonId(context);
    const seen = parseInput(ApprovePostSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      await this.requireApprover(tx, context, post, access);
      // First: a post the writer has changed since may not wait right now either.
      if (post.revision !== seen.revision) throw new DomainError("public_post_changed");
      if (!post.waitingReason || post.waitingReason === "match_not_over") {
        throw new DomainError("public_post_not_waiting");
      }
      await this.reviewPictures(tx, post, me, seen);
      await repo.approve(tx, post, me);
      await this.record(tx, "public_post.approved", postId);
      await outbox.publish(tx, "public_post.submitted", { clubId: context.clubId, postId });
      return this.view(tx, context, (await repo.findPost(tx, context.clubId, postId))!, access);
    });
  }

  /**
   * The approver has looked at the text and the pictures: at these, or the
   * post has changed and they read it again. A picture that is still being
   * made was not there to look at and waits for a look of its own; opponents
   * and spectators need a yes of their own. The post is locked, and every
   * change to its pictures' answers locks it too.
   */
  private async reviewPictures(
    tx: Tx,
    post: repo.PostRow,
    by: string,
    seen: {
      revision?: number | undefined;
      pictures: readonly { id: string; revision: number }[];
      confirmedPictureIds: readonly string[];
    },
  ): Promise<void> {
    if (post.revision !== seen.revision) throw new DomainError("public_post_changed");
    const revisions = new Map(seen.pictures.map((p) => [p.id, p.revision]));
    const pictures = await repo.picturesOf(tx, [post.id]);
    const changed = pictures.some((p) => {
      const revision = revisions.get(p.id);
      return revision === undefined
        ? p.status === "ready" && p.visibility === "held"
        : revision !== p.revision;
    });
    if (changed) throw new DomainError("public_post_changed");
    const looked = pictures.filter(
      (p) =>
        revisions.has(p.id) &&
        p.status === "ready" &&
        p.visibility === "held" &&
        (p.recognisable !== "others" || seen.confirmedPictureIds.includes(p.id)),
    );
    await repo.markReviewed(
      tx,
      looked.map((p) => p.id),
      by,
    );
  }

  sendBack(
    context: TenantContext,
    postId: string,
    input: ReturnPostInput,
    access: PostAccess,
  ): Promise<PostView> {
    const { message } = parseInput(ReturnPostSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      if (post.authorPersonId === actorPersonId(context)) {
        throw new DomainError("own_post_approval");
      }
      if (!post.waitingReason) throw new DomainError("public_post_not_waiting");
      await repo.sendBack(tx, post, message);
      await this.record(tx, "public_post.returned", postId);
      await outbox.publish(tx, "public_post.returned", { clubId: context.clubId, postId });
      return this.view(tx, context, (await repo.findPost(tx, context.clubId, postId))!, access);
    });
  }

  /** Taken away at once: the page, its pictures and their files. */
  withdraw(context: TenantContext, postId: string, access: PostAccess): Promise<PostView> {
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      if (post.status !== "withdrawn") await this.withdrawInTx(tx, context, post);
      return this.view(tx, context, (await repo.findPost(tx, context.clubId, postId))!, access);
    });
  }

  private async withdrawInTx(tx: Tx, context: TenantContext, post: repo.PostRow): Promise<void> {
    const pictures = await repo.picturesOf(tx, [post.id]);
    await repo.withdraw(tx, post.id);
    await repo.handleReports(tx, { postId: post.id }, actorPersonId(context), "removed");
    await this.record(tx, "public_post.withdrawn", post.id);
    await this.dropPictures(
      tx,
      context,
      pictures.map((p) => p.id),
    );
  }

  // --- Pictures --------------------------------------------------------------------------

  /** Everyone picked in a picture, also those the caller may not see: IDs for the presenter. */
  pickedIn(context: TenantContext, postId: string, pictureId: string): Promise<string[]> {
    return this.db.withTenant(context, (tx) => repo.pickedIn(tx, postId, pictureId));
  }

  async putPicture(
    context: TenantContext,
    postId: string,
    pictureId: string,
    input: PutPostPictureInput,
    access: PostAccess,
  ): Promise<PictureUpload> {
    const me = actorPersonId(context);
    const data = parseInput(PutPostPictureSchema, input);
    const { storage } = this.deps;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const { recognisable, contentType, size } = data;
    if (!recognisable || (recognisable === "picked" && data.personIds.length === 0)) {
      throw new DomainError("picture_answer_required");
    }
    if (data.alt === "") throw new DomainError("alt_text_required");
    const personIds = recognisable === "picked" ? [...new Set(data.personIds)] : [];
    const answers = { ...data, recognisable };
    const file = contentType && size ? { contentType, size } : null;
    const limit = file ? await this.deps.documents.storageLimit(context.clubId) : 0;
    const view = await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const post = await this.lock(tx, context, postId);
      if (post.status === "withdrawn") throw new DomainError("public_post_not_draft");
      const before = await repo.lockPicture(tx, clubId, postId, pictureId);
      // New bytes only while there are none: a shown picture is never replaced.
      const upload =
        file && (!before || before.status === "uploading" || before.status === "failed");
      if (upload) await this.deps.documents.reserveInTx(tx, clubId, file.size, limit);
      let changed = true;
      if (!before) {
        if (!file) throw new DomainError("not_found");
        if ((await repo.picturesOf(tx, [postId])).length >= PUBLIC_POST_PICTURES_MAX) {
          throw new DomainError("public_pictures_full");
        }
        const row = { ...answers, ...file, id: pictureId, clubId, postId, uploadedBy: me };
        if (!(await repo.insertPicture(tx, row))) throw new DomainError("not_found");
      } else {
        const masks = JSON.stringify(before.masks) !== JSON.stringify(data.masks);
        changed =
          masks ||
          before.alt !== data.alt ||
          before.recognisable !== recognisable ||
          JSON.stringify(before.personIds.toSorted()) !== JSON.stringify(personIds.toSorted());
        await repo.setAnswers(tx, pictureId, answers, {
          answers: changed,
          masks,
          file: upload ? file : null,
        });
        if (masks && data.masks.length > 0) {
          await this.record(tx, "public_picture.face_hidden", postId, pictureId);
        }
        if (before.status === "ready" && changed) {
          // Hidden faces are made in the picture itself; other answers are only judged again.
          if (masks) await outbox.publish(tx, "public_picture.uploaded", { clubId, pictureId });
          else await outbox.publish(tx, "public_post.submitted", { clubId, postId });
          await outbox.publish(tx, "club.public_site.changed", { clubId });
        }
      }
      if (
        changed &&
        (await repo.replacePicked(tx, clubId, pictureId, personIds)) < personIds.length
      ) {
        // Somebody who is not in the club cannot have said yes.
        throw new DomainError("picture_answer_required");
      }
      // What the writer may do now decides whether somebody looks first.
      if (changed && post.authorPersonId === me) {
        await repo.setSubmittedAs(tx, postId, access.as ?? "writer");
      }
      const view = await this.view(tx, context, (await repo.findPost(tx, clubId, postId))!, access);
      return { view, upload: Boolean(upload) };
    });
    return {
      view: view.view,
      upload:
        view.upload && file
          ? {
              url: storage.presignUpload(publicUploadKey(pictureId), {
                expiresSeconds: PICTURE_UPLOAD_SECONDS,
                size: file.size,
                contentType: file.contentType,
              }),
              headers: { "content-type": file.contentType, "content-length": String(file.size) },
              expiresAt: new Date(Date.now() + PICTURE_UPLOAD_SECONDS * 1000),
            }
          : null,
    };
  }

  /** The file is there: the worker checks it, hides faces, makes the sizes and judges it. */
  uploaded(
    context: TenantContext,
    postId: string,
    pictureId: string,
    access: PostAccess,
  ): Promise<PostView> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const post = await this.lock(tx, context, postId);
      const picture = await repo.lockPicture(tx, clubId, postId, pictureId);
      if (!picture) throw new DomainError("not_found");
      if (picture.status === "failed") throw new DomainError("picture_upload_not_open");
      if (picture.status === "uploading") {
        await repo.markProcessing(tx, pictureId);
        await this.record(tx, "public_picture.added", postId, pictureId);
        if (picture.masks.length > 0) {
          await this.record(tx, "public_picture.face_hidden", postId, pictureId);
        }
        await outbox.publish(tx, "public_picture.uploaded", { clubId, pictureId });
      }
      return this.view(tx, context, post, access);
    });
  }

  removePicture(
    context: TenantContext,
    postId: string,
    pictureId: string,
    access: PostAccess,
  ): Promise<PostView> {
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      if (await repo.lockPicture(tx, context.clubId, postId, pictureId)) {
        await this.removePictureInTx(tx, context, postId, pictureId);
      }
      return this.view(tx, context, post, access);
    });
  }

  private async removePictureInTx(
    tx: Tx,
    context: TenantContext,
    postId: string,
    pictureId: string,
  ): Promise<void> {
    await repo.handleReports(tx, { postId, pictureId }, actorPersonId(context), "removed");
    await this.record(tx, "public_picture.removed", postId, pictureId);
    await this.dropPictures(tx, context, [pictureId]);
  }

  private async dropPictures(
    tx: Tx,
    { clubId }: TenantContext,
    pictureIds: string[],
  ): Promise<void> {
    if (pictureIds.length > 0) {
      await repo.removePictures(tx, pictureIds);
      await outbox.publish(tx, "public_pictures.deleted", { clubId, pictureIds });
    }
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  // --- Looking at held and reported things ------------------------------------------------------

  /** "Visa bilden" or "Ta bort bilden", for a picture that is held back or was reported. */
  reviewPicture(
    context: TenantContext,
    postId: string,
    pictureId: string,
    input: ReviewPictureInput,
    access: PostAccess,
  ): Promise<PostView> {
    const me = actorPersonId(context);
    const { show, revision } = parseInput(ReviewPictureSchema, input);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      await this.requireApprover(tx, context, post, access);
      const picture = await repo.lockPicture(tx, clubId, postId, pictureId);
      if (!picture) throw new DomainError("not_found");
      if (!show) {
        await this.removePictureInTx(tx, context, postId, pictureId);
      } else {
        if (picture.revision !== revision) throw new DomainError("public_post_changed");
        if (picture.status !== "ready") throw new DomainError("public_post_not_waiting");
        await repo.markReviewed(tx, [pictureId], me);
        await repo.handleReports(tx, { postId, pictureId }, me, "kept");
        await this.record(tx, "public_picture.reviewed", postId, pictureId);
        await outbox.publish(tx, "public_post.submitted", { clubId, postId });
        await outbox.publish(tx, "club.public_site.changed", { clubId });
      }
      return this.view(tx, context, (await repo.findPost(tx, clubId, postId))!, access);
    });
  }

  /** The reports of the post itself are dealt with, and it stays (else it is withdrawn). */
  handleReports(context: TenantContext, postId: string, access: PostAccess): Promise<PostView> {
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, postId);
      await this.requireApprover(tx, context, post, access);
      const about = { postId, pictureId: null };
      if ((await repo.handleReports(tx, about, actorPersonId(context), "kept")) > 0) {
        await this.record(tx, "public_post.reports_handled", postId);
      }
      return this.view(tx, context, post, access);
    });
  }

  // --- Small things -----------------------------------------------------------------------------

  private async lock(tx: Tx, context: TenantContext, postId: string): Promise<repo.PostRow> {
    const post = await repo.lockPost(tx, context.clubId, postId);
    if (!post) throw new DomainError("not_found");
    return post;
  }

  /** Decision 10: never one's own, an adult, and the club's own where it approves everything. */
  private async requireApprover(
    tx: Tx,
    context: TenantContext,
    post: repo.PostRow,
    access: PostAccess,
  ): Promise<void> {
    const me = actorPersonId(context);
    if (post.authorPersonId === me) throw new DomainError("own_post_approval");
    const writer = await repo.writerFacts(tx, context.clubId, post.groupId, me);
    if (!access.as) throw new DomainError("not_allowed");
    if (!writer.adult) throw new DomainError("public_post_adult_needed");
    if (!this.mayApprove(writer, access)) throw new DomainError("public_post_club_approves");
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    postId: string,
    pictureId?: string,
  ): Promise<void> {
    await audit.record(tx, {
      action,
      resourceType: pictureId ? "public_picture" : "public_post",
      resourceId: pictureId ?? postId,
    });
  }

  /** A short-lived link to a picture, for its writer and those who publish. */
  viewUrl(picture: repo.PictureRow): string | null {
    if (!this.deps.storage || picture.status !== "ready") return null;
    return this.deps.storage.presignView(
      publicPictureKey(picture.id, PUBLIC_POST_PICTURE_SIZES[1]),
      { expiresSeconds: 3600, signedAt: new Date() },
    );
  }

  /** Takes a person out of a post they are written about, in a picture of, or wrote. */
  removeAppearance(
    context: TenantContext,
    row: {
      kind: "mention" | "picture" | "author";
      id: string;
      postId: string;
      pictureId: string | null;
    },
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const post = await this.lock(tx, context, row.postId);
      if (row.kind === "author") {
        if (post.status !== "withdrawn") await this.withdrawInTx(tx, context, post);
      } else if (row.kind === "picture") {
        await this.removePictureInTx(tx, context, row.postId, row.pictureId!);
      } else {
        await repo.removeMention(tx, row.id);
        await this.record(tx, "public_post.mention_removed", row.postId);
        await outbox.publish(tx, "club.public_site.changed", { clubId: context.clubId });
      }
    });
  }
}
