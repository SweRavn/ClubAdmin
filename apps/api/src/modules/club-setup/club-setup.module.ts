// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubSetupController } from "./club-setup.controller.ts";
import { ClubSetupService } from "./club-setup.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [ClubSetupController],
  providers: [
    {
      provide: ClubSetupService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new ClubSetupService(requireDatabase(db)),
    },
  ],
  exports: [ClubSetupService],
})
export class ClubSetupModule {}
