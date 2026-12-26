// SPDX-License-Identifier: AGPL-3.0-only
// Training content shared between clubs (P3.13 part C, ADR 0078). Everyone
// signed in reads what is shared; there is no person in it.
import {
  ClubParamsSchema,
  type CopySharedTrainingItemInput,
  CopySharedTrainingItemSchema,
  type SharedTrainingItem,
  type SharedTrainingItemList,
  SharedTrainingItemListSchema,
  SharedTrainingItemParamsSchema,
  SharedTrainingItemSchema,
  type SharedTrainingItemsQuery,
  SharedTrainingItemsQuerySchema,
  type ShareTrainingItemInput,
  ShareTrainingItemSchema,
  type TrainingItem,
  TrainingItemParamsSchema,
  TrainingItemSchema,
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
import type { TrainingItemView } from "./training-library.service.ts";
import { TrainingSharingService } from "./training-sharing.service.ts";

const TAGS = ["training-library"];
type ItemParams = z.infer<typeof TrainingItemParamsSchema>;

@Controller()
export class TrainingSharingController {
  private readonly sharing: TrainingSharingService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(sharing: TrainingSharingService, people: PeopleService, presenter: PersonPresenter) {
    this.sharing = sharing;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "shared-training-items",
    summary: "Exercises and session plans that clubs have shared, the newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: SharedTrainingItemsQuerySchema },
    response: SharedTrainingItemListSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SharedTrainingItemsQuery,
  ): Promise<SharedTrainingItemList> {
    return this.sharing.list(authz.context, query);
  }

  @Endpoint({
    method: "GET",
    path: "shared-training-items/:sharedItemId",
    summary: "A shared exercise or session plan as it was shared last",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: SharedTrainingItemParamsSchema },
    response: SharedTrainingItemSchema,
  })
  get(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof SharedTrainingItemParamsSchema>,
  ): Promise<SharedTrainingItem> {
    return this.sharing.get(authz.context, params.sharedItemId);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-items/from-shared",
    summary: "Copy a shared item to a draft of the caller's; its licence must allow it",
    tags: TAGS,
    access: { permission: "club.training_library.contribute", resource: "club" },
    request: { params: ClubParamsSchema, body: CopySharedTrainingItemSchema },
    response: TrainingItemSchema,
    status: 201,
  })
  async copy(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CopySharedTrainingItemInput,
  ): Promise<TrainingItem> {
    return this.present(authz, await this.sharing.copy(trainingContextOf(authz), body));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/training-items/:itemId/publication",
    summary: "Share the item outside the club as it is now, under a licence",
    tags: TAGS,
    access: { permission: "club.training_library.share", resource: "club" },
    request: { params: TrainingItemParamsSchema, body: ShareTrainingItemSchema },
    response: TrainingItemSchema,
  })
  async share(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
    @Body() body: ShareTrainingItemInput,
  ): Promise<TrainingItem> {
    return this.present(
      authz,
      await this.sharing.share(trainingContextOf(authz), params.itemId, body),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/training-items/:itemId/publication",
    summary: "Stop sharing the item outside the club; copies that others have made stay",
    tags: TAGS,
    access: { permission: "club.training_library.share", resource: "club" },
    request: { params: TrainingItemParamsSchema },
    response: z.null(),
    status: 204,
  })
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ItemParams,
  ): Promise<null> {
    await this.sharing.withdraw(trainingContextOf(authz), params.itemId);
    return null;
  }

  private present(authz: RequestAuthorization, item: TrainingItemView): Promise<TrainingItem> {
    return presentTrainingItem(authz, item, this.people, this.presenter);
  }
}
