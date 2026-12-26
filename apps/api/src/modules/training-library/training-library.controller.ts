// SPDX-License-Identifier: AGPL-3.0-only
// The club's training library (P3.13 part A, ADR 0078). The service decides
// which items the caller may read (the club's and their own drafts) and
// change (their own; all with `club.training_library.manage`).
import {
  ClubParamsSchema,
  type CopyTrainingItemInput,
  CopyTrainingItemSchema,
  type CreateTrainingItemInput,
  CreateTrainingItemSchema,
  PatchTrainingItemSchema,
  type PictureUploadStarted,
  PictureUploadStartedSchema,
  type PutTrainingItemInput,
  PutTrainingItemSchema,
  type StartTrainingPictureInput,
  StartTrainingPictureSchema,
  type TrainingItem,
  type TrainingItemList,
  TrainingItemListSchema,
  TrainingItemParamsSchema,
  TrainingItemSchema,
  type TrainingItemsQuery,
  TrainingItemsQuerySchema,
  TrainingPictureParamsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { presentTrainingItem, trainingContextOf } from "./training-item.presenter.ts";
import { type TrainingItemView, TrainingLibraryService } from "./training-library.service.ts";

const TAGS = ["training-library"];
type ItemParams = z.infer<typeof TrainingItemParamsSchema>;

@Controller()
export class TrainingLibraryController {
  private readonly library: TrainingLibraryService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(library: TrainingLibraryService, people: PeopleService, presenter: PersonPresenter) {
    this.library = library;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/training-items",
    summary: "The club's exercises and session plans, and the caller's drafts, the newest first",
    tags: TAGS,
    access: { permission: "club.training_library.read", resource: "club" },
    request: { params: ClubParamsSchema, query: TrainingItemsQuerySchema },
    response: TrainingItemListSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingItemsQuery,
  ): Promise<TrainingItemList> {
    return this.library.list(trainingContextOf(authz), query);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-items",
    summary: "Write an exercise or a session plan; a draft until it is shown to the club's leaders",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateTrainingItemSchema },
    response: TrainingItemSchema,
    status: 201,
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateTrainingItemInput,
  ): Promise<TrainingItem> {
    return this.present(authz, await this.library.create(trainingContextOf(authz), body));
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/training-items/:itemId",
    summary: "An exercise or a session plan with its pictures, blocks and credits",
    tags: TAGS,
    access: { permission: "club.training_library.read", resource: "club" },
    request: { params: TrainingItemParamsSchema },
    response: TrainingItemSchema,
  })
  async get(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
  ): Promise<TrainingItem> {
    return this.present(authz, await this.library.get(trainingContextOf(authz), params.itemId));
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/training-items/:itemId",
    summary: "Save the item as a new version; plans that have the earlier one keep it",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: TrainingItemParamsSchema, body: PutTrainingItemSchema },
    response: TrainingItemSchema,
  })
  async put(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
    @Body() body: PutTrainingItemInput,
  ): Promise<TrainingItem> {
    return this.present(
      authz,
      await this.library.update(trainingContextOf(authz), params.itemId, body),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/training-items/:itemId",
    summary: "Show a draft to the club's leaders, or take an archived item back into use",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: TrainingItemParamsSchema, body: PatchTrainingItemSchema },
    response: TrainingItemSchema,
  })
  async patch(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
  ): Promise<TrainingItem> {
    return this.present(authz, await this.library.show(trainingContextOf(authz), params.itemId));
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/training-items/:itemId",
    summary: "Archive the item; a draft that nothing uses is deleted",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: TrainingItemParamsSchema },
    response: z.null(),
    status: 204,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
  ): Promise<null> {
    await this.library.remove(trainingContextOf(authz), params.itemId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-items/:itemId/copies",
    summary: "Copy the item to a draft of the caller's",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: TrainingItemParamsSchema, body: CopyTrainingItemSchema },
    response: TrainingItemSchema,
    status: 201,
  })
  async copy(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
    @Body() body: CopyTrainingItemInput,
  ): Promise<TrainingItem> {
    return this.present(
      authz,
      await this.library.copy(trainingContextOf(authz), params.itemId, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-pictures",
    summary: "Start uploading a drawing or a photo for an exercise",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: ClubParamsSchema, body: StartTrainingPictureSchema },
    response: PictureUploadStartedSchema,
    status: 201,
  })
  async startPicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartTrainingPictureInput,
  ): Promise<PictureUploadStarted> {
    const started = await this.library.startPicture(trainingContextOf(authz), body);
    return { ...started, uploadExpiresAt: started.uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-pictures/:pictureId/uploaded",
    summary: "The picture is uploaded: check it and make its images",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: TrainingPictureParamsSchema },
    response: z.null(),
    status: 204,
  })
  async pictureUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof TrainingPictureParamsSchema>,
  ): Promise<null> {
    await this.library.completePicture(trainingContextOf(authz), params.pictureId);
    return null;
  }

  private present(authz: RequestAuthorization, item: TrainingItemView): Promise<TrainingItem> {
    return presentTrainingItem(authz, item, this.people, this.presenter);
  }
}
