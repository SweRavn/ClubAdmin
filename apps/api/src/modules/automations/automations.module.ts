// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AnnouncementsModule, AnnouncementsService } from "../announcements/index.ts";
import { AuthorizationModule, AuthorizationService } from "../authorization/index.ts";
import { ChatModule, ChatService } from "../chat/index.ts";
import { EntitlementsModule, EntitlementsService } from "../entitlements/index.ts";
import { MeetingsModule, MeetingsService } from "../meetings/index.ts";
import { PeopleModule } from "../people/index.ts";
import { AutomationsController } from "./automations.controller.ts";
import { AutomationsRunner } from "./automations.runner.ts";
import { AutomationsService } from "./automations.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    EntitlementsModule,
    AnnouncementsModule,
    ChatModule,
    MeetingsModule,
  ],
  controllers: [AutomationsController],
  providers: [
    {
      provide: AutomationsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new AutomationsService(requireDatabase(db)),
    },
    {
      provide: AutomationsRunner,
      inject: [
        DATABASE,
        AuthorizationService,
        EntitlementsService,
        AnnouncementsService,
        ChatService,
        MeetingsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        authorization: AuthorizationService,
        entitlements: EntitlementsService,
        announcements: AnnouncementsService,
        chat: ChatService,
        meetings: MeetingsService,
      ) =>
        new AutomationsRunner(requireDatabase(db), {
          authorization,
          entitlements,
          announcements,
          chat,
          meetings,
        }),
    },
  ],
  exports: [AutomationsService, AutomationsRunner],
})
export class AutomationsModule {}
