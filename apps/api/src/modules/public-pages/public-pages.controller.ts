// SPDX-License-Identifier: AGPL-3.0-only
// What everyone may read of a club, without logging in (P3.11, ADR 0077).
// Nothing here reads who the caller is: a member and a visitor get the same.

import { type Locale, negotiateLocale } from "@laganda/i18n";
import {
  type AskPrivacyQuestionPubliclyInput,
  AskPrivacyQuestionPubliclySchema,
  type CreatePublicReportInput,
  CreatePublicReportSchema,
  privacyCaseReference,
  type PrivacyQuestionReceipt,
  PrivacyQuestionReceiptSchema,
  type PublicContactList,
  PublicContactListSchema,
  type PublicEventList,
  PublicEventListSchema,
  type PublicEventsQuery,
  PublicEventsQuerySchema,
  type PublicGroup,
  type PublicGroupList,
  PublicGroupListSchema,
  PublicGroupParamsSchema,
  PublicGroupSchema,
  PublicMediaParamsSchema,
  type PublicPost,
  type PublicPostList,
  PublicPostListSchema,
  PublicPostParamsSchema,
  PublicPostSchema,
  type PublicPostsQuery,
  PublicPostsQuerySchema,
  type PublicPrivacyForm,
  PublicPrivacyFormSchema,
  type PublicPrivacyPolicy,
  PublicPrivacyPolicySchema,
  type PublicReportReceipt,
  PublicReportReceiptSchema,
  type PublicSite,
  PublicSiteParamsSchema,
  PublicSiteSchema,
  type PublicSquad,
  PublicSquadSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Headers, Inject, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import { policyValues, PrivacyCasesService, renderPolicy } from "../privacy/index.ts";
import { PublicPagesService } from "./public-pages.service.ts";

const TAGS = ["public-pages"];
/** Per address: a visitor reads a few pages a minute; a page has a few pictures. */
const PAGE_LIMIT = { max: 120, timeWindowMs: 60_000 };
const PICTURE_LIMIT = { max: 600, timeWindowMs: 60_000 };

/** Per address: decision 17. */
const REPORT_LIMIT = { max: 5, timeWindowMs: 60 * 60_000 };

const ImageSchema = z
  .custom<Buffer>((value) => Buffer.isBuffer(value))
  .openapi({ type: "string", format: "binary" });

@Controller()
export class PublicPagesController {
  private readonly pages: PublicPagesService;
  private readonly config: ApiConfig;
  private readonly cases: PrivacyCasesService;

  constructor(
    pages: PublicPagesService,
    @Inject(API_CONFIG) config: ApiConfig,
    cases: PrivacyCasesService,
  ) {
    this.pages = pages;
    this.config = config;
    this.cases = cases;
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/site",
    summary: "A club's public home page: its look and the parts it shows",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicSiteSchema,
    rateLimit: PAGE_LIMIT,
  })
  site(@Param() params: { slug: string }): Promise<PublicSite> {
    return this.pages.site(params.slug);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/groups",
    summary: "The groups a club shows to everyone",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicGroupListSchema,
    rateLimit: PAGE_LIMIT,
  })
  groups(@Param() params: { slug: string }): Promise<PublicGroupList> {
    return this.pages.groups(params.slug);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/groups/:groupSlug",
    summary: "A team's public page: what the club allows and the team has turned on",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicGroupParamsSchema },
    response: PublicGroupSchema,
    rateLimit: PAGE_LIMIT,
  })
  group(@Param() params: { slug: string; groupSlug: string }): Promise<PublicGroup> {
    return this.pages.group(params.slug, params.groupSlug);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/groups/:groupSlug/squad",
    summary: "The players of a team who have said yes to being shown",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicGroupParamsSchema },
    response: PublicSquadSchema,
    rateLimit: PAGE_LIMIT,
  })
  squad(@Param() params: { slug: string; groupSlug: string }): Promise<PublicSquad> {
    return this.pages.squad(params.slug, params.groupSlug);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/events",
    summary: "Coming events the club has chosen to show to everyone",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema, query: PublicEventsQuerySchema },
    response: PublicEventListSchema,
    rateLimit: PAGE_LIMIT,
  })
  events(
    @Param() params: { slug: string },
    @Query() query: PublicEventsQuery,
  ): Promise<PublicEventList> {
    return this.pages.events(params.slug, query);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/contacts",
    summary: "The club's contacts: roles and functions, with the names of those who said yes",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicContactListSchema,
    rateLimit: PAGE_LIMIT,
  })
  contacts(@Param() params: { slug: string }): Promise<PublicContactList> {
    return this.pages.contacts(params.slug);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/privacy-policy",
    summary: "The club's published privacy policy, in the language asked for",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicPrivacyPolicySchema,
    rateLimit: PAGE_LIMIT,
  })
  async policy(
    @Param() params: { slug: string },
    @Headers("accept-language") language: string | undefined,
  ): Promise<PublicPrivacyPolicy> {
    const row = await this.pages.policy(params.slug);
    const locale: Locale = negotiateLocale(language);
    return {
      version: row.version,
      effectiveFrom: row.effectiveFrom,
      sections: renderPolicy(
        locale,
        row.templateVersion,
        policyValues(
          { name: row.club, organizationNumber: row.organizationNumber, email: row.email },
          row.settings,
          this.config,
        ),
      ).map(({ key, title, body }) => ({ key, title, body })),
    };
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/privacy",
    summary: "What the form for questions about personal data shows somebody without an account",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicPrivacyFormSchema,
    rateLimit: PAGE_LIMIT,
  })
  async privacyForm(@Param() params: { slug: string }): Promise<PublicPrivacyForm> {
    return this.cases.publicForm(await this.pages.clubOf(params.slug));
  }

  @Endpoint({
    method: "POST",
    path: "public/clubs/:slug/privacy",
    summary: "Ask the club about personal data without an account; the answer comes by email",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema, body: AskPrivacyQuestionPubliclySchema },
    response: PrivacyQuestionReceiptSchema,
    status: 201,
    rateLimit: REPORT_LIMIT,
    challenge: true,
  })
  async askAboutData(
    @Param() params: { slug: string },
    @Headers("accept-language") language: string | undefined,
    @Body() body: AskPrivacyQuestionPubliclyInput,
  ): Promise<PrivacyQuestionReceipt> {
    const clubId = await this.pages.clubOf(params.slug);
    const row = await this.cases.askPublicly(clubId, negotiateLocale(language), body);
    return { reference: privacyCaseReference(row.id), dueAt: row.dueAt.toISOString() };
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/posts",
    summary: "The club's news with its teams' match reports and posts, newest first",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema, query: PublicPostsQuerySchema },
    response: PublicPostListSchema,
    rateLimit: PAGE_LIMIT,
  })
  posts(
    @Param() params: { slug: string },
    @Query() query: PublicPostsQuery,
  ): Promise<PublicPostList> {
    return this.pages.posts(params.slug, query);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/posts/:postSlug",
    summary: "A match report, a post or news, with the names and pictures of those who said yes",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicPostParamsSchema },
    response: PublicPostSchema,
    rateLimit: PAGE_LIMIT,
  })
  post(@Param() params: { slug: string; postSlug: string }): Promise<PublicPost> {
    return this.pages.post(params.slug, params.postSlug);
  }

  @Endpoint({
    method: "POST",
    path: "public/clubs/:slug/reports",
    summary: "Report a post or a picture in it: a picture is hidden until somebody has looked",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema, body: CreatePublicReportSchema },
    response: PublicReportReceiptSchema,
    status: 201,
    rateLimit: REPORT_LIMIT,
    challenge: true,
  })
  report(
    @Param() params: { slug: string },
    @Body() body: CreatePublicReportInput,
  ): Promise<PublicReportReceipt> {
    return this.pages.report(params.slug, body);
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/media/:pictureId/:size",
    summary: "A picture the club's page shows now (the bytes; asked for again each time)",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicMediaParamsSchema },
    response: ImageSchema,
    responseType: "image/webp",
    rateLimit: PICTURE_LIMIT,
  })
  async media(
    @Param() params: { slug: string; pictureId: string; size: string },
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const version = await this.pages.pictureVersion(params.slug, params.pictureId);
    const etag = `"${params.pictureId}-${version}-${params.size}"`;
    const headers = {
      etag,
      // Browsers and proxies ask every time: a picture taken away is gone.
      "cache-control": "no-cache",
      "x-robots-tag": "noindex, noimageindex, noarchive",
      "cross-origin-resource-policy": "same-site",
    };
    if (ifNoneMatch === etag) {
      void reply.headers(headers).code(304);
      return Buffer.alloc(0);
    }
    const bytes = await this.pages.pictureBytes(params.pictureId, Number(params.size));
    void reply.headers(headers).header("content-type", "image/webp");
    return bytes;
  }
}
