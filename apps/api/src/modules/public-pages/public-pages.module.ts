// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "../../platform/infra/valkey.ts";
import { AuthorizationModule, PublicPersonPresenter } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { ClubRolesModule, ClubRolesService } from "../roles/index.ts";
import { PublicPagesCache } from "./public-pages.cache.ts";
import { PublicPagesController } from "./public-pages.controller.ts";
import { PublicPagesService } from "./public-pages.service.ts";
import { PublicReader } from "./public-reader.ts";
import { PublicSiteSettingsController } from "./public-site-settings.controller.ts";
import { PublicSiteSettingsService } from "./public-site-settings.service.ts";

@Module({
  imports: [AuthorizationModule, ClubsModule, ClubRolesModule],
  controllers: [PublicPagesController, PublicSiteSettingsController],
  providers: [
    {
      provide: PublicPagesService,
      inject: [DATABASE, EntitlementsService, VALKEY_CLIENT, OBJECT_STORAGE],
      useFactory: (
        db: OptionalDatabase,
        entitlements: EntitlementsService,
        valkey: ValkeyClient,
        storage: OptionalObjectStorage,
      ) =>
        new PublicPagesService(requireDatabase(db), {
          entitlements,
          cache: new PublicPagesCache(valkey),
          reader: new PublicReader(new PublicPersonPresenter()),
          storage,
        }),
    },
    {
      provide: PublicSiteSettingsService,
      inject: [DATABASE, ClubsService, ClubRolesService, OBJECT_STORAGE],
      useFactory: (
        db: OptionalDatabase,
        clubs: ClubsService,
        roles: ClubRolesService,
        storage: OptionalObjectStorage,
      ) => new PublicSiteSettingsService(requireDatabase(db), { clubs, roles, storage }),
    },
  ],
  exports: [PublicPagesService, PublicSiteSettingsService],
})
export class PublicPagesModule {}
