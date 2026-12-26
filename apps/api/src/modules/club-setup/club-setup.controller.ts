// SPDX-License-Identifier: AGPL-3.0-only
import {
  ClubParamsSchema,
  type ClubSetup,
  ClubSetupSchema,
  type UpdateClubSetupInput,
  UpdateClubSetupSchema,
} from "@laganda/shared";
import { Body, Controller } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { ClubSetupService } from "./club-setup.service.ts";

@Controller("clubs")
export class ClubSetupController {
  private readonly setup: ClubSetupService;

  constructor(setup: ClubSetupService) {
    this.setup = setup;
  }

  @Endpoint({
    method: "GET",
    path: ":clubId/setup",
    summary: "How far the club has come in the guide for new clubs",
    tags: ["clubs"],
    access: { permission: "club.setup.manage", resource: "club" },
    request: { params: ClubParamsSchema },
    response: ClubSetupSchema,
  })
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<ClubSetup> {
    const { clubId } = resourceOf(authz, "club");
    return this.setup.get(tenantContext(authz, clubId));
  }

  @Endpoint({
    method: "PATCH",
    path: ":clubId/setup",
    summary: "Mark a step of the guide as done, or finish, dismiss or reopen it",
    tags: ["clubs"],
    access: { permission: "club.setup.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: UpdateClubSetupSchema },
    response: ClubSetupSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateClubSetupInput,
  ): Promise<ClubSetup> {
    const { clubId } = resourceOf(authz, "club");
    return this.setup.update(tenantContext(authz, clubId), body);
  }
}
