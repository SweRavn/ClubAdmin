// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look (P3.32, ADR 0092). Everyone in the club reads it with
// their clubs (GET /me/clubs); here it is chosen.

import {
  ClubLogoParamsSchema,
  ClubLogoUploadSchema,
  type ClubLogoUploadSchema as ClubLogoUploadShape,
  type ClubLookSettings,
  ClubLookSettingsSchema,
  ClubParamsSchema,
  type PutClubLookInput,
  PutClubLookSchema,
  type StartClubLogoUploadInput,
  StartClubLogoUploadSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { ClubLooksService } from "./club-looks.service.ts";

const TAGS = ["club-look"];
const MANAGE = { permission: "club.look.manage", resource: "club" } as const;
const EmptySchema = z.object({}).openapi("Empty");

const contextOf = (authz: RequestAuthorization) =>
  tenantContext(authz, resourceOf(authz, "club").clubId);

@Controller("clubs/:clubId/look")
export class ClubLooksController {
  private readonly looks: ClubLooksService;

  constructor(looks: ClubLooksService) {
    this.looks = looks;
  }

  @Endpoint({
    method: "GET",
    path: "",
    summary: "The club's look, and what was adjusted to be readable",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: ClubLookSettingsSchema,
  })
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<ClubLookSettings> {
    return this.looks.settings(contextOf(authz));
  }

  @Endpoint({
    method: "PUT",
    path: "",
    summary: "Choose the club's colours or a ready-made variant",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: PutClubLookSchema },
    response: ClubLookSettingsSchema,
  })
  put(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutClubLookInput,
  ): Promise<ClubLookSettings> {
    return this.looks.update(contextOf(authz), body);
  }

  @Endpoint({
    method: "DELETE",
    path: "",
    summary: "Remove the club's own colours and logo: back to the variant that suits its activity",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: ClubLookSettingsSchema,
  })
  reset(@CurrentAuthorization() authz: RequestAuthorization): Promise<ClubLookSettings> {
    return this.looks.reset(contextOf(authz));
  }

  @Endpoint({
    method: "POST",
    path: "logo/uploads",
    summary: "Start uploading the club's logo (a short-lived pre-signed link)",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: StartClubLogoUploadSchema },
    response: ClubLogoUploadSchema,
    status: 201,
  })
  async startLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartClubLogoUploadInput,
  ): Promise<z.infer<typeof ClubLogoUploadShape>> {
    const { uploadExpiresAt, ...upload } = await this.looks.startLogoUpload(contextOf(authz), body);
    return { ...upload, uploadExpiresAt: uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "logo/uploads/:pictureId/complete",
    summary: "The logo is uploaded: it is checked and resized, then shown",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubLogoParamsSchema },
    response: EmptySchema,
    status: 202,
  })
  async completeLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { pictureId }: z.infer<typeof ClubLogoParamsSchema>,
  ): Promise<Record<string, never>> {
    await this.looks.completeLogoUpload(contextOf(authz), pictureId);
    return {};
  }

  @Endpoint({
    method: "DELETE",
    path: "logo",
    summary: "Remove the club's logo",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema },
    response: EmptySchema,
  })
  async removeLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<Record<string, never>> {
    await this.looks.removeLogo(contextOf(authz));
    return {};
  }
}
