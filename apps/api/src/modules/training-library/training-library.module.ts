// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule } from "../people/index.ts";
import { TrainingLibraryController } from "./training-library.controller.ts";
import { TrainingLibraryService } from "./training-library.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule],
  controllers: [TrainingLibraryController],
  providers: [
    {
      provide: TrainingLibraryService,
      inject: [DATABASE, OBJECT_STORAGE],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage) =>
        new TrainingLibraryService(requireDatabase(db), { storage }),
    },
  ],
  exports: [TrainingLibraryService],
})
export class TrainingLibraryModule {}
