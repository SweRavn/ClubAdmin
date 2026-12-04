// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { EventsModule, EventsService } from "../events/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule } from "../people/index.ts";
import { DietaryController } from "./dietary.controller.ts";
import { DietaryService } from "./dietary.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, AccountsModule, MembershipsModule, EventsModule],
  controllers: [DietaryController],
  providers: [
    {
      provide: DietaryService,
      inject: [DATABASE, FIELD_ENCRYPTION, AccountsService, MembershipsService, EventsService],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        accounts: AccountsService,
        memberships: MembershipsService,
        events: EventsService,
      ) => new DietaryService(requireDatabase(db), { encryption, accounts, memberships, events }),
    },
  ],
  exports: [DietaryService],
})
export class DietaryModule {}
