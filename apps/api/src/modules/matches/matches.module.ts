// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { ActivitiesModule, ActivitiesService, AttendanceService } from "../activities/index.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { GroupsModule, GroupsService } from "../groups/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule } from "../people/index.ts";
import { RealtimeModule, RealtimePublisher } from "../realtime/index.ts";
import { ClubRolesModule, ClubRolesService } from "../roles/index.ts";
import { MatchNotesService } from "./match-notes.service.ts";
import { MatchesController } from "./matches.controller.ts";
import { MatchesService } from "./matches.service.ts";

@Module({
  imports: [
    ActivityProfilesModule,
    AuthorizationModule,
    PeopleModule,
    ActivitiesModule,
    ClubsModule,
    GroupsModule,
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
        GroupsService,
        ActivityProfilesService,
        MembershipsService,
        ClubRolesService,
        RealtimePublisher,
      ],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        attendance: AttendanceService,
        clubs: ClubsService,
        groups: GroupsService,
        profiles: ActivityProfilesService,
        memberships: MembershipsService,
        roles: ClubRolesService,
        realtime: RealtimePublisher,
      ) =>
        new MatchesService(requireDatabase(db), {
          activities,
          attendance,
          clubs,
          groups,
          profiles,
          memberships,
          roles,
          realtime,
        }),
    },
    {
      provide: MatchNotesService,
      inject: [DATABASE, OBJECT_STORAGE, MatchesService, ClubRolesService],
      useFactory: (
        db: OptionalDatabase,
        storage: OptionalObjectStorage,
        matches: MatchesService,
        roles: ClubRolesService,
      ) => new MatchNotesService(requireDatabase(db), { matches, roles, storage }),
    },
  ],
  exports: [MatchesService],
})
export class MatchesModule {}
