// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule } from "../people/index.ts";
import { TrainingLibraryController } from "./training-library.controller.ts";
import { TrainingLibraryService } from "./training-library.service.ts";
import { TrainingPlansController } from "./training-plans.controller.ts";
import { TrainingPlansService } from "./training-plans.service.ts";

@Module({
  imports: [ActivitiesModule, ActivityProfilesModule, AuthorizationModule, PeopleModule],
  controllers: [TrainingLibraryController, TrainingPlansController],
  providers: [
    {
      provide: TrainingLibraryService,
      inject: [DATABASE, OBJECT_STORAGE],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage) =>
        new TrainingLibraryService(requireDatabase(db), { storage }),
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
  exports: [TrainingLibraryService],
})
export class TrainingLibraryModule {}
