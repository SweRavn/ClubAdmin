// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { ActivityProfilesController } from "./activity-profiles.controller.ts";
import { ActivityProfilesService } from "./activity-profiles.service.ts";

@Module({
  imports: [AuthorizationModule, ClubsModule],
  controllers: [ActivityProfilesController],
  providers: [
    {
      provide: ActivityProfilesService,
      inject: [DATABASE, ClubsService],
      useFactory: (db: OptionalDatabase, clubs: ClubsService) =>
        new ActivityProfilesService(requireDatabase(db), clubs),
    },
  ],
  exports: [ActivityProfilesService],
})
export class ActivityProfilesModule {}
