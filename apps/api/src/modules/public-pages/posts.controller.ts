// SPDX-License-Identifier: AGPL-3.0-only
// Writing, approving and taking away what is told on the public pages (P3.11
// part B, ADR 0077). Taking away also works in a club that is closed or has
// lost the feature.

import {
  AppearanceParamsSchema,
  type ApprovePostInput,
  ApprovePostSchema,
  ClubParamsSchema,
  ClubPostParamsSchema,
  GroupParamsSchema,
  GroupPostParamsSchema,
  heldReasonShown,
  type PersonSummary,
  type Post,
  type PostList,
  PostListSchema,
  PostParamsSchema,
  type PostPicture,
  PostPictureParamsSchema,
  type PostPictureUpload,
  PostPictureUploadSchema,
  PostSchema,
  type PublicAppearanceList,
  PublicAppearanceListSchema,
  type PublicPostQueueQuery,
  PublicPostQueueQuerySchema,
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
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  publishesAs,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import { AppearancesService } from "./appearances.service.ts";
import { type PostAccess, type PostView, PublicPostsService } from "./posts.service.ts";

const TAGS = ["public-pages"];
const PageQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const EmptySchema = z.object({}).openapi("Empty");
const iso = (value: string | null) => (value ? new Date(value).toISOString() : null);

@Controller()
export class PublicPostsController {
  private readonly posts: PublicPostsService;
  private readonly appearances: AppearancesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    posts: PublicPostsService,
    appearances: AppearancesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.posts = posts;
    this.appearances = appearances;
    this.people = people;
    this.presenter = presenter;
  }

  private access(
    { actor }: RequestAuthorization,
    clubId: string,
    group: Parameters<typeof publishesAs>[2],
  ): PostAccess {
    return {
      as: publishesAs(actor, clubId, group),
      keepsScore:
        group !== null && !actor.onBehalfOf && actor.holds("group.match_score.record", group),
    };
  }

  /** The post of the address: its club, and what the caller may do with it. */
  private post(authz: RequestAuthorization) {
    const post = resourceOf(authz, "public_post");
    return {
      context: tenantContext(authz, post.clubId),
      postId: post.postId,
      access: this.access(authz, post.clubId, post.group),
    };
  }

  /** People only as the caller may see them; whoever is hidden is left out, without a trace. */
  private async toPosts(
    authz: RequestAuthorization,
    clubId: string,
    views: readonly PostView[],
  ): Promise<Post[]> {
    const ids = new Set(
      views.flatMap((v) => [
        ...(v.post.authorPersonId ? [v.post.authorPersonId] : []),
        ...v.mentionedIds,
        ...v.pictures.flatMap((p) => p.personIds),
      ]),
    );
    const shown = new Map<string, PersonSummary>();
    if (ids.size > 0) {
      const rows = await this.people.summaries(tenantContext(authz, clubId), [...ids]);
      for (const p of await this.presenter.present(authz, clubId, rows)) shown.set(p.id, p);
    }
    const people = (list: readonly string[]) =>
      list.flatMap((id) => {
        const person = shown.get(id);
        return person ? [person] : [];
      });
    return views.map(({ post, pictures, mentionedIds, reports, can }) => ({
      id: post.id,
      clubId: post.clubId,
      group: post.groupId ? { id: post.groupId, name: post.groupName ?? "" } : null,
      kind: post.kind,
      activityId: post.activityId,
      revision: post.revision,
      title: post.title,
      body: post.body,
      pending: post.pending,
      mentions: people(mentionedIds),
      author: (post.authorPersonId && shown.get(post.authorPersonId)) || null,
      status: post.status,
      waitingReason: post.waitingReason,
      returnedMessage: post.returnedMessage,
      submittedAt: iso(post.submittedAt),
      publishAfter: iso(post.publishAfter),
      publishedAt: iso(post.publishedAt),
      path: post.path,
      pictures: pictures.map((p): PostPicture => ({
        id: p.id,
        status: p.status,
        visibility: p.visibility === "removed" ? "hidden" : p.visibility,
        heldReason: p.visibility === "held" && p.heldReason ? heldReasonShown(p.heldReason) : null,
        recognisable: p.recognisable,
        people: people(p.personIds),
        alt: p.alt ?? "",
        masks: p.masks,
        revision: p.status === "ready" ? p.revision : null,
        position: p.position,
        width: p.width,
        height: p.height,
        url: this.posts.viewUrl(p),
      })),
      reports: reports.map((r) => ({
        id: r.id,
        pictureId: r.pictureId,
        reason: r.reason,
        message: r.message,
        hid: r.hid,
        createdAt: iso(r.createdAt)!,
      })),
      can,
    }));
  }

  private async toPost(authz: RequestAuthorization, view: PostView): Promise<Post> {
    return (await this.toPosts(authz, view.post.clubId, [view]))[0]!;
  }

  /**
   * Somebody picked whom the caller cannot see (any more) stays picked: left
   * out silently, the picture would be judged as if they were not in it.
   */
  private async withHidden(
    authz: RequestAuthorization,
    body: PutPostPictureInput,
    pictureId: string,
  ): Promise<PutPostPictureInput> {
    const { context, postId } = this.post(authz);
    const picked = await this.posts.pickedIn(context, postId, pictureId);
    const sent = new Set(body.personIds ?? []);
    const missing = picked.filter((id) => !sent.has(id));
    if (missing.length === 0) return body;
    const rows = await this.people.summaries(context, missing);
    const seen = new Set(
      (await this.presenter.present(authz, context.clubId, rows)).map((p) => p.id),
    );
    return { ...body, personIds: [...sent, ...missing.filter((id) => !seen.has(id))] };
  }

  // --- A team's and the club's posts ------------------------------------------------------

  private async list(
    authz: RequestAuthorization,
    clubId: string,
    groupId: string | null,
    access: PostAccess,
    query: PublicPostQueueQuery,
  ): Promise<PostList> {
    const { items, ...page } = await this.posts.list(
      tenantContext(authz, clubId),
      groupId,
      access,
      {
        waiting: query.status === "waiting",
        cursor: query.cursor ?? null,
        limit: query.limit,
      },
    );
    return { items: await this.toPosts(authz, clubId, items), ...page };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/public-posts",
    summary: "A team's match reports and posts: all for those who publish, else one's own",
    tags: TAGS,
    access: { permission: "group.public_posts.write", resource: "group" },
    request: { params: GroupParamsSchema, query: PublicPostQueueQuerySchema },
    response: PostListSchema,
  })
  groupPosts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PublicPostQueueQuery,
  ): Promise<PostList> {
    const group = resourceOf(authz, "group");
    const access = this.access(authz, group.clubId, group);
    return this.list(authz, group.clubId, group.groupId, access, query);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/public-posts",
    summary: "Every post of the club and its teams, or what waits for somebody to read it",
    tags: TAGS,
    access: { permission: "club.public_posts.publish", resource: "club" },
    request: { params: ClubParamsSchema, query: PublicPostQueueQuerySchema },
    response: PostListSchema,
  })
  clubPosts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PublicPostQueueQuery,
  ): Promise<PostList> {
    const { clubId } = resourceOf(authz, "club");
    return this.list(authz, clubId, null, this.access(authz, clubId, null), query);
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/public-posts/:postId",
    summary: "Write or change a team's match report or post (the ID is the device's own)",
    tags: TAGS,
    access: { permission: "group.public_posts.write", resource: "group" },
    request: { params: GroupPostParamsSchema, body: PutGroupPostSchema },
    response: PostSchema,
  })
  async putGroupPost(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { postId: string },
    @Body() body: PutGroupPostInput,
  ): Promise<Post> {
    const group = resourceOf(authz, "group");
    const view = await this.posts.putGroupPost(
      tenantContext(authz, group.clubId),
      group.groupId,
      params.postId,
      body,
      this.access(authz, group.clubId, group),
    );
    return this.toPost(authz, view);
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/public-posts/:postId",
    summary: "Write or change the club's news",
    tags: TAGS,
    access: { permission: "club.public_posts.publish", resource: "club" },
    request: { params: ClubPostParamsSchema, body: PutClubPostSchema },
    response: PostSchema,
  })
  async putClubPost(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { postId: string },
    @Body() body: PutClubPostInput,
  ): Promise<Post> {
    const { clubId } = resourceOf(authz, "club");
    const view = await this.posts.putClubPost(
      tenantContext(authz, clubId),
      params.postId,
      body,
      this.access(authz, clubId, null),
    );
    return this.toPost(authz, view);
  }

  // --- One post -------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "public-posts/:postId",
    summary: "A post as its writer and those who publish see it",
    tags: TAGS,
    access: { permission: "public_post.read", resource: "public_post" },
    request: { params: PostParamsSchema },
    response: PostSchema,
  })
  async get(@CurrentAuthorization() authz: RequestAuthorization): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.get(context, postId, access));
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/submit",
    summary: "Send a post in: published at once, or read by somebody first",
    tags: TAGS,
    access: { permission: "public_post.write", resource: "public_post" },
    request: { params: PostParamsSchema, body: SubmitPostSchema.default({ pictures: [] }) },
    response: PostSchema,
    status: 200,
  })
  async submit(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SubmitPostInput,
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.submit(context, postId, body, access));
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/approve",
    summary: "Publish somebody else's post, never one's own",
    tags: TAGS,
    access: { permission: "public_post.approve", resource: "public_post" },
    request: { params: PostParamsSchema, body: ApprovePostSchema },
    response: PostSchema,
    status: 200,
  })
  async approve(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ApprovePostInput,
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.approve(context, postId, body, access));
  }

  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/return",
    summary: "Send a post back to its writer with a message",
    tags: TAGS,
    access: { permission: "public_post.approve", resource: "public_post" },
    request: { params: PostParamsSchema, body: ReturnPostSchema },
    response: PostSchema,
    status: 200,
  })
  async sendBack(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReturnPostInput,
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.sendBack(context, postId, body, access));
  }

  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/withdraw",
    summary: "Take a post and its pictures away, at once",
    tags: TAGS,
    access: { permission: "public_post.withdraw", resource: "public_post" },
    request: { params: PostParamsSchema },
    response: PostSchema,
    status: 200,
    clubAccess: "exempt",
  })
  async withdraw(@CurrentAuthorization() authz: RequestAuthorization): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.withdraw(context, postId, access));
  }

  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/reports/handle",
    summary: "The post stays as it is: its reports are dealt with",
    tags: TAGS,
    access: { permission: "public_post.approve", resource: "public_post" },
    request: { params: PostParamsSchema },
    response: PostSchema,
    status: 200,
  })
  async handleReports(@CurrentAuthorization() authz: RequestAuthorization): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.handleReports(context, postId, access));
  }

  // --- Its pictures -------------------------------------------------------------------------------

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PUT",
    path: "public-posts/:postId/pictures/:pictureId",
    summary: "Add a picture, or change who is in it, its description and the faces to hide",
    tags: TAGS,
    access: { permission: "public_post.write", resource: "public_post" },
    request: { params: PostPictureParamsSchema, body: PutPostPictureSchema },
    response: PostPictureUploadSchema,
  })
  async putPicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { pictureId: string },
    @Body() body: PutPostPictureInput,
  ): Promise<PostPictureUpload> {
    const { context, postId, access } = this.post(authz);
    const answers =
      body.recognisable === "picked" && !body.contentType
        ? await this.withHidden(authz, body, params.pictureId)
        : body;
    const { view, upload } = await this.posts.putPicture(
      context,
      postId,
      params.pictureId,
      answers,
      access,
    );
    return {
      post: await this.toPost(authz, view),
      upload: upload && { ...upload, expiresAt: upload.expiresAt.toISOString() },
    };
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/pictures/:pictureId/uploaded",
    summary: "The picture is uploaded: it is checked, its faces hidden, and then judged",
    tags: TAGS,
    access: { permission: "public_post.write", resource: "public_post" },
    request: { params: PostPictureParamsSchema },
    response: PostSchema,
    status: 202,
  })
  async uploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { pictureId: string },
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(authz, await this.posts.uploaded(context, postId, params.pictureId, access));
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "public-posts/:postId/pictures/:pictureId/review",
    summary: "Show or remove a picture that waits or was reported; never in one's own post",
    tags: TAGS,
    access: { permission: "public_post.approve", resource: "public_post" },
    request: { params: PostPictureParamsSchema, body: ReviewPictureSchema },
    response: PostSchema,
    status: 200,
  })
  async review(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { pictureId: string },
    @Body() body: ReviewPictureInput,
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(
      authz,
      await this.posts.reviewPicture(context, postId, params.pictureId, body, access),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "public-posts/:postId/pictures/:pictureId",
    summary: "Remove a picture and its files, at once",
    tags: TAGS,
    access: { permission: "public_post.write", resource: "public_post" },
    request: { params: PostPictureParamsSchema },
    response: PostSchema,
    clubAccess: "exempt",
  })
  async removePicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { pictureId: string },
  ): Promise<Post> {
    const { context, postId, access } = this.post(authz);
    return this.toPost(
      authz,
      await this.posts.removePicture(context, postId, params.pictureId, access),
    );
  }

  // --- "Här syns du" ----------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/public-appearances",
    summary: "Where I and those I am a guardian of are shown on clubs' public pages",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: PageQuerySchema },
    response: PublicAppearanceListSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof PageQuerySchema>,
  ): Promise<PublicAppearanceList> {
    if (authz.actor.onBehalfOf) return { items: [], nextCursor: null, squads: [] };
    const { items, squads, nextCursor } = await this.appearances.list(authz.context, {
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    const ids = [...new Set([...items, ...squads].map((r) => r.personId))];
    const rows = ids.length > 0 ? await this.people.summaries(authz.context, ids) : [];
    const people = new Map((await this.presenter.present(authz, null, rows)).map((p) => [p.id, p]));
    return {
      items: items.flatMap((r) => {
        const person = people.get(r.personId);
        if (!person) return [];
        const { id, kind, group, title, path } = r;
        const club = { id: r.clubId, name: r.club };
        return [{ id, kind, person, club, group, title, publishedAt: iso(r.publishedAt), path }];
      }),
      nextCursor,
      squads: squads.flatMap((r) => {
        const person = people.get(r.personId);
        const club = { id: r.clubId, name: r.club };
        return person ? [{ person, club, group: r.group, path: r.path }] : [];
      }),
    };
  }

  @Endpoint({
    method: "DELETE",
    path: "me/public-appearances/:appearanceId",
    summary: "Take me, or somebody I am the guardian of, out of a post; a picture goes entirely",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: AppearanceParamsSchema },
    response: EmptySchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { appearanceId: string },
  ): Promise<Record<string, never>> {
    await this.appearances.remove(authz.context, params.appearanceId, {
      mayRemove: (personId) =>
        !authz.actor.onBehalfOf &&
        (authz.actor.isSelf(personId) || authz.actor.isFullGuardianOf(personId)),
    });
    return {};
  }
}
