// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubLooksController } from "./club-looks.controller.ts";
import { ClubLooksService } from "./club-looks.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [ClubLooksController],
  providers: [
    {
      provide: ClubLooksService,
      inject: [DATABASE, OBJECT_STORAGE],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage) =>
        new ClubLooksService(requireDatabase(db), { storage }),
    },
  ],
  exports: [ClubLooksService],
})
export class ClubLooksModule {}
