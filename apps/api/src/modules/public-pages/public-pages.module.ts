// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "../../platform/infra/valkey.ts";
import { AuthorizationModule, PublicPersonPresenter } from "../authorization/index.ts";
import { ClubLooksModule, ClubLooksService } from "../club-looks/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { PeopleModule } from "../people/index.ts";
import { ClubRolesModule, ClubRolesService } from "../roles/index.ts";
import { AppearancesService } from "./appearances.service.ts";
import { PublicPostsController } from "./posts.controller.ts";
import { PublicPostsService } from "./posts.service.ts";
import { PublicPagesCache } from "./public-pages.cache.ts";
import { PublicPagesController } from "./public-pages.controller.ts";
import { PublicPagesService } from "./public-pages.service.ts";
import { PublicReader } from "./public-reader.ts";
import { PublicSiteSettingsController } from "./public-site-settings.controller.ts";
import { PublicSiteSettingsService } from "./public-site-settings.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    DocumentsModule,
    ClubsModule,
    ClubLooksModule,
    ClubRolesModule,
  ],
  controllers: [PublicPagesController, PublicSiteSettingsController, PublicPostsController],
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
      inject: [DATABASE, ClubsService, ClubRolesService, ClubLooksService],
      useFactory: (
        db: OptionalDatabase,
        clubs: ClubsService,
        roles: ClubRolesService,
        looks: ClubLooksService,
      ) => new PublicSiteSettingsService(requireDatabase(db), { clubs, roles, looks }),
    },
    {
      provide: PublicPostsService,
      inject: [DATABASE, DocumentsService, OBJECT_STORAGE],
      useFactory: (
        db: OptionalDatabase,
        documents: DocumentsService,
        storage: OptionalObjectStorage,
      ) => new PublicPostsService(requireDatabase(db), { documents, storage }),
    },
    {
      provide: AppearancesService,
      inject: [DATABASE, PublicPostsService],
      useFactory: (db: OptionalDatabase, posts: PublicPostsService) =>
        new AppearancesService(requireDatabase(db), posts),
    },
  ],
  exports: [PublicPagesService, PublicSiteSettingsService],
})
export class PublicPagesModule {}
