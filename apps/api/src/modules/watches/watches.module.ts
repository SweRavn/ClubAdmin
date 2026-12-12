// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AnnouncementsModule, AnnouncementsService } from "../announcements/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PluginsModule, PluginsService } from "../plugins/index.ts";
import { WatchesController } from "./watches.controller.ts";
import { WatchesFetcher } from "./watches.fetcher.ts";
import { WatchesService } from "./watches.service.ts";

@Module({
  imports: [AuthorizationModule, AnnouncementsModule, PluginsModule],
  controllers: [WatchesController],
  providers: [
    {
      provide: WatchesService,
      inject: [DATABASE, AnnouncementsService],
      useFactory: (db: OptionalDatabase, announcements: AnnouncementsService) =>
        new WatchesService(requireDatabase(db), { announcements }),
    },
    {
      provide: WatchesFetcher,
      inject: [DATABASE, PluginsService, API_CONFIG],
      useFactory: (db: OptionalDatabase, plugins: PluginsService, config: ApiConfig) =>
        new WatchesFetcher(requireDatabase(db), {
          plugins,
          privateHosts: config.WATCH_FETCH_PRIVATE_HOSTS,
        }),
    },
  ],
  exports: [WatchesService, WatchesFetcher],
})
export class WatchesModule {}
