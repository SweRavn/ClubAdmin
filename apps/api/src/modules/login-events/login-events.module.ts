// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { AccountsModule } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { LoginEventsController } from "./login-events.controller.ts";
import { LoginEventsService } from "./login-events.service.ts";

@Module({
  imports: [AccountsModule, AuthorizationModule],
  controllers: [LoginEventsController],
  providers: [LoginEventsService],
})
export class LoginEventsModule {}
