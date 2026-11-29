// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule } from "../people/index.ts";
import { SizesController } from "./sizes.controller.ts";
import { SizesService } from "./sizes.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, MembershipsModule],
  controllers: [SizesController],
  providers: [
    {
      provide: SizesService,
      inject: [DATABASE, MembershipsService],
      useFactory: (db: OptionalDatabase, memberships: MembershipsService) =>
        new SizesService(requireDatabase(db), { memberships }),
    },
  ],
  exports: [SizesService],
})
export class SizesModule {}
