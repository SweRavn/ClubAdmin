// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3, ADR 0061): the person or a guardian uploads,
// checks and removes a picture; leaders take one away in their club or in
// a group they lead. Who may see a picture is the presenter's
// (PersonSummary.picture).
import {
  ClubPersonPictureParamsSchema,
  GroupPersonPictureParamsSchema,
  PersonPictureParamsSchema,
  type PictureScopeQuery,
  PictureScopeQuerySchema,
  type PictureState,
  PictureStateSchema,
  PictureUploadParamsSchema,
  type PictureUploadStarted,
  PictureUploadStartedSchema,
  type RemovePictureInput,
  RemovePictureSchema,
  type StartPictureUploadInput,
  StartPictureUploadSchema,
  z,
} from "@clubadmin/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PersonPicturesService } from "./person-pictures.service.ts";

const TAGS = ["pictures"];

@Controller()
export class PersonPicturesController {
  private readonly pictures: PersonPicturesService;
  private readonly presenter: PersonPresenter;

  constructor(pictures: PersonPicturesService, presenter: PersonPresenter) {
    this.pictures = pictures;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "POST",
    path: "people/:personId/picture/uploads",
    summary: "Start uploading my or my ward's picture (clubId: the club's own picture)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonPictureParamsSchema, body: StartPictureUploadSchema },
    response: PictureUploadStartedSchema,
    status: 201,
  })
  async startUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonPictureParamsSchema>,
    @Body() body: StartPictureUploadInput,
  ): Promise<PictureUploadStarted> {
    const started = await this.pictures.startUpload(authz.context, params.personId, body);
    return { ...started, uploadExpiresAt: started.uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "people/:personId/picture/uploads/:pictureId/complete",
    summary: "The picture is uploaded: check and resize it, then show it",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PictureUploadParamsSchema },
    response: z.null(),
    status: 204,
  })
  async completeUpload(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PictureUploadParamsSchema>,
  ): Promise<null> {
    await this.pictures.completeUpload(authz.context, params.personId, params.pictureId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "people/:personId/picture",
    summary: "My or my ward's picture (clubId: the club's own) and the latest upload's state",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonPictureParamsSchema, query: PictureScopeQuerySchema },
    response: PictureStateSchema,
  })
  async state(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonPictureParamsSchema>,
    @Query() query: PictureScopeQuery,
  ): Promise<PictureState> {
    const state = await this.pictures.state(authz.context, params.personId, query.clubId ?? null);
    return {
      picture: this.presenter.pictureOf(params.personId, state.pictureId),
      upload: state.upload
        ? {
            id: state.upload.id,
            status: state.upload.status,
            createdAt: state.upload.createdAt.toISOString(),
          }
        : null,
      hiddenInClub: state.hiddenInClub,
    };
  }

  @Endpoint({
    method: "DELETE",
    path: "people/:personId/picture",
    summary: "Remove my or my ward's picture (clubId: the club's own)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonPictureParamsSchema, query: PictureScopeQuerySchema },
    response: z.null(),
    status: 204,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonPictureParamsSchema>,
    @Query() query: PictureScopeQuery,
  ): Promise<null> {
    await this.pictures.remove(authz.context, params.personId, query.clubId ?? null);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/people/:personId/picture/remove",
    summary: "Take a member's picture away in the club (the member is told why)",
    tags: TAGS,
    access: { permission: "club.people.pictures.remove", resource: "club" },
    request: { params: ClubPersonPictureParamsSchema, body: RemovePictureSchema },
    response: z.null(),
    status: 204,
  })
  async takeAwayInClub(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubPersonPictureParamsSchema>,
    @Body() body: RemovePictureInput,
  ): Promise<null> {
    const club = resourceOf(authz, "club");
    await this.pictures.takeAway(tenantContext(authz, club.clubId), params.personId, body.reason);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/members/:personId/picture/remove",
    summary: "Take a group member's picture away in the club (the member is told why)",
    tags: TAGS,
    access: { permission: "group.people.pictures.remove", resource: "group" },
    request: { params: GroupPersonPictureParamsSchema, body: RemovePictureSchema },
    response: z.null(),
    status: 204,
  })
  async takeAwayInGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupPersonPictureParamsSchema>,
    @Body() body: RemovePictureInput,
  ): Promise<null> {
    const group = resourceOf(authz, "group");
    await this.pictures.takeAway(tenantContext(authz, group.clubId), params.personId, body.reason, {
      groupId: group.groupId,
    });
    return null;
  }
}
