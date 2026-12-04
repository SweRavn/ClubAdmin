// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PersonPicturesController } from "./person-pictures.controller.ts";
import { PersonPicturesService } from "./person-pictures.service.ts";

@Module({
  imports: [AuthorizationModule, AccountsModule],
  controllers: [PersonPicturesController],
  providers: [
    {
      provide: PersonPicturesService,
      inject: [DATABASE, OBJECT_STORAGE, AccountsService],
      useFactory: (
        db: OptionalDatabase,
        storage: OptionalObjectStorage,
        accounts: AccountsService,
      ) => new PersonPicturesService(requireDatabase(db), { storage, accounts }),
    },
  ],
  exports: [PersonPicturesService],
})
export class PersonPicturesModule {}
