// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { GroupPartsService, GroupsModule } from "../groups/index.ts";
import { PeopleModule } from "../people/index.ts";
import { BadgesController } from "./badges.controller.ts";
import { BadgesService } from "./badges.service.ts";

@Module({
  imports: [ActivityProfilesModule, AuthorizationModule, GroupsModule, PeopleModule],
  controllers: [BadgesController],
  providers: [
    {
      provide: BadgesService,
      inject: [DATABASE, GroupPartsService, ActivityProfilesService],
      useFactory: (
        db: OptionalDatabase,
        members: GroupPartsService,
        profiles: ActivityProfilesService,
      ) => new BadgesService(requireDatabase(db), { members, profiles }),
    },
  ],
})
export class BadgesModule {}
