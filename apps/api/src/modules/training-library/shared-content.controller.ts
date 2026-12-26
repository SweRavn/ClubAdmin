// SPDX-License-Identifier: AGPL-3.0-only
// What clubs share with everyone, read without logging in, reports of shared
// content, and the operators' queue of them (P3.13 part D, ADR 0078). The
// public routes never read who the caller is.
import {
  type DecideSharedContentReportInput,
  DecideSharedContentReportSchema,
  type PublicTrainingItem,
  type PublicTrainingItemList,
  PublicTrainingItemListSchema,
  PublicTrainingItemParamsSchema,
  PublicTrainingItemSchema,
  PublicTrainingPictureParamsSchema,
  type ReportSharedContentInput,
  ReportSharedContentSchema,
  type SharedContentReport,
  type SharedContentReportList,
  SharedContentReportListSchema,
  SharedContentReportParamsSchema,
  SharedContentReportSchema,
  type SharedContentReportsQuery,
  SharedContentReportsQuerySchema,
  SharedTrainingItemParamsSchema,
  type SharedTrainingItemsQuery,
  SharedTrainingItemsQuerySchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Headers, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { SharedContentService } from "./shared-content.service.ts";

const TAGS = ["training-library"];
/** Per address, as for the clubs' public pages (P3.11). */
const PAGE_LIMIT = { max: 120, timeWindowMs: 60_000 };
const PICTURE_LIMIT = { max: 600, timeWindowMs: 60_000 };
/** A person reports now and then; a flood is stopped, and a suspicious one gets a challenge (ADR 0018). */
const REPORT_LIMIT = { max: 10, timeWindowMs: 60 * 60_000 };

const ImageSchema = z
  .custom<Buffer>((value) => Buffer.isBuffer(value))
  .openapi({ type: "string", format: "binary" });
type PictureParams = z.infer<typeof PublicTrainingPictureParamsSchema>;
type ReportParams = z.infer<typeof SharedContentReportParamsSchema>;

@Controller()
export class SharedContentController {
  private readonly content: SharedContentService;

  constructor(content: SharedContentService) {
    this.content = content;
  }

  @Endpoint({
    method: "GET",
    path: "public/training-items",
    summary: "Exercises and session plans that clubs share with everyone, the newest first",
    tags: TAGS,
    access: { public: true },
    request: { query: SharedTrainingItemsQuerySchema },
    response: PublicTrainingItemListSchema,
    rateLimit: PAGE_LIMIT,
  })
  list(@Query() query: SharedTrainingItemsQuery): Promise<PublicTrainingItemList> {
    return this.content.list(query);
  }

  @Endpoint({
    method: "GET",
    path: "public/training-items/:slug",
    summary: "An exercise or session plan shared with everyone, as it was shared last",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicTrainingItemParamsSchema },
    response: PublicTrainingItemSchema,
    rateLimit: PAGE_LIMIT,
  })
  get(@Param() params: { slug: string }): Promise<PublicTrainingItem> {
    return this.content.get(params.slug);
  }

  @Endpoint({
    method: "GET",
    path: "public/training-items/:slug/pictures/:pictureId/:size",
    summary: "A picture the item's page shows now (the bytes; asked for again each time)",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicTrainingPictureParamsSchema },
    response: ImageSchema,
    responseType: "image/webp",
    rateLimit: PICTURE_LIMIT,
  })
  async picture(
    @Param() { slug, pictureId, size }: PictureParams,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const etag = `"${pictureId}-${size}"`;
    const headers = {
      etag,
      // Browsers and proxies ask every time: a picture that is hidden is gone.
      "cache-control": "no-cache",
      "x-robots-tag": "noindex, noimageindex, noarchive",
      "cross-origin-resource-policy": "same-site",
    };
    if (ifNoneMatch === etag) {
      await this.content.requirePicture(slug, pictureId);
      void reply.headers(headers).code(304);
      return Buffer.alloc(0);
    }
    const bytes = await this.content.picture(slug, pictureId, size);
    void reply.headers(headers).header("content-type", "image/webp");
    return bytes;
  }

  @Endpoint({
    method: "POST",
    path: "public/training-items/:slug/reports",
    summary: "Tell the operators that something shared with everyone is wrong",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicTrainingItemParamsSchema, body: ReportSharedContentSchema },
    response: z.null(),
    status: 204,
    rateLimit: REPORT_LIMIT,
    challenge: true,
  })
  async reportPublic(
    @Param() params: { slug: string },
    @Body() body: ReportSharedContentInput,
  ): Promise<null> {
    await this.content.report({ slug: params.slug }, body);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "shared-training-items/:sharedItemId/reports",
    summary: "Tell the operators that something a club shares is wrong; who does is not recorded",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: SharedTrainingItemParamsSchema, body: ReportSharedContentSchema },
    response: z.null(),
    status: 204,
    rateLimit: REPORT_LIMIT,
    challenge: true,
  })
  async report(
    @Param() params: { sharedItemId: string },
    @Body() body: ReportSharedContentInput,
  ): Promise<null> {
    await this.content.report({ id: params.sharedItemId }, body);
    return null;
  }

  // --- Operators ----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/shared-content-reports",
    summary: "Reports of shared content: open ones the oldest first, or decided ones (operators)",
    tags: ["ops"],
    access: { permission: "ops.shared_content.review", resource: "platform" },
    request: { query: SharedContentReportsQuerySchema },
    response: SharedContentReportListSchema,
  })
  reports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SharedContentReportsQuery,
  ): Promise<SharedContentReportList> {
    return this.content.reports(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "GET",
    path: "ops/shared-content-reports/:reportId",
    summary: "A report with the content it is about, also when that is hidden (operators)",
    tags: ["ops"],
    access: { permission: "ops.shared_content.review", resource: "platform" },
    request: { params: SharedContentReportParamsSchema },
    response: SharedContentReportSchema,
  })
  getReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReportParams,
  ): Promise<SharedContentReport> {
    return this.content.getReport(operatorActor(authz.context), params.reportId);
  }

  @Endpoint({
    method: "POST",
    path: "ops/shared-content-reports/:reportId/decision",
    summary: "Hide the content, keep it or show it again, with a reason (operators)",
    tags: ["ops"],
    access: { permission: "ops.shared_content.review", resource: "platform" },
    request: { params: SharedContentReportParamsSchema, body: DecideSharedContentReportSchema },
    response: z.null(),
    status: 204,
  })
  async decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReportParams,
    @Body() body: DecideSharedContentReportInput,
  ): Promise<null> {
    await this.content.decide(operatorActor(authz.context), params.reportId, body);
    return null;
  }
}
