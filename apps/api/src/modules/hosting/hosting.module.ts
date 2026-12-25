// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { HostingController } from "./hosting.controller.ts";
import { HostingService } from "./hosting.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [HostingController],
  providers: [
    {
      provide: HostingService,
      inject: [DATABASE, OBJECT_STORAGE],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage) =>
        new HostingService(db, storage),
    },
  ],
  exports: [HostingService],
})
export class HostingModule {}
