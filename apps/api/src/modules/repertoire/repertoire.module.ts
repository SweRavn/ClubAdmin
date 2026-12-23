// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { GroupsModule, GroupsService } from "../groups/index.ts";
import { RepertoireController } from "./repertoire.controller.ts";
import { RepertoireService } from "./repertoire.service.ts";

@Module({
  imports: [ActivityProfilesModule, AuthorizationModule, DocumentsModule, GroupsModule],
  controllers: [RepertoireController],
  providers: [
    {
      provide: RepertoireService,
      inject: [DATABASE, DocumentsService, GroupsService, ActivityProfilesService],
      useFactory: (
        db: OptionalDatabase,
        documents: DocumentsService,
        groups: GroupsService,
        profiles: ActivityProfilesService,
      ) => new RepertoireService(requireDatabase(db), { documents, groups, profiles }),
    },
  ],
})
export class RepertoireModule {}
