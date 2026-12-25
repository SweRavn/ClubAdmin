// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { BookingsController } from "./bookings.controller.ts";
import { BookingsService } from "./bookings.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, ClubsModule, ActivitiesModule],
  controllers: [BookingsController],
  providers: [
    {
      provide: BookingsService,
      inject: [DATABASE, ActivitiesService, ClubsService, PeopleService],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        clubs: ClubsService,
        people: PeopleService,
      ) => new BookingsService(requireDatabase(db), { activities, clubs, people }),
    },
  ],
  exports: [BookingsService],
})
export class BookingsModule {}
