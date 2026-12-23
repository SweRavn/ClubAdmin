// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubProfilesModule, ClubProfilesService } from "../club-profiles/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { GroupsModule, GroupsService } from "../groups/index.ts";
import { PeopleModule } from "../people/index.ts";
import { ClubRolesModule, RolesModule, RolesService } from "../roles/index.ts";
import { GroupMembersController } from "./group-members.controller.ts";
import { MembershipsService } from "./memberships.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    ActivityProfilesModule,
    ClubsModule,
    ClubProfilesModule,
    GroupsModule,
    PeopleModule,
    RolesModule,
    ClubRolesModule,
  ],
  controllers: [GroupMembersController],
  providers: [
    {
      provide: MembershipsService,
      inject: [
        DATABASE,
        ClubsService,
        ClubProfilesService,
        GroupsService,
        ActivityProfilesService,
        RolesService,
      ],
      useFactory: (
        db: OptionalDatabase,
        clubs: ClubsService,
        profiles: ClubProfilesService,
        groups: GroupsService,
        activityProfiles: ActivityProfilesService,
        roles: RolesService,
      ) =>
        new MembershipsService(requireDatabase(db), {
          clubs,
          profiles,
          groups,
          activityProfiles,
          roles,
        }),
    },
  ],
  exports: [MembershipsService],
})
export class MembershipsModule {}
