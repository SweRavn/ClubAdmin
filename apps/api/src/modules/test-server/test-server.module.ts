// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { TestServerController } from "./test-server.controller.ts";
import { TestServerService } from "./test-server.service.ts";

@Module({
  imports: [AccountsModule, AuthorizationModule, PeopleModule],
  controllers: [TestServerController],
  providers: [
    {
      provide: TestServerService,
      inject: [DATABASE, API_CONFIG, AccountsService, PeopleService],
      useFactory: (
        db: OptionalDatabase,
        config: ApiConfig,
        accounts: AccountsService,
        people: PeopleService,
      ) =>
        new TestServerService(requireDatabase(db), {
          accounts,
          people,
          // A test server never points the app at another one.
          switchedOn: config.TEST_SERVER_SWITCH && !config.TEST_SERVER,
        }),
    },
  ],
  exports: [TestServerService],
})
export class TestServerModule {}
