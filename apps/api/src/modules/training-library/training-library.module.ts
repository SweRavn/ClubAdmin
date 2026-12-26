// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PeopleModule } from "../people/index.ts";
import { SharedContentController } from "./shared-content.controller.ts";
import { SharedContentService } from "./shared-content.service.ts";
import { TrainingLibraryController } from "./training-library.controller.ts";
import { TrainingLibraryService } from "./training-library.service.ts";
import { TrainingPlansController } from "./training-plans.controller.ts";
import { TrainingPlansService } from "./training-plans.service.ts";
import { TrainingSharingController } from "./training-sharing.controller.ts";
import { TrainingSharingService } from "./training-sharing.service.ts";

@Module({
  imports: [
    ActivitiesModule,
    ActivityProfilesModule,
    AuthorizationModule,
    ClubsModule,
    PeopleModule,
  ],
  controllers: [
    TrainingLibraryController,
    TrainingSharingController,
    SharedContentController,
    TrainingPlansController,
  ],
  providers: [
    {
      provide: TrainingLibraryService,
      inject: [DATABASE, OBJECT_STORAGE, API_CONFIG],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage, config: ApiConfig) =>
        new TrainingLibraryService(requireDatabase(db), { storage, webUrl: config.PUBLIC_WEB_URL }),
    },
    {
      provide: TrainingSharingService,
      inject: [DATABASE, TrainingLibraryService, ClubsService],
      useFactory: (db: OptionalDatabase, library: TrainingLibraryService, clubs: ClubsService) =>
        new TrainingSharingService(requireDatabase(db), { library, clubs }),
    },
    {
      provide: SharedContentService,
      inject: [DATABASE, TrainingLibraryService, OBJECT_STORAGE, API_CONFIG],
      useFactory: (
        db: OptionalDatabase,
        library: TrainingLibraryService,
        storage: OptionalObjectStorage,
        config: ApiConfig,
      ) =>
        new SharedContentService(requireDatabase(db), {
          library,
          storage,
          webUrl: config.PUBLIC_WEB_URL,
        }),
    },
    {
      provide: TrainingPlansService,
      inject: [DATABASE, ActivitiesService, TrainingLibraryService, ActivityProfilesService],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        library: TrainingLibraryService,
        profiles: ActivityProfilesService,
      ) => {
        const plans = new TrainingPlansService(requireDatabase(db), {
          activities,
          library,
          profiles,
        });
        plans.registerWithActivities();
        return plans;
      },
    },
  ],
  exports: [SharedContentService, TrainingLibraryService],
})
export class TrainingLibraryModule {}
