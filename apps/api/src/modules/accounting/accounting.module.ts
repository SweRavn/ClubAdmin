// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule } from "../people/index.ts";
import { AccountingController } from "./accounting.controller.ts";
import { AccountingService } from "./accounting.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule],
  controllers: [AccountingController],
  providers: [
    {
      provide: AccountingService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new AccountingService(requireDatabase(db)),
    },
  ],
  exports: [AccountingService],
})
export class AccountingModule {}
