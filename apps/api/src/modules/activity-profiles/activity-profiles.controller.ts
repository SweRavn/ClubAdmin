// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles and tools of a club (P3.23, ADR 0073). A group's choice
// of profile is with the group.

import {
  type ActivityProfile,
  type ActivityProfileList,
  ActivityProfileListSchema,
  ActivityProfileSchema,
  ActivityProfilesQuerySchema,
  ClubParamsSchema,
  ClubProfileParamsSchema,
  ClubToolParamsSchema,
  type CreateActivityProfileInput,
  CreateActivityProfileSchema,
  type PutClubToolInput,
  PutClubToolSchema,
  type PutProfileChoiceInput,
  PutProfileChoiceSchema,
  type UpdateActivityProfileInput,
  UpdateActivityProfileSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  permits,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { ActivityProfilesService } from "./activity-profiles.service.ts";

const TAGS = ["activity profiles"];

@Controller()
export class ActivityProfilesController {
  private readonly profiles: ActivityProfilesService;

  constructor(profiles: ActivityProfilesService) {
    this.profiles = profiles;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/activity-profiles",
    summary: "What the club's groups can be: shipped profiles and the club's own, with their tools",
    tags: TAGS,
    access: { permission: "club.activity_profiles.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ActivityProfilesQuerySchema },
    response: ActivityProfileListSchema,
  })
  async listProfiles(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof ActivityProfilesQuerySchema>,
  ): Promise<ActivityProfileList> {
    const club = resourceOf(authz, "club");
    const canManage = permits(authz.actor, "club.activity_profiles.manage", club);
    const list = await this.profiles.list(tenantContext(authz, club.clubId), {
      archived: query.archived && canManage,
    });
    return { ...list, canManage };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/activity-profiles",
    summary: "Add a profile of the club's own, for example a copy of a shipped one",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateActivityProfileSchema },
    response: ActivityProfileSchema,
  })
  createProfile(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateActivityProfileInput,
  ): Promise<ActivityProfile> {
    return this.profiles.create(tenantContext(authz, resourceOf(authz, "club").clubId), body);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/activity-profiles/default",
    summary: "The profile of groups that neither choose nor inherit one (null: the general one)",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: PutProfileChoiceSchema },
    response: z.null(),
    status: 204,
  })
  async setDefault(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutProfileChoiceInput,
  ): Promise<null> {
    const { clubId } = resourceOf(authz, "club");
    await this.profiles.setDefault(tenantContext(authz, clubId), body.profile);
    return null;
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/activity-profiles/:profileId",
    summary: "Change or archive one of the club's own profiles; past activities keep their names",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubProfileParamsSchema, body: UpdateActivityProfileSchema },
    response: ActivityProfileSchema,
  })
  updateProfile(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubProfileParamsSchema>,
    @Body() body: UpdateActivityProfileInput,
  ): Promise<ActivityProfile> {
    const { clubId } = resourceOf(authz, "club");
    return this.profiles.update(tenantContext(authz, clubId), params.profileId, body);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/tools/:tool",
    summary: "Turn a tool on or off, for one profile or for every profile that offers it",
    tags: TAGS,
    access: { permission: "club.activity_profiles.manage", resource: "club" },
    request: { params: ClubToolParamsSchema, body: PutClubToolSchema },
    response: z.null(),
    status: 204,
  })
  async setTool(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubToolParamsSchema>,
    @Body() body: PutClubToolInput,
  ): Promise<null> {
    const { clubId } = resourceOf(authz, "club");
    await this.profiles.setTool(tenantContext(authz, clubId), params.tool, body);
    return null;
  }
}
