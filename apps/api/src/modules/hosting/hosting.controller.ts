// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation: public to read (every web page shows it, also
// signed out), and the operators' settings, on the console's own page.
import {
  HostingLogoParamsSchema,
  type HostingLogoUploadStarted,
  HostingLogoUploadStartedSchema,
  type HostingOrganization,
  HostingOrganizationSchema,
  type OpsHostingOrganization,
  OpsHostingOrganizationSchema,
  type StartHostingLogoUploadInput,
  StartHostingLogoUploadSchema,
  type UpdateHostingOrganizationInput,
  UpdateHostingOrganizationSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { HostingService } from "./hosting.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.hosting.manage", resource: "platform" } as const;
const LOGO_LIMIT = { max: 600, timeWindowMs: 60_000 };

const ImageSchema = z
  .custom<Buffer>((value) => Buffer.isBuffer(value))
  .openapi({ type: "string", format: "binary" });

@Controller()
export class HostingController {
  private readonly hosting: HostingService;

  constructor(hosting: HostingService) {
    this.hosting = hosting;
  }

  @Endpoint({
    method: "GET",
    path: "meta/hosting",
    summary: "The organisation that hosts this installation (name, link, text and logo)",
    tags: ["meta"],
    access: { public: true },
    response: HostingOrganizationSchema,
  })
  @Header("Cache-Control", "public, max-age=30")
  current(): Promise<HostingOrganization> {
    return this.hosting.current();
  }

  @Endpoint({
    method: "GET",
    path: "meta/hosting/logo/:logoId",
    summary: "The hosting organisation's logo (a new logo has a new ID)",
    tags: ["meta"],
    access: { public: true },
    request: { params: HostingLogoParamsSchema },
    response: ImageSchema,
    responseType: "image/webp",
    rateLimit: LOGO_LIMIT,
  })
  async logo(
    @Param("logoId") logoId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const bytes = await this.hosting.logo(logoId);
    void reply.headers({
      "content-type": "image/webp",
      "cache-control": "public, max-age=31536000, immutable",
      "cross-origin-resource-policy": "same-site",
    });
    return bytes;
  }

  @Endpoint({
    method: "GET",
    path: "ops/hosting",
    summary: "The hosting organisation, with an upload that is not shown yet",
    tags: TAGS,
    access: ACCESS,
    response: OpsHostingOrganizationSchema,
  })
  settings(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsHostingOrganization> {
    return this.hosting.settings(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PUT",
    path: "ops/hosting",
    summary: "Set the hosting organisation's name, link and texts",
    tags: TAGS,
    access: ACCESS,
    request: { body: UpdateHostingOrganizationSchema },
    response: OpsHostingOrganizationSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateHostingOrganizationInput,
  ): Promise<OpsHostingOrganization> {
    return this.hosting.update(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "POST",
    path: "ops/hosting/logo/uploads",
    summary: "Start uploading a logo (PNG, JPEG or WebP)",
    tags: TAGS,
    access: ACCESS,
    request: { body: StartHostingLogoUploadSchema },
    response: HostingLogoUploadStartedSchema,
    status: 201,
  })
  startUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartHostingLogoUploadInput,
  ): Promise<HostingLogoUploadStarted> {
    return this.hosting.startLogoUpload(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "POST",
    path: "ops/hosting/logo/uploads/:logoId/complete",
    summary: "The logo is uploaded: check it, then show it",
    tags: TAGS,
    access: ACCESS,
    request: { params: HostingLogoParamsSchema },
    response: z.null(),
    status: 204,
  })
  async completeUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("logoId") logoId: string,
  ): Promise<null> {
    await this.hosting.completeLogoUpload(operatorActor(authz.context), logoId);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/hosting/logo",
    summary: "Remove the logo (and an upload that is not shown yet)",
    tags: TAGS,
    access: ACCESS,
    response: z.null(),
    status: 204,
  })
  async removeLogo(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.hosting.removeLogo(operatorActor(authz.context));
    return null;
  }
}
