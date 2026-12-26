// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { GroupsModule, GroupsService } from "../groups/index.ts";
import { MembersModule, MembersService } from "../members/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { ClubRolesModule, ClubRolesService } from "../roles/index.ts";
import { SupportController } from "./support.controller.ts";
import { SupportService } from "./support.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    ClubsModule,
    GroupsModule,
    MembersModule,
    PeopleModule,
    ClubRolesModule,
  ],
  controllers: [SupportController],
  providers: [
    {
      provide: SupportService,
      inject: [
        DATABASE,
        FIELD_ENCRYPTION,
        API_CONFIG,
        ClubsService,
        GroupsService,
        MembersService,
        PeopleService,
        ClubRolesService,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        config: ApiConfig,
        clubs: ClubsService,
        groups: GroupsService,
        members: MembersService,
        people: PeopleService,
        roles: ClubRolesService,
      ) =>
        new SupportService(requireDatabase(db), {
          encryption,
          clubs,
          groups,
          members,
          people,
          roles,
          version: config.APP_VERSION,
        }),
    },
  ],
  exports: [SupportService],
})
export class SupportModule {}
