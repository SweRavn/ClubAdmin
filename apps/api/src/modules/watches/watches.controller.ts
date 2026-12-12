// SPDX-License-Identifier: AGPL-3.0-only
// Watches (P3.19 part A): the club's sources (the catalogue of its country
// and its own) and watches, the inbox ("Bevakningar") with its unread
// count, marking items read (club.watches.read) or handled, following
// sources and forwarding an item as the club's announcement draft
// (club.watches.manage; forwarding also needs club.announcements.send);
// the operators' source list with health and follower counts
// (ops.sources.manage). No person is shown: items are public news.

import {
  ClubParamsSchema,
  type CreateCatalogueWatchSourceInput,
  CreateCatalogueWatchSourceSchema,
  type CreateWatchInput,
  CreateWatchSchema,
  type ForwardedWatchItem,
  ForwardedWatchItemSchema,
  type ForwardWatchItemInput,
  ForwardWatchItemSchema,
  type OpsWatchSource,
  OpsWatchSourceCreatedSchema,
  type OpsWatchSourcePage,
  OpsWatchSourcePageSchema,
  OpsWatchSourceParamsSchema,
  OpsWatchSourceSchema,
  type OpsWatchSourcesQuery,
  OpsWatchSourcesQuerySchema,
  type UpdateOpsWatchSourceInput,
  UpdateOpsWatchSourceSchema,
  type UpdateWatchInput,
  UpdateWatchSchema,
  type Watch,
  type WatchItem,
  type WatchItemPage,
  WatchItemPageSchema,
  WatchItemParamsSchema,
  type WatchItemsQuery,
  WatchItemsQuerySchema,
  type WatchList,
  WatchListSchema,
  WatchParamsSchema,
  WatchSchema,
  type WatchSource,
  type WatchSourceList,
  WatchSourceListSchema,
  type WatchUnreadCount,
  WatchUnreadCountSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  CurrentAuthorization,
  operatorActor,
  permits,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import {
  type ItemRow,
  sourceNames,
  type SourceRow,
  WatchesService,
  type WatchRow,
} from "./watches.service.ts";

const TAGS = ["watches"];
const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toSource(row: SourceRow, watchId: string | null): WatchSource {
  return {
    id: row.id,
    kind: row.kind,
    name: sourceNames(row),
    url: row.url,
    country: row.country,
    catalogue: row.catalogue,
    status: row.status,
    lastFetchedAt: iso(row.lastFetchedAt),
    lastSuccessAt: iso(row.lastSuccessAt),
    watchId,
  };
}

const toWatch = (row: WatchRow): Watch => ({
  id: row.id,
  source: toSource(row.source, row.id),
  keywords: row.keywords,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toItem = (row: ItemRow): WatchItem => ({
  id: row.id,
  source: {
    id: row.sourceId,
    name: sourceNames({ name: row.sourceName, title: row.sourceTitle, url: row.sourceUrl }),
  },
  title: row.title,
  link: row.link,
  publishedAt: iso(row.publishedAt),
  fetchedAt: row.fetchedAt.toISOString(),
  summary: row.summary,
  categories: row.categories,
  readAt: iso(row.readAt),
  handledAt: iso(row.handledAt),
  forwardedAnnouncementId: row.forwardedAnnouncementId,
});

const toOpsSource = (row: SourceRow): OpsWatchSource => {
  const { watchId: _none, ...source } = toSource(row, null);
  return {
    ...source,
    addedByClub: row.addedByClub,
    failures: row.failures,
    lastError: row.lastError,
    nextFetchAt: row.nextFetchAt.toISOString(),
    followers: row.followers,
  };
};

@Controller()
export class WatchesController {
  private readonly watches: WatchesService;

  constructor(watches: WatchesService) {
    this.watches = watches;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/watch-sources",
    summary: "The source catalogue of the club's country and the club's own sources",
    tags: TAGS,
    access: { permission: "club.watches.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: WatchSourceListSchema,
  })
  async sources(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<WatchSourceList> {
    const rows = await this.watches.sources(tenantContext(authz, params.clubId));
    return { items: rows.map((r) => toSource(r, r.watchId)) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/watches",
    summary: "The sources the club follows, with their keywords",
    tags: TAGS,
    access: { permission: "club.watches.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: WatchListSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<WatchList> {
    const rows = await this.watches.watches(tenantContext(authz, params.clubId));
    return { items: rows.map(toWatch) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/watches",
    summary: "Follow a catalogue source or a feed by its URL (fetched by the next pass)",
    tags: TAGS,
    access: { permission: "club.watches.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateWatchSchema },
    response: WatchSchema,
    status: 201,
  })
  async follow(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateWatchInput,
  ): Promise<Watch> {
    return toWatch(await this.watches.follow(tenantContext(authz, params.clubId), body));
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/watches/:watchId",
    summary: "Change a watch's keywords",
    tags: TAGS,
    access: { permission: "club.watches.manage", resource: "club" },
    request: { params: WatchParamsSchema, body: UpdateWatchSchema },
    response: WatchSchema,
  })
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WatchParamsSchema>,
    @Body() body: UpdateWatchInput,
  ): Promise<Watch> {
    return toWatch(
      await this.watches.change(tenantContext(authz, params.clubId), params.watchId, body.keywords),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/watches/:watchId",
    summary: "Stop following a source",
    tags: TAGS,
    access: { permission: "club.watches.manage", resource: "club" },
    request: { params: WatchParamsSchema },
    response: z.null(),
    status: 204,
  })
  async unfollow(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WatchParamsSchema>,
  ): Promise<null> {
    await this.watches.unfollow(tenantContext(authz, params.clubId), params.watchId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/watches/items",
    summary: "The inbox: matching items of the followed sources, newest first (keyset)",
    tags: TAGS,
    access: { permission: "club.watches.read", resource: "club" },
    request: { params: ClubParamsSchema, query: WatchItemsQuerySchema },
    response: WatchItemPageSchema,
  })
  async items(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: WatchItemsQuery,
  ): Promise<WatchItemPage> {
    const page = await this.watches.items(tenantContext(authz, params.clubId), query);
    return { items: page.rows.map(toItem), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/watches/items/unread-count",
    summary: "How many matching items the club has not read (at most 100)",
    tags: TAGS,
    access: { permission: "club.watches.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: WatchUnreadCountSchema,
  })
  async unread(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<WatchUnreadCount> {
    return { count: await this.watches.unreadCount(tenantContext(authz, params.clubId)) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/watches/items/:itemId/read",
    summary: "Mark an item read in the club",
    tags: TAGS,
    access: { permission: "club.watches.read", resource: "club" },
    request: { params: WatchItemParamsSchema },
    response: z.null(),
    status: 204,
  })
  async read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WatchItemParamsSchema>,
  ): Promise<null> {
    await this.watches.mark(tenantContext(authz, params.clubId), params.itemId, false);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/watches/items/:itemId/handled",
    summary: "Mark an item handled (and read) in the club",
    tags: TAGS,
    access: { permission: "club.watches.manage", resource: "club" },
    request: { params: WatchItemParamsSchema },
    response: z.null(),
    status: 204,
  })
  async handled(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WatchItemParamsSchema>,
  ): Promise<null> {
    await this.watches.mark(tenantContext(authz, params.clubId), params.itemId, true);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/watches/items/:itemId/forward",
    summary: "Forward an item as the club's announcement draft (title, summary, link)",
    tags: TAGS,
    access: { permission: "club.watches.manage", resource: "club" },
    request: { params: WatchItemParamsSchema, body: ForwardWatchItemSchema },
    response: ForwardedWatchItemSchema,
    status: 201,
  })
  async forward(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WatchItemParamsSchema>,
    @Body() body: ForwardWatchItemInput,
  ): Promise<ForwardedWatchItem> {
    // The draft is the club's announcement: its sender's permission too.
    if (!permits(authz.actor, "club.announcements.send", { kind: "club", clubId: params.clubId })) {
      throw new ProblemError("forbidden");
    }
    const announcementId = await this.watches.forward(
      tenantContext(authz, params.clubId),
      params.itemId,
      body,
    );
    return { announcementId };
  }

  // --- Operators ----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/watch-sources",
    summary: "Every watched source with its health and number of followers",
    tags: TAGS,
    access: { permission: "ops.sources.manage", resource: "platform" },
    request: { query: OpsWatchSourcesQuerySchema },
    response: OpsWatchSourcePageSchema,
  })
  async opsList(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsWatchSourcesQuery,
  ): Promise<OpsWatchSourcePage> {
    const page = await this.watches.opsSources(operatorActor(authz.context), query);
    return { items: page.rows.map(toOpsSource), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "ops/watch-sources",
    summary: "Add a feed to the source catalogue",
    tags: TAGS,
    access: { permission: "ops.sources.manage", resource: "platform" },
    request: { body: CreateCatalogueWatchSourceSchema },
    response: OpsWatchSourceCreatedSchema,
    status: 201,
  })
  async opsAdd(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateCatalogueWatchSourceInput,
  ): Promise<{ id: string }> {
    return { id: await this.watches.addCatalogueFeed(operatorActor(authz.context), body) };
  }

  @Endpoint({
    method: "PATCH",
    path: "ops/watch-sources/:sourceId",
    summary: "Disable a source or enable it again",
    tags: TAGS,
    access: { permission: "ops.sources.manage", resource: "platform" },
    request: { params: OpsWatchSourceParamsSchema, body: UpdateOpsWatchSourceSchema },
    response: OpsWatchSourceSchema,
  })
  async opsUpdate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof OpsWatchSourceParamsSchema>,
    @Body() body: UpdateOpsWatchSourceInput,
  ): Promise<OpsWatchSource> {
    return toOpsSource(
      await this.watches.setEnabled(operatorActor(authz.context), params.sourceId, body.enabled),
    );
  }
}
