// SPDX-License-Identifier: AGPL-3.0-only
// The settings of the public pages (P3.11, ADR 0077): the club's page, its
// logo and contacts, a team's page and single things shown or hidden. What
// takes something away works also for a restricted club.

import {
  ClubParamsSchema,
  type CreatePublicContactInput,
  CreatePublicContactSchema,
  GroupParamsSchema,
  type GroupPublicPage,
  GroupPublicPageSchema,
  PublicContactParamsSchema,
  type PublicContactSetting,
  type PublicContactSettingList,
  PublicContactSettingListSchema,
  PublicContactSettingSchema,
  PublicLogoParamsSchema,
  type PublicMark,
  type PublicMarkParams,
  PublicMarkParamsSchema,
  PublicMarkSchema,
  type PublicSite,
  PublicSiteSchema,
  type PublicSiteSettings,
  PublicSiteSettingsSchema,
  type PutPublicMarkInput,
  PutPublicMarkSchema,
  type StartPublicLogoUploadInput,
  StartPublicLogoUploadSchema,
  type UpdateGroupPublicPageInput,
  UpdateGroupPublicPageSchema,
  type UpdatePublicContactInput,
  UpdatePublicContactSchema,
  type UpdatePublicSiteInput,
  UpdatePublicSiteSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  AuthorizationService,
  canMarkPublic,
  canReadGroupMembers,
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { ClubLooksService } from "../club-looks/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { PublicPagesService } from "./public-pages.service.ts";
import { PublicSiteSettingsService } from "./public-site-settings.service.ts";

const TAGS = ["public-pages"];
const MANAGE = { permission: "club.public_pages.manage", resource: "club" } as const;
const GROUP_PAGE = { permission: "group.public_page.manage", resource: "group" } as const;
const MARK = { permission: "club.public_marks.set", resource: "club" } as const;

const EmptySchema = z.object({}).openapi("Empty");
const LogoUploadSchema = z
  .object({
    pictureId: z.uuid(),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: z.iso.datetime(),
  })
  .openapi("PublicLogoUpload");

@Controller()
export class PublicSiteSettingsController {
  private readonly settings: PublicSiteSettingsService;
  private readonly pages: PublicPagesService;
  private readonly authorization: AuthorizationService;
  private readonly looks: ClubLooksService;

  constructor(
    settings: PublicSiteSettingsService,
    pages: PublicPagesService,
    authorization: AuthorizationService,
    looks: ClubLooksService,
  ) {
    this.settings = settings;
    this.pages = pages;
    this.authorization = authorization;
    this.looks = looks;
  }

  // --- The club's page ---------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/public-site",
    summary: "The settings of the club's public page",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: PublicSiteSettingsSchema,
  })
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<PublicSiteSettings> {
    return this.settings.settings(tenantContext(authz, resourceOf(authz, "club").clubId));
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/public-site",
    summary: "Change the look, the parts and the rules of the club's public page",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: UpdatePublicSiteSchema },
    response: PublicSiteSettingsSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdatePublicSiteInput,
  ): Promise<PublicSiteSettings> {
    return this.settings.update(tenantContext(authz, resourceOf(authz, "club").clubId), body);
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/public-site/on",
    summary: "Turn on the club's public page: everyone on the internet can read it",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: PublicSiteSettingsSchema,
    status: 200,
  })
  turnOn(@CurrentAuthorization() authz: RequestAuthorization): Promise<PublicSiteSettings> {
    return this.settings.turn(tenantContext(authz, resourceOf(authz, "club").clubId), true);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/public-site/off",
    summary: "Turn off the club's public page, at once",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: PublicSiteSettingsSchema,
    status: 200,
    clubAccess: "exempt",
  })
  turnOff(@CurrentAuthorization() authz: RequestAuthorization): Promise<PublicSiteSettings> {
    return this.settings.turn(tenantContext(authz, resourceOf(authz, "club").clubId), false);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/public-site/preview",
    summary: "The home page as everyone would see it, also while it is off",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: PublicSiteSchema,
  })
  async preview(@CurrentAuthorization() authz: RequestAuthorization): Promise<PublicSite> {
    const site = await this.pages.preview(tenantContext(authz, resourceOf(authz, "club").clubId));
    // Nothing to show before the club has chosen anything.
    if (!site) throw new DomainError("public_site_off");
    return site;
  }

  // --- The logo (the club's look; the newer endpoints are /clubs/:clubId/look) ---------------------------------------------------------------------------

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/public-site/logo/uploads",
    summary: "Start uploading the club's logo (a short-lived pre-signed link)",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: StartPublicLogoUploadSchema },
    response: LogoUploadSchema,
    status: 201,
  })
  async startLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartPublicLogoUploadInput,
  ): Promise<z.infer<typeof LogoUploadSchema>> {
    const { uploadExpiresAt, ...upload } = await this.looks.startLogoUpload(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      body,
    );
    return { ...upload, uploadExpiresAt: uploadExpiresAt.toISOString() };
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/public-site/logo/uploads/:pictureId/complete",
    summary: "The logo is uploaded: it is checked and resized, then shown",
    tags: TAGS,
    access: MANAGE,
    request: { params: PublicLogoParamsSchema },
    response: EmptySchema,
    status: 202,
  })
  async completeLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { pictureId: string },
  ): Promise<Record<string, never>> {
    await this.looks.completeLogoUpload(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      params.pictureId,
    );
    return {};
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/public-site/logo",
    summary: "Remove the club's logo",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: EmptySchema,
    clubAccess: "exempt",
  })
  async removeLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<Record<string, never>> {
    await this.looks.removeLogo(tenantContext(authz, resourceOf(authz, "club").clubId));
    return {};
  }

  // --- Contacts ------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/public-contacts",
    summary: "The club's and its teams' public contacts",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: PublicContactSettingListSchema,
  })
  async contacts(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<PublicContactSettingList> {
    const { clubId } = resourceOf(authz, "club");
    return { items: await this.settings.contacts(tenantContext(authz, clubId)) };
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/public-contacts",
    summary: "Add a contact: a role or a function, with the function's own address",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: CreatePublicContactSchema },
    response: PublicContactSettingSchema,
    status: 201,
  })
  createContact(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreatePublicContactInput,
  ): Promise<PublicContactSetting> {
    return this.settings.createContact(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      body,
    );
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/public-contacts/:contactId",
    summary: "Change a public contact",
    tags: TAGS,
    access: MANAGE,
    request: { params: PublicContactParamsSchema, body: UpdatePublicContactSchema },
    response: PublicContactSettingSchema,
  })
  updateContact(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { contactId: string },
    @Body() body: UpdatePublicContactInput,
  ): Promise<PublicContactSetting> {
    return this.settings.updateContact(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      params.contactId,
      body,
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/public-contacts/:contactId",
    summary: "Remove a public contact",
    tags: TAGS,
    access: MANAGE,
    request: { params: PublicContactParamsSchema },
    response: EmptySchema,
    clubAccess: "exempt",
  })
  async deleteContact(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { contactId: string },
  ): Promise<Record<string, never>> {
    await this.settings.deleteContact(
      tenantContext(authz, resourceOf(authz, "club").clubId),
      params.contactId,
    );
    return {};
  }

  // --- A team's page ---------------------------------------------------------------------------

  /** How many players are shown says something of the others: only for who sees them all. */
  private counts(authz: RequestAuthorization): boolean {
    return canReadGroupMembers(authz.actor, resourceOf(authz, "group"));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/public-page",
    summary: "What a team shows on the club's public page",
    tags: TAGS,
    access: GROUP_PAGE,
    request: { params: GroupParamsSchema },
    response: GroupPublicPageSchema,
  })
  groupPage(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupPublicPage> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return this.settings.groupPage(tenantContext(authz, clubId), groupId, {
      counts: this.counts(authz),
    });
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId/public-page",
    summary: "Change what a team shows: within what the club allows",
    tags: TAGS,
    access: GROUP_PAGE,
    request: { params: GroupParamsSchema, body: UpdateGroupPublicPageSchema },
    response: GroupPublicPageSchema,
  })
  updateGroupPage(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateGroupPublicPageInput,
  ): Promise<GroupPublicPage> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return this.settings.updateGroupPage(tenantContext(authz, clubId), groupId, body, {
      counts: this.counts(authz),
    });
  }

  // --- Single things -----------------------------------------------------------------------------

  /** The thing is in the club, and the caller manages the page of one of its groups or the club's. */
  private async requireMarkable(
    authz: RequestAuthorization,
    { item, sourceId }: PublicMarkParams,
  ): Promise<string> {
    const { clubId } = resourceOf(authz, "club");
    const groupIds = await this.settings.markGroups(tenantContext(authz, clubId), item, sourceId);
    const refs =
      groupIds.length > 0 ? await this.authorization.groupRefs(authz, clubId, groupIds) : [];
    if (!canMarkPublic(authz.actor, clubId, refs)) throw new ProblemError("forbidden");
    return clubId;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/public-marks/:item/:sourceId",
    summary: "Whether a group, an event or a match result is shown on the club's page",
    tags: TAGS,
    access: MARK,
    request: { params: PublicMarkParamsSchema },
    response: PublicMarkSchema,
  })
  async mark(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PublicMarkParams,
  ): Promise<PublicMark> {
    const clubId = await this.requireMarkable(authz, params);
    const { item, sourceId } = params;
    return {
      item,
      sourceId,
      shown: await this.settings.mark(tenantContext(authz, clubId), item, sourceId),
    };
  }

  @RequiresEntitlement("public_pages")
  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/public-marks/:item/:sourceId",
    summary: "Show or hide a group, an event or a match result on the club's page",
    tags: TAGS,
    access: MARK,
    request: { params: PublicMarkParamsSchema, body: PutPublicMarkSchema },
    response: PublicMarkSchema,
  })
  async setMark(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: PublicMarkParams,
    @Body() body: PutPublicMarkInput,
  ): Promise<PublicMark> {
    const clubId = await this.requireMarkable(authz, params);
    const { item, sourceId } = params;
    await this.settings.setMark(tenantContext(authz, clubId), item, sourceId, body);
    return { item, sourceId, shown: body.shown };
  }
}
