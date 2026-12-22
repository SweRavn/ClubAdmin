// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivitiesModule, ActivitiesService, AttendanceService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule } from "../people/index.ts";
import { RealtimeModule, RealtimePublisher } from "../realtime/index.ts";
import { ClubRolesModule, ClubRolesService } from "../roles/index.ts";
import { MatchesController } from "./matches.controller.ts";
import { MatchesService } from "./matches.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ActivitiesModule,
    ClubsModule,
    MembershipsModule,
    ClubRolesModule,
    RealtimeModule,
  ],
  controllers: [MatchesController],
  providers: [
    {
      provide: MatchesService,
      inject: [
        DATABASE,
        ActivitiesService,
        AttendanceService,
        ClubsService,
        MembershipsService,
        ClubRolesService,
        RealtimePublisher,
      ],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        attendance: AttendanceService,
        clubs: ClubsService,
        memberships: MembershipsService,
        roles: ClubRolesService,
        realtime: RealtimePublisher,
      ) =>
        new MatchesService(requireDatabase(db), {
          activities,
          attendance,
          clubs,
          memberships,
          roles,
          realtime,
        }),
    },
  ],
  exports: [MatchesService],
})
export class MatchesModule {}
