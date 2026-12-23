// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { DutiesModule } from "../duties/index.ts";
import { GrantsModule, GrantsService } from "../grants/index.ts";
import { GroupPartsService, GroupsModule } from "../groups/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { ActivitiesController } from "./activities.controller.ts";
import { ActivitiesService } from "./activities.service.ts";
import { AttendanceController } from "./attendance.controller.ts";
import { AttendanceService } from "./attendance.service.ts";
import { ScheduleController } from "./schedule.controller.ts";

@Module({
  imports: [
    AuthorizationModule,
    ActivityProfilesModule,
    GroupsModule,
    ClubsModule,
    MembershipsModule,
    PeopleModule,
    DutiesModule,
    GrantsModule,
  ],
  controllers: [ActivitiesController, AttendanceController, ScheduleController],
  providers: [
    {
      provide: ActivitiesService,
      inject: [DATABASE, ClubsService, ActivityProfilesService],
      useFactory: (db: OptionalDatabase, clubs: ClubsService, profiles: ActivityProfilesService) =>
        new ActivitiesService(requireDatabase(db), clubs, profiles),
    },
    {
      provide: AttendanceService,
      inject: [
        DATABASE,
        ClubsService,
        PeopleService,
        MembershipsService,
        GroupPartsService,
        GrantsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        clubs: ClubsService,
        people: PeopleService,
        memberships: MembershipsService,
        groupParts: GroupPartsService,
        grants: GrantsService,
      ) =>
        new AttendanceService(requireDatabase(db), {
          clubs,
          people,
          memberships,
          groupParts,
          // The club's enabled grant plugins' hints (P2.7, ADR 0051).
          grantHints: (context, inputs) => grants.sessionHints(context, inputs),
        }),
    },
  ],
  exports: [ActivitiesService, AttendanceService],
})
export class ActivitiesModule {}
