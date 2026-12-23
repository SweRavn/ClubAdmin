// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PeopleModule } from "../people/index.ts";
import { GroupPartsController } from "./group-parts.controller.ts";
import { GroupPartsService } from "./group-parts.service.ts";
import { GroupsController } from "./groups.controller.ts";
import { GroupsService } from "./groups.service.ts";

@Module({
  imports: [ClubsModule, AuthorizationModule, PeopleModule, ActivityProfilesModule],
  controllers: [GroupsController, GroupPartsController],
  providers: [
    {
      provide: GroupsService,
      inject: [DATABASE, ClubsService, ActivityProfilesService],
      useFactory: (db: OptionalDatabase, clubs: ClubsService, profiles: ActivityProfilesService) =>
        new GroupsService(requireDatabase(db), clubs, profiles),
    },
    {
      provide: GroupPartsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new GroupPartsService(requireDatabase(db)),
    },
  ],
  exports: [GroupsService, GroupPartsService],
})
export class GroupsModule {}
