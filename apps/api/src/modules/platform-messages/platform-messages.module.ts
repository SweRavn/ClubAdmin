// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BackupsModule, BackupsService } from "../backups/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PlatformMessagesController } from "./platform-messages.controller.ts";
import { PlatformMessagesService } from "./platform-messages.service.ts";

@Module({
  imports: [AuthorizationModule, BackupsModule, ClubsModule],
  controllers: [PlatformMessagesController],
  providers: [
    {
      provide: PlatformMessagesService,
      inject: [DATABASE, ClubsService, BackupsService],
      useFactory: (db: OptionalDatabase, clubs: ClubsService, backups: BackupsService) =>
        new PlatformMessagesService(requireDatabase(db), { clubs, backups }),
    },
  ],
  exports: [PlatformMessagesService],
})
export class PlatformMessagesModule {}
