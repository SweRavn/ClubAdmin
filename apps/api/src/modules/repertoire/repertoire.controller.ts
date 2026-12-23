// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire of a group and the order at an activity (P3.23 part B, ADR 0073).

import {
  ActivityParamsSchema,
  type ActivityWorks,
  ActivityWorksSchema,
  type CreateWorkInput,
  CreateWorkSchema,
  GroupParamsSchema,
  GroupWorkParamsSchema,
  type PutActivityWorksInput,
  PutActivityWorksSchema,
  type UpdateWorkInput,
  UpdateWorkSchema,
  type Work,
  type WorkList,
  WorkListSchema,
  WorkSchema,
  WorksQuerySchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type GroupRef,
  permits,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { type RepertoireContext, RepertoireService } from "./repertoire.service.ts";

const TAGS = ["repertoire"];

/** The archive decides who opens the sheet music: its audience and those who manage it. */
const contextOf = (
  authz: RequestAuthorization,
  clubId: string,
  groups: readonly GroupRef[],
): RepertoireContext => ({
  tenant: tenantContext(authz, clubId),
  reader: {
    personId: authz.actor.personId,
    manages: permits(authz.actor, "club.documents.manage", { kind: "club", clubId })
      ? "all"
      : groups
          .filter((g) =>
            permits(authz.actor, "group.documents.manage", {
              kind: "group",
              archived: false,
              ownersCanAppointCoOwners: false,
              ...g,
            }),
          )
          .map((g) => g.groupId),
  },
});

@Controller()
export class RepertoireController {
  private readonly repertoire: RepertoireService;

  constructor(repertoire: RepertoireService) {
    this.repertoire = repertoire;
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/works",
    summary:
      "The group's works and those of the groups above it, with the sheet music one may open",
    tags: TAGS,
    access: { permission: "group.activities.read", resource: "group" },
    request: { params: GroupParamsSchema, query: WorksQuerySchema },
    response: WorkListSchema,
  })
  listWorks(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof WorksQuerySchema>,
  ): Promise<WorkList> {
    const group = resourceOf(authz, "group");
    return this.repertoire.list(
      contextOf(authz, group.clubId, [group]),
      group.groupId,
      query,
      permits(authz.actor, "group.activities.manage", group),
    );
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/works",
    summary: "Add a work to the group's repertoire",
    tags: TAGS,
    access: { permission: "group.activities.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: CreateWorkSchema },
    response: WorkSchema,
  })
  createWork(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateWorkInput,
  ): Promise<Work> {
    const group = resourceOf(authz, "group");
    return this.repertoire.create(contextOf(authz, group.clubId, [group]), group.groupId, body);
  }

  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId/works/:workId",
    summary: "Change one of the group's own works; sheet music one may not open stays",
    tags: TAGS,
    access: { permission: "group.activities.manage", resource: "group" },
    request: { params: GroupWorkParamsSchema, body: UpdateWorkSchema },
    response: WorkSchema,
  })
  updateWork(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupWorkParamsSchema>,
    @Body() body: UpdateWorkInput,
  ): Promise<Work> {
    const group = resourceOf(authz, "group");
    const context = contextOf(authz, group.clubId, [group]);
    return this.repertoire.update(context, params.groupId, params.workId, body);
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/works/:workId",
    summary: "Take a work out of the repertoire; past concerts keep it",
    tags: TAGS,
    access: { permission: "group.activities.manage", resource: "group" },
    request: { params: GroupWorkParamsSchema },
    response: z.null(),
    status: 204,
  })
  async archiveWork(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupWorkParamsSchema>,
  ): Promise<null> {
    const group = resourceOf(authz, "group");
    await this.repertoire.archive(
      contextOf(authz, group.clubId, [group]),
      params.groupId,
      params.workId,
    );
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/works",
    summary: "What is played at the activity, in order",
    tags: TAGS,
    access: { permission: "activity.read", resource: "activity" },
    request: { params: ActivityParamsSchema },
    response: ActivityWorksSchema,
  })
  getActivityWorks(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
  ): Promise<ActivityWorks> {
    const { clubId, groups } = resourceOf(authz, "activity");
    return this.repertoire.activityWorks(contextOf(authz, clubId, groups), params.activityId);
  }

  @Endpoint({
    method: "PUT",
    path: "activities/:activityId/works",
    summary: "Set what is played at the activity, in order",
    tags: TAGS,
    access: { permission: "activity.manage", resource: "activity" },
    request: { params: ActivityParamsSchema, body: PutActivityWorksSchema },
    response: ActivityWorksSchema,
  })
  putActivityWorks(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
    @Body() body: PutActivityWorksInput,
  ): Promise<ActivityWorks> {
    const { clubId, groups } = resourceOf(authz, "activity");
    return this.repertoire.setActivityWorks(
      contextOf(authz, clubId, groups),
      params.activityId,
      groups.map((g) => g.groupId),
      body,
    );
  }
}
